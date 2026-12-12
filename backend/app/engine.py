from __future__ import annotations

import math
from collections import defaultdict, deque
from dataclasses import dataclass, field
from typing import Dict, List, Optional

import numpy as np

from . import geometry as G
from . import menu as menu_lib
from .acoustics import QUEUE_CHATTER_DB, AcousticField, emission_db
from .schemas import ACTIVE_STATES, ALL_STATES, TASK_TO_STATE, TASKS, Layout, Persona

UTILITY_WEIGHTS = {
    "fit": 1.0,
    "power": 1.5,
    "write": 1.5,
    "pod": 3.0,
    "noise": 0.15,
    "share": 0.6,
    "jitter": 0.3,
    "pref": 1.6,
}
MAX_EXPECTED_EXCESS_DB = 8.0
LOMBARD_THRESHOLD_DB = 65.0
LOMBARD_SLOPE = 0.5
LOMBARD_CAP_DB = 10.0
MIN_DWELL = 5
BORROW_MIN_GROUP = 3
BORROW_PROB = 0.8
MAX_EXTRA_CHAIRS = 2
BORROW_RADIUS_M = 6.0
JOIN_GAP_M = 0.3
ZONE_NONE, ZONE_CALM, ZONE_LOUD = 0, 1, 2
CALM_BLOCKED_TASKS = ("call", "socialize", "group_work")
CALM_SPEECH_DROP_DB = 4.0
ZONE_BONUS = {"calm_study": 1.2, "loud_social": 0.8, "loud_study": -1.0}
STAIR_COUNTERFLOW_FACTOR = 0.45
STAIR_CLIMB_MIN_PER_M = 0.11
STAIR_COUNTERFLOW_SLOWDOWN = 1.7
STAIR_SLOT_M = 0.55
FINAL_STATES = ("BALKED", "LEFT_EARLY_NOISE", "COMPLETED")
JOIN_OVERLAP_M = 0.4
JOIN_MAX_TABLES = 6
SELF_SCOOP_STATIONS = {"bakery", "salad", "soup", "yoghurt", "fruit", "dessert"}
DEFAULT_STAFF = [{"staff_id": "AVERAGE", "name": "Average speed", "time_factor": 1.0, "weight": 1.0}]
SELF_SERVICE_SPEED_KINDS = SELF_SCOOP_STATIONS | {"cutlery", "topup"}
PRICES = {"student": {"meal": 2.5, "breakfast": 1.6, "snack": 1.3},
          "staff": {"meal": 4.6, "breakfast": 2.0, "snack": 1.6},
          "guest": {"meal": 5.3, "breakfast": 2.3, "snack": 1.8}}
PG_IDX = {"student": 0, "staff": 1, "guest": 2}
DIET_IDX = {d: i for i, d in enumerate(menu_lib.DIET_TYPES)}
NOMATCH_REASONS = ["diet", "budget", "queue", "taste"]
CHOICE_QUEUE_WEIGHT = 0.12
NOTHING_UTILITY = -1.5
SPEND_SPREAD = 0.25
WANDER_PROB = 0.35
SEAT_PREFS = ("anywhere", "near_exit", "near_entrance", "near_food", "quiet_back", "by_the_wall", "lounge")
LOUNGE_WORDS = ("sofa", "armchair", "lounge", "couch")
NO_CHAIR_WORDS = ("sofa", "armchair", "pod", "divider", "banquette", "bench seat", "couch")

PERIODS = [("morning", 0, 180), ("lunch", 180, 390), ("extended", 390, 600)]
STATE_IDX = {s: i for i, s in enumerate(ALL_STATES)}
TASK_IDX = {t: i for i, t in enumerate(TASKS)}


def period_of(minute: int) -> int:
    for k, (_, lo, hi) in enumerate(PERIODS):
        if lo <= minute < hi:
            return k
    return len(PERIODS) - 1


@dataclass
class PreparedLayout:
    layout: Layout
    T: int
    n: int
    cap: np.ndarray
    allowed: np.ndarray
    has_power: np.ndarray
    has_write: np.ndarray
    is_pod: np.ndarray
    field: AcousticField
    static_E: np.ndarray
    item_ids: List[str]
    servers: List[dict]
    flow_enabled: bool
    lend_ok: np.ndarray = None
    extend_ok: np.ndarray = None
    near: list = None
    pref_scores: dict = None
    router: "NavRouter" = None
    nav: dict = None
    join_adj: list = None
    zone_kind: np.ndarray = None
    stairs: list = None


def seating_style(it) -> str:
    if it.seating:
        return it.seating
    lab = (it.label or "").lower()
    is_table = "table" in lab or "desk" in lab or "tisch" in lab
    if it.properties.is_call_pod or it.dimensions_m.height >= 1.4 or (not is_table and any(w in lab for w in NO_CHAIR_WORDS)):
        return "none"
    if not any(m.seat_capacity > 0 for m in it.modes):
        return "none"
    if "bench" in lab or "bank" in lab:
        return "benches" if is_table else "none"
    if it.dimensions_m.height >= 1.0:
        return "stools"
    return "chairs"


def _seg_dist(px, py, ax, ay, bx, by):
    dx, dy = bx - ax, by - ay
    L2 = dx * dx + dy * dy
    t = 0.0 if L2 == 0 else max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / L2))
    return math.hypot(px - (ax + t * dx), py - (ay + t * dy))


def seat_pref_scores(layout: Layout, pos: np.ndarray, servers: List[dict]) -> Dict[str, np.ndarray]:
    n = len(pos)
    if n == 0:
        return {k: np.zeros(0) for k in SEAT_PREFS}
    room = np.array(layout.room.vertices_m, dtype=float)
    diag = float(np.hypot(*(room.max(axis=0) - room.min(axis=0))))
    D = max(1.0, 0.5 * diag)
    ent, ext = access_points(layout)

    def near(points):
        d = np.min([np.hypot(pos[:, 0] - x, pos[:, 1] - y) for x, y in points], axis=0)
        return 1.0 - np.minimum(1.0, d / D)

    serve = [sv["pos"] for sv in servers if sv["kind"] in ("food", "cashier")] or [tuple(room.mean(axis=0))]
    sc = np.array(serve, dtype=float).mean(axis=0)
    far = np.hypot(pos[:, 0] - sc[0], pos[:, 1] - sc[1])
    wall = np.array([min(_seg_dist(x, y, *room[i], *room[(i + 1) % len(room)]) for i in range(len(room)))
                     for x, y in pos])
    lounge = np.array([1.0 if any(w in (it.label or "").lower() for w in LOUNGE_WORDS) else 0.0
                       for it in layout.items])
    return {
        "near_exit": near(ext),
        "near_entrance": near(ent),
        "near_food": near(serve),
        "quiet_back": far / max(1e-9, far.max()),
        "by_the_wall": 1.0 - np.minimum(1.0, wall / 4.0),
        "lounge": lounge,
    }


def prepare(layout: Layout, gamma: float, end_minute: int) -> PreparedLayout:
    items = layout.items
    n, T = len(items), end_minute
    cap = np.zeros((n, T), dtype=int)
    allowed = np.zeros((len(TASKS), n, T), dtype=bool)
    for i, it in enumerate(items):
        for mode in it.modes:
            lo, hi = max(0, int(mode.active_min[0])), min(T, int(mode.active_min[1]))
            if hi <= lo:
                continue
            cap[i, lo:hi] = mode.seat_capacity
            allowed[:, i, lo:hi] = False
            for task in mode.allowed_tasks:
                if task in TASK_IDX:
                    allowed[TASK_IDX[task], i, lo:hi] = True
    zone_kind = item_zones(layout)
    for i in np.where(zone_kind == ZONE_CALM)[0]:
        allowed[TASK_IDX["solo_study"], i, :] |= allowed[TASK_IDX["eat"], i, :]
        for task in CALM_BLOCKED_TASKS:
            allowed[TASK_IDX[task], i, :] = False
    has_power = np.array([it.properties.has_power for it in items], dtype=bool)
    has_write = np.array([it.properties.has_writable_surface for it in items], dtype=bool)
    is_pod = np.array([it.properties.is_call_pod for it in items], dtype=bool)

    style = [seating_style(it) for it in items]
    lend_ok = np.array([s_ == "chairs" for s_ in style], dtype=bool)
    extend_ok = np.array([s_ in ("chairs", "benches", "stools") for s_ in style], dtype=bool)
    pos = np.array([[it.x_m, it.y_m] for it in items], dtype=float).reshape(-1, 2)
    near = []
    for i in range(n):
        d = np.hypot(pos[:, 0] - pos[i, 0], pos[:, 1] - pos[i, 1])
        idx = [k for k in np.argsort(d) if k != i and d[k] <= BORROW_RADIUS_M]
        near.append(idx)
    join_adj = join_neighbours(items)
    servers = _server_specs(layout)
    fld = AcousticField(layout, gamma, dynamic_points=[s["pos"] for s in servers])
    static_E = np.stack([fld.static_energy(t) for t in range(T)], axis=1) if fld.m else np.zeros((0, T))
    nav = nav_grid(layout)
    return PreparedLayout(layout, T, n, cap, allowed, has_power, has_write, is_pod, fld, static_E,
                          [it.id for it in items], servers, any(s["kind"] == "cashier" for s in servers),
                          lend_ok, extend_ok, near, seat_pref_scores(layout, pos, servers),
                          NavRouter(nav), nav, join_adj, zone_kind, stair_specs(layout))


def item_zones(layout: Layout) -> np.ndarray:
    out = np.zeros(len(layout.items), dtype=int)
    zones = []
    for f in layout.room.features:
        if f.type != "zone" or not f.zone_kind or getattr(f, "solid", False):
            continue
        poly = G.area_polygon(f)
        if poly is not None:
            zones.append((f, poly))
    for i, it in enumerate(layout.items):
        for f, poly in zones:
            if G.point_in_polygon(it.x_m, it.y_m, poly):
                out[i] = ZONE_CALM if f.zone_kind == "calm" else ZONE_LOUD
    return out


def stair_specs(layout: Layout) -> List[dict]:
    ent_src, ext_src = access_sources(layout)
    out = []
    for f in layout.room.features:
        if f.type == "stairs" and f.capacity_ppm:
            top = (f.landing_x if f.landing_x is not None else f.x, f.landing_y if f.landing_y is not None else f.y)
            away = np.array([top[0] - f.x, top[1] - f.y], dtype=float)
            nrm = float(np.hypot(*away))
            away = away / nrm if nrm > 1e-9 else np.array([0.0, -1.0])
            out.append({"fid": f.id, "cap": float(f.capacity_ppm), "top": top, "away": away.tolist(),
                        "climb": STAIR_CLIMB_MIN_PER_M * float(f.rise_m or 3.0),
                        "ent": [k for k, s in enumerate(ent_src) if s == f.id],
                        "ext": [k for k, s in enumerate(ext_src) if s == f.id]})
    return out


CHAIR_JOIN_M = 1.3


def _single_chair(it) -> bool:
    d = it.dimensions_m
    return max([m.seat_capacity for m in it.modes] or [0]) == 1 and max(d.width, d.depth) <= 0.6


def join_neighbours(items) -> List[List[int]]:
    """Joinable tables that touch (a party pushes them together), and loose single chairs set close to each
    other (a party sits on neighbouring chairs)."""
    boxes = []
    for it in items:
        if not it.properties.joinable or it.shape == "circle":
            boxes.append(None)
            continue
        c = G.rect_corners(it.x_m, it.y_m, it.dimensions_m.width, it.dimensions_m.depth, it.rotation_deg)
        boxes.append((c[:, 0].min(), c[:, 1].min(), c[:, 0].max(), c[:, 1].max()))
    out = [[] for _ in items]
    for i, a in enumerate(boxes):
        if a is None:
            continue
        for k in range(i + 1, len(items)):
            b = boxes[k]
            if b is None:
                continue
            gx = max(a[0], b[0]) - min(a[2], b[2])
            gy = max(a[1], b[1]) - min(a[3], b[3])
            side_x = 0 <= gx <= JOIN_GAP_M and -gy >= JOIN_OVERLAP_M
            side_y = 0 <= gy <= JOIN_GAP_M and -gx >= JOIN_OVERLAP_M
            chairs = (_single_chair(items[i]) and _single_chair(items[k])
                      and math.hypot(items[i].x_m - items[k].x_m, items[i].y_m - items[k].y_m) <= CHAIR_JOIN_M)
            if side_x or side_y or chairs:
                out[i].append(k)
                out[k].append(i)
    return out


SERVER_DEFAULTS = {
    "food": (21.0, 6, (180, 390)),
    "cashier": (20.0, 8, (0, 600)),
    "return": (6.0, 6, (0, 600)),
    "station": (12.0, 4, (180, 390)),
    "tray": (4.0, 4, (0, 600)),
}
STATION_HOURS = {"bakery": (0, 180), "coffee": (0, 600), "water": (0, 600), "cake": (0, 600), "cutlery": (0, 600),
                 "topup": (0, 600)}
STATION_SERVICE_S = {"cutlery": 5.0, "water": 10.0, "topup": 30.0}
SNACK_STATIONS = {"bakery", "coffee", "cake", "dessert", "yoghurt", "fruit", "water"}
SIDE_STATION_MIN_PER_PERSON = 0.5
QUEUE_SPACING_M = 0.6
QUEUE_ROW_PEOPLE = 30
SNACK_NOTHING_TO_RETURN = 0.5
NOISE_GRID_EVERY_MIN = 2
BREAKFAST_DWELL_FACTOR = 0.6
KIND_OF = {"food_line": "food", "cashier_lane": "cashier", "dish_return": "return", "station": "station",
           "tray_station": "tray"}
TRAY_PURCHASES = {"meal", "breakfast"}


def _server_specs(layout: Layout) -> List[dict]:
    room = np.array(layout.room.vertices_m, dtype=float)
    out = []
    for f in layout.room.features:
        kind = KIND_OF.get(f.type)
        if not kind:
            continue
        svc_s, qcap, act = SERVER_DEFAULTS[kind]
        side_pos = exit_pos = None
        if kind == "cashier":
            t = math.radians(f.rotation_deg or 0.0)
            pos = (f.x, f.y)
            front = G.lane_point(f, 0.93)
            qdir = (math.sin(t), -math.cos(t))
            ex = G.lane_point(f, 1.0)
            exit_pos = (ex[0] - qdir[0] * 1.0, ex[1] - qdir[1] * 1.0)
            sp = G.lane_point(f, 0.3)
            off = (f.width_m or 1.2) / 2 + 0.5
            side_pos = (sp[0] + math.cos(t) * off, sp[1] + math.sin(t) * off)
            if f.queue_side_deg is not None:
                a = math.radians(f.queue_side_deg)
                lat = (math.cos(a), math.sin(a))
                o = (f.width_m or 1.2) / 2 + 0.35
                front = (front[0] + lat[0] * o, front[1] + lat[1] * o)
                pos = front
                exit_pos = (ex[0] + lat[0] * o, ex[1] + lat[1] * o)
                side_pos = (sp[0] + lat[0] * (o + 0.6), sp[1] + lat[1] * (o + 0.6))
        else:
            if f.rotation_deg is not None:
                t = math.radians(f.rotation_deg)
                nrm = (-math.sin(t), math.cos(t))
            else:
                idx, _ = G.nearest_edge(room, f.x, f.y)
                nrm = tuple(G.inward_normal(room, idx))
            dep = f.depth_m or (0.6 if kind == "tray" else 1.0)
            side = nrm
            ext_side, shift = dep / 2, 0.0
            if f.queue_dir_deg is not None or f.queue_side_deg is not None:
                dir_deg = f.queue_dir_deg if f.queue_dir_deg is not None else f.queue_side_deg
                side_deg = f.queue_side_deg if f.queue_side_deg is not None else dir_deg
                dw, dd = G.WALL_ALIGNED.get(f.type, (0.6, 0.6))
                w, d = f.width_m or dw, f.depth_m or dd
                ang = math.radians(f.rotation_deg if f.rotation_deg is not None else G.wall_angle(room, f.x, f.y))

                def extent(a):
                    return abs(w / 2 * math.cos(a - ang)) + abs(d / 2 * math.sin(a - ang))
                a_dir, a_side = math.radians(dir_deg), math.radians(side_deg)
                nrm = (math.cos(a_dir), math.sin(a_dir))
                side = (math.cos(a_side), math.sin(a_side))
                ext_side = extent(a_side)
                if abs(((dir_deg - side_deg + 180) % 360) - 180) > 1e-6:
                    shift = max(0.0, extent(a_dir) - 0.3)
            front = (f.x + side[0] * (ext_side + 0.4) - nrm[0] * shift, f.y + side[1] * (ext_side + 0.4) - nrm[1] * shift)
            pos = (front[0] + side[0] * 0.5, front[1] + side[1] * 0.5)
            qdir = nrm
        if kind == "station":
            act = STATION_HOURS.get(f.station_kind or "dessert", act)
            svc_s = STATION_SERVICE_S.get(f.station_kind or "dessert", svc_s)
        if f.active_min and kind != "return":
            act = tuple(f.active_min)
        out.append({
            "fid": f.id, "kind": kind, "pos": pos, "offering": (f.offering or "main") if kind == "food" else None,
            "slot": (f.counter_slot or f.offering or "main") if kind == "food" else None,
            "service_min": (f.service_s_per_person or svc_s) / 60.0,
            "cap_people": int(f.queue_capacity if f.queue_capacity is not None else qcap),
            "active": (int(act[0]), int(act[1])),
            "side": bool(f.side_station) if kind == "cashier" else False,
            "label": f.label or f.id,
            "station_kind": (f.station_kind or "dessert") if kind == "station" else None,
            "front": (float(front[0]), float(front[1])), "qdir": (float(qdir[0]), float(qdir[1])),
            "row": int(f.queue_row_people or QUEUE_ROW_PEOPLE),
            "turn": ((math.cos(math.radians(f.queue_turn_deg)), math.sin(math.radians(f.queue_turn_deg)))
                     if f.queue_turn_deg is not None else (-qdir[1], qdir[0])),
            "side_pos": side_pos, "exit_pos": exit_pos,
        })
    return out


NAV_CELL_M = 0.2
NAV_CLEARANCE_M = 0.12
NAV_WALKABLE_FEATURES = {"cashier_lane", "power_outlet", "zone", "window_wall", "entry_door"}
NAV_SOFT_COST = 2.5
NAV_HARD_COST = 40.0
NAV_EDGE_COST = 0.6


def nav_codes(nav: dict) -> np.ndarray:
    return np.array([[ord(ch) - 48 for ch in row] for row in nav["walk"]], dtype=np.int8)


class NavRouter:
    def __init__(self, nav: dict):
        from scipy import ndimage, sparse
        self.x0, self.y0, self.cell, self.nx, self.ny = nav["x0"], nav["y0"], nav["cell"], nav["nx"], nav["ny"]
        code = nav_codes(nav)
        inside = code > 0
        if not inside.any():
            self.ok = False
            return
        self.ok = True
        self.code = code
        self.free = code == 1
        _, (ii, jj) = ndimage.distance_transform_edt(~inside, return_indices=True)
        self.snap_idx = (ii * self.nx + jj).astype(np.int32)
        clear = ndimage.binary_erosion(self.free, structure=np.ones((3, 3), dtype=bool))
        cost = np.where(code == 1, np.where(clear, 0.0, NAV_EDGE_COST),
                        np.where(code == 2, NAV_SOFT_COST, NAV_HARD_COST))
        ny, nx = code.shape
        idx = np.arange(nx * ny).reshape(ny, nx)
        rows, cols, wts = [], [], []
        for dj, di, w in ((0, 1, 1.0), (1, 0, 1.0), (1, 1, math.sqrt(2)), (1, -1, math.sqrt(2))):
            sa = (slice(max(0, -dj), ny - max(0, dj)), slice(max(0, -di), nx - max(0, di)))
            sb = (slice(max(0, dj), ny - max(0, -dj)), slice(max(0, di), nx - max(0, -di)))
            ok = inside[sa] & inside[sb]
            if dj and di:
                ok &= inside[sa[0], sb[1]] & inside[sb[0], sa[1]]
            ia, ib = idx[sa][ok], idx[sb][ok]
            ca, cb = cost.ravel()[ia], cost.ravel()[ib]
            rows += [ia, ib]
            cols += [ib, ia]
            wts += [w * (1.0 + cb), w * (1.0 + ca)]
        self.graph = sparse.csr_matrix((np.concatenate(wts), (np.concatenate(rows), np.concatenate(cols))),
                                       shape=(nx * ny, nx * ny))
        self.trees: Dict[int, np.ndarray] = {}

    CACHE = 1500

    def cell_of(self, p) -> int:
        i = min(self.nx - 1, max(0, int((p[0] - self.x0) / self.cell)))
        j = min(self.ny - 1, max(0, int((p[1] - self.y0) / self.cell)))
        return int(self.snap_idx[j, i])

    def center(self, c: int):
        return (self.x0 + (c % self.nx + 0.5) * self.cell, self.y0 + (c // self.nx + 0.5) * self.cell)

    def clear_line(self, a, b) -> bool:
        L = math.hypot(b[0] - a[0], b[1] - a[1])
        k = max(1, int(math.ceil(L / (self.cell * 0.5))))
        f = np.linspace(0.0, 1.0, k + 1)
        i = ((a[0] + (b[0] - a[0]) * f - self.x0) / self.cell).astype(int)
        j = ((a[1] + (b[1] - a[1]) * f - self.y0) / self.cell).astype(int)
        if (i < 0).any() or (j < 0).any() or (i >= self.nx).any() or (j >= self.ny).any():
            return False
        return bool(self.free[j, i].all())

    def route(self, a, b) -> list:
        if not self.ok or self.clear_line(a, b):
            return [a, b]
        from scipy.sparse import csgraph
        s, t = self.cell_of(a), self.cell_of(b)
        if s == t:
            return [a, b]
        if t in self.trees:
            pred, root, frm = self.trees[t], t, s
        elif s in self.trees:
            pred, root, frm = self.trees[s], s, t
        else:
            if len(self.trees) >= self.CACHE:
                self.trees.pop(next(iter(self.trees)))
            _, pred = csgraph.dijkstra(self.graph, directed=False, indices=t, return_predecessors=True)
            pred = pred.astype(np.int32)
            self.trees[t] = pred
            root, frm = t, s
        cells = [frm]
        c = frm
        guard = 0
        while c != root and guard < self.nx * self.ny:
            c = int(pred[c])
            if c < 0:
                return [a, b]
            cells.append(c)
            guard += 1
        if root == s:
            cells.reverse()
        keep = [cells[0]]
        for k in range(1, len(cells) - 1):
            d0 = cells[k] - cells[k - 1]
            d1 = cells[k + 1] - cells[k]
            if d0 != d1:
                keep.append(cells[k])
        keep.append(cells[-1])
        return [a] + [self.center(c) for c in keep] + [b]


CHAIR_BLOCK_R = 0.2
TRAFFIC_CELL_M = 0.5


def traffic_grid_spec(layout: Layout) -> dict:
    room = np.array(layout.room.vertices_m, dtype=float)
    x0, y0 = room.min(axis=0)
    x1, y1 = room.max(axis=0)
    c = TRAFFIC_CELL_M
    nx, ny = int(math.ceil((x1 - x0) / c)), int(math.ceil((y1 - y0) / c))
    X, Y = np.meshgrid(x0 + (np.arange(nx) + 0.5) * c, y0 + (np.arange(ny) + 0.5) * c)
    inside = G.points_in_polygon(X.ravel(), Y.ravel(), room).reshape(ny, nx)
    return {"x0": float(x0), "y0": float(y0), "cell": c, "nx": nx, "ny": ny, "inside": inside}
CHAIR_OFFSET_M = 0.3


def chair_spots(it, n: int) -> List[tuple]:
    w, d = it.dimensions_m.width, it.dimensions_m.depth
    local = []
    if it.shape == "circle":
        r = w / 2 + CHAIR_OFFSET_M
        for k in range(n):
            a = 2 * math.pi * k / n - math.pi / 2
            local.append((r * math.cos(a), r * math.sin(a)))
    else:
        horiz = w >= d
        L, D = (w, d) if horiz else (d, w)
        per_side = max(1, int(L // 0.55))
        ends = 0 if it.chairs_one_side else min(2, max(0, n - 2 * per_side))
        side = n - ends
        top = side if it.chairs_one_side else -(-side // 2)
        bottom = side - top
        for count, off in ((top, -(D / 2 + CHAIR_OFFSET_M)), (bottom, D / 2 + CHAIR_OFFSET_M)):
            for i in range(count):
                u = -L / 2 + L * (i + 0.5) / count
                local.append((u, off) if horiz else (off, u))
        for e in range(ends):
            u = (1 if e == 0 else -1) * (L / 2 + CHAIR_OFFSET_M)
            local.append((u, 0.0) if horiz else (0.0, u))
    t = math.radians(it.rotation_deg)
    c, s_ = math.cos(t), math.sin(t)
    return [(it.x_m + x * c - y * s_, it.y_m + x * s_ + y * c) for x, y in local]


def bench_polygons(it) -> List[np.ndarray]:
    w, d = it.dimensions_m.width, it.dimensions_m.depth
    horiz = w >= d
    L, D = (w, d) if horiz else (d, w)
    t = math.radians(it.rotation_deg)
    c, s_ = math.cos(t), math.sin(t)
    out = []
    for sgn in (-1, 1):
        y0_, y1_ = sgn * D / 2, sgn * (D / 2 + 0.5)
        corners = [(-L / 2, y0_), (L / 2, y0_), (L / 2, y1_), (-L / 2, y1_)]
        if not horiz:
            corners = [(y, x) for x, y in corners]
        out.append(np.array([(it.x_m + x * c - y * s_, it.y_m + x * s_ + y * c) for x, y in corners]))
    return out


def nav_grid(layout: Layout, cell: float = NAV_CELL_M) -> dict:
    room = np.array(layout.room.vertices_m, dtype=float)
    x0, y0 = room.min(axis=0)
    x1, y1 = room.max(axis=0)
    nx, ny = int(math.ceil((x1 - x0) / cell)), int(math.ceil((y1 - y0) / cell))
    cx = x0 + (np.arange(nx) + 0.5) * cell
    cy = y0 + (np.arange(ny) + 0.5) * cell
    X, Y = np.meshgrid(cx, cy)
    px, py = X.ravel(), Y.ravel()
    c = NAV_CLEARANCE_M
    inside = G.points_in_polygon(px, py, room)
    margin = inside.copy()
    for dx, dy in ((c, 0), (-c, 0), (0, c), (0, -c), (c, c), (c, -c), (-c, c), (-c, -c)):
        margin &= G.points_in_polygon(px + dx, py + dy, room)
    margin = inside & ~margin
    hard = np.zeros_like(inside)
    soft = margin.copy()
    h = cell / 2 + c
    q = cell / 2
    touch = [(0, 0), (h, 0), (-h, 0), (0, h), (0, -h), (q, q), (q, -q), (-q, q), (-q, -q)]
    hard_polys = [G.item_polygon(it) for it in layout.items]
    soft_polys = []
    for it in layout.items:
        style = seating_style(it)
        if style not in ("chairs", "stools", "benches"):
            continue
        n = max([m.seat_capacity for m in it.modes] or [0])
        if n <= 0:
            continue
        if style == "benches":
            soft_polys += bench_polygons(it)
            continue
        for cx_, cy_ in chair_spots(it, n):
            soft |= np.hypot(px - cx_, py - cy_) < CHAIR_BLOCK_R + c
    for f in layout.room.features:
        if f.type in NAV_WALKABLE_FEATURES and not (f.type == "cashier_lane" and f.queue_side_deg is not None) \
                and not (f.type == "zone" and getattr(f, "solid", False)):
            continue
        if f.type == "stairs" and f.capacity_ppm:
            # the stair opening itself is not floor: people step on and off at the landing
            if f.radius_m:
                hard |= np.hypot(px - f.x, py - f.y) < f.radius_m - 0.05
            continue
        if f.type == "wall":
            hard_polys += G.wall_polygons(f)
            continue
        if f.type == "curtain":
            # curtains can be pushed aside: walkable, but people prefer to go around
            segs = G.curtain_segments(f)
            if segs is not None:
                soft |= G.points_near_segments(px, py, segs, 0.1 + c)
            continue
        if f.type == "column":
            hard |= np.hypot(px - f.x, py - f.y) < (f.radius_m or 0.3) + c
            continue
        fp = G.feature_footprint(f, room)
        if fp is not None:
            hard_polys.append(fp)

    def mark(polys, offs, out):
        for poly in polys:
            x_lo, y_lo = poly.min(axis=0) - c - cell
            x_hi, y_hi = poly.max(axis=0) + c + cell
            sel = (px > x_lo) & (px < x_hi) & (py > y_lo) & (py < y_hi) & inside
            if not sel.any():
                continue
            idx = np.nonzero(sel)[0]
            hit = np.zeros(len(idx), dtype=bool)
            for dx, dy in offs:
                hit |= G.points_in_polygon(px[idx] + dx, py[idx] + dy, poly)
            out[idx[hit]] = True

    mark(hard_polys, touch, hard)
    mark(soft_polys, [(0, 0)], soft)
    code = np.where(~inside, 0, np.where(hard, 3, np.where(soft, 2, 1))).reshape(ny, nx)
    return {"x0": float(x0), "y0": float(y0), "cell": cell, "nx": nx, "ny": ny,
            "walk": ["".join(str(v) for v in row) for row in code.tolist()]}


def _access(layout: Layout):
    ent, ext = [], []
    for f in layout.room.features:
        if f.type == "stairs" or (f.type == "entry_door" and f.role and f.role != "internal"):
            role = f.role or "both"
            pt = (f.landing_x if f.landing_x is not None else f.x, f.landing_y if f.landing_y is not None else f.y)
            if role in ("entrance", "both"):
                ent.append((pt, f.id))
            if role in ("exit", "both"):
                ext.append((pt, f.id))
    doors = [((f.x, f.y), f.id) for f in layout.room.features if f.type == "entry_door" and not f.role]
    # doors inside the building (role "internal") are never where people arrive or leave
    ent = ent or doors or [(tuple(layout.room.vertices_m[0]), None)]
    ext = ext or doors or ent
    return ent, ext


def access_points(layout: Layout):
    ent, ext = _access(layout)
    return [p for p, _ in ent], [p for p, _ in ext]


def access_sources(layout: Layout):
    ent, ext = _access(layout)
    return [s for _, s in ent], [s for _, s in ext]


@dataclass(eq=False)
class Server:
    spec: dict
    idx: int
    queue: deque = field(default_factory=deque)
    side: list = field(default_factory=list)
    staff: Optional[dict] = None

    def is_open(self, t: int) -> bool:
        lo, hi = self.spec["active"]
        return lo <= t < hi

    def work(self) -> float:
        return sum(g.work for g in self.queue)

    def people(self) -> int:
        return sum(g.size for g in self.queue) + sum(g.size for g in self.side)


@dataclass(eq=False)
class Group:
    gid: str
    pidx: int
    persona: Persona
    size: int
    arrival: int
    steps: List[tuple]
    step: int = 0
    state: str = "PENDING"
    item: int = -1
    search_start: int = 0
    remaining: int = 0
    stress: float = 0.0
    last_db: float = 45.0
    utility: float = float("nan")
    E: float = 0.0
    seated_ever: bool = False
    server: Optional[Server] = None
    work: float = 0.0
    queue_start: Optional[int] = None
    side_until: int = 0
    holding_seat: bool = False
    has_tray: bool = False
    purchase: str = "none"
    plan: list = field(default_factory=list)
    post: list = field(default_factory=list)
    paid: bool = False
    next_server: Optional["Server"] = None
    final_state: str = "COMPLETED"
    last_item: int = -1
    pos: tuple = (0.0, 0.0)
    seat0: int = 0
    seats: int = 0
    pref: str = "anywhere"
    anchor: tuple = (0.0, 0.0)
    topup_n: int = 0
    topup_first: bool = False
    topup_forgot: bool = False
    back_to_cashier: bool = False
    after: Optional[tuple] = None
    borrowed: list = field(default_factory=list)
    joined: list = field(default_factory=list)
    join_ref: Optional[list] = None
    ent: int = 0
    ext: int = 0
    parent: Optional["Group"] = None
    present: Optional[int] = None
    pending: int = 0
    dishes: list = field(default_factory=list)
    diets: list = field(default_factory=list)
    prices: list = field(default_factory=list)
    extra_slots: list = field(default_factory=list)
    soup_extra: int = 0
    portion_factor: float = 1.0
    join_at: int = 0
    wander_pos: Optional[tuple] = None
    first_ready: int = -1
    came_from: Optional[tuple] = None
    gone: bool = False


def pres(g: "Group") -> int:
    return g.size if g.present is None else g.present


def present_bits(g: "Group") -> int:
    if g.present is None or g.present >= g.size:
        return g.seats
    out, k, b = 0, 0, g.seats
    while b and k < g.present:
        low = b & -b
        out |= low
        b ^= low
        k += 1
    return out


def build_menu_ctx(day, specs: List[dict]) -> Optional[dict]:
    if day is None:
        return None
    raw = [d.model_dump() if hasattr(d, "model_dump") else dict(d) for d in (day.dishes if hasattr(day, "dishes") else day.get("dishes", []))]
    slots: Dict[str, int] = defaultdict(int)
    for sp in specs:
        if sp["kind"] == "food":
            slots[sp["slot"]] += 1
    if not slots:
        return None
    dishes = [d for d in raw if d.get("category") in menu_lib.COUNTER_CATEGORIES and d.get("popularity", 1.0) > 0]
    assign = menu_lib.assign_counters(dishes, dict(slots))
    for d in dishes:
        d["counters"] = [c for c in assign.get(d["dish_id"], []) if c in slots]
    dishes = [d for d in dishes if d["counters"]]
    if not dishes:
        return None
    soup = next((i for i, d in enumerate(dishes) if d["category"] == "soup"), None)
    by_slot: Dict[str, List[str]] = {sl: [] for sl in slots}
    for d in dishes:
        for c in d["counters"]:
            by_slot[c].append(d["name"])
    return {
        "dishes": dishes,
        "price": np.array([[float(d["prices"].get(k, d["prices"].get("student", 2.0))) for k in menu_lib.PRICE_GROUPS]
                           for d in dishes]),
        "logpop": np.log(np.array([max(1e-6, float(d.get("popularity", 1.0))) for d in dishes])),
        "is_meat": np.array([d["diet"] in ("meat", "fish") for d in dishes]),
        "tags": [list(d.get("tags", [])) for d in dishes],
        "elig": {dt: np.array([menu_lib.eligible(dt, d) for d in dishes]) for dt in menu_lib.DIET_TYPES},
        "soup": soup,
        "slots": dict(slots),
        "by_slot": by_slot,
        "date": getattr(day, "date", None) if hasattr(day, "date") else day.get("date"),
        "weekday": getattr(day, "weekday", "") if hasattr(day, "weekday") else day.get("weekday", ""),
    }


DEFAULT_PURCHASE = {"eat": "meal", "socialize": "snack"}


def generate_groups(personas: List[Persona], rng: np.random.Generator, T: int, demand_scale: float = 1.0,
                    persona_demand: Optional[Dict[str, float]] = None) -> List[Group]:
    groups: List[Group] = []
    persona_demand = persona_demand or {}
    for pidx, p in enumerate(personas):
        mult = demand_scale * persona_demand.get(p.persona_id, 1.0)
        n = int(rng.poisson(max(0.0, p.daily_group_count_mean * mult)))
        wins = p.arrival_windows
        if not wins:
            continue
        ww = np.array([max(0.0, w.weight) for w in wins], dtype=float)
        ww = ww / ww.sum() if ww.sum() > 0 else np.full(len(wins), 1 / len(wins))
        sizes = np.array([int(k) for k in p.group_size_probs.keys()])
        sp = np.array(list(p.group_size_probs.values()), dtype=float)
        sp = sp / sp.sum()
        variants = p.activity_variants or [type("V", (), {"weight": 1.0, "sequence": p.activity_sequence})()]
        vw = np.array([max(0.0, v.weight) for v in variants], dtype=float)
        vw = vw / vw.sum() if vw.sum() > 0 else np.full(len(variants), 1 / len(variants))
        for k in range(n):
            w = wins[rng.choice(len(wins), p=ww)]
            arrival = int(rng.integers(w.start_min, max(w.start_min + 1, w.end_min)))
            if arrival >= T or arrival < 0:
                continue
            size = int(rng.choice(sizes, p=sp))
            seq = variants[rng.choice(len(variants), p=vw)].sequence
            steps = []
            for st in seq:
                if st.task not in TASK_IDX:
                    continue
                if st.probability < 1.0 and rng.random() >= st.probability:
                    continue
                dwell = int(round(rng.normal(st.dwell_mean_min, st.dwell_std_min)))
                kind = st.purchase or DEFAULT_PURCHASE.get(st.task, "none")
                steps.append((TASK_IDX[st.task], max(MIN_DWELL, dwell), kind))
            if not steps:
                continue
            groups.append(Group(f"{p.persona_id}_{k:03d}", pidx, p, size, arrival, steps))
    return groups


def run_seed(prep: PreparedLayout, personas: List[Persona], seed: int, record_telemetry: bool = False,
             demand_scale: float = 1.0, record_playback: bool = False, staff: Optional[list] = None,
             menu_ctx: Optional[dict] = None) -> Dict:
    rng = np.random.default_rng(seed)
    T, n = prep.T, prep.n
    fld = prep.field
    ns, m, k_dyn = fld.ns, fld.m, fld.k
    P = len(PERIODS)
    nP = len(personas)
    amb_db = prep.layout.room.ambient_db
    amb_E = 10.0 ** (amb_db / 10.0)
    chatter_E = 10.0 ** (QUEUE_CHATTER_DB / 10.0)
    W = UTILITY_WEIGHTS

    groups = generate_groups(personas, rng, T, demand_scale, dict(prep.layout.persona_demand))
    arrivals = defaultdict(list)
    for g in groups:
        arrivals[g.arrival].append(g)

    servers = [Server(s, i) for i, s in enumerate(prep.servers)]
    foods = [s for s in servers if s.spec["kind"] == "food"]
    lanes = [s for s in servers if s.spec["kind"] == "cashier"]
    returns = [s for s in servers if s.spec["kind"] == "return"]
    trays = [s for s in servers if s.spec["kind"] == "tray"]
    stations_by_kind: Dict[str, List[Server]] = defaultdict(list)
    for sv in servers:
        if sv.spec["kind"] == "station":
            stations_by_kind[sv.spec["station_kind"]].append(sv)
    flow_on = prep.flow_enabled
    S = len(servers)
    slot_srv: Dict[str, List[Server]] = defaultdict(list)
    for sv in foods:
        slot_srv[sv.spec["slot"]].append(sv)
    ctx = menu_ctx
    nD = len(ctx["dishes"]) if ctx else 0
    nDT = len(menu_lib.DIET_TYPES)
    dish_sold = np.zeros(nD)
    dish_persona = np.zeros((nP, nD))
    diet_people = np.zeros(nDT)
    diet_buy = np.zeros(nDT)
    diet_nomatch = np.zeros(nDT)
    diet_left = np.zeros(nDT)
    diet_wait_num = np.zeros(nDT)
    diet_wait_den = np.zeros(nDT)
    nomatch_reason = np.zeros(len(NOMATCH_REASONS))
    nomatch_left = 0
    nomatch_snack = 0
    came_along = 0
    p_nofood = np.zeros(nP)
    p_spend = np.zeros(nP)
    p_buyers = np.zeros(nP)
    revenue = 0.0
    split_groups = 0
    parties_n = 0
    regroup_sum = 0.0
    regroup_n = 0
    joiners: List[Group] = []
    pool = [sp if isinstance(sp, dict) else sp.model_dump() for sp in (staff or DEFAULT_STAFF)] or DEFAULT_STAFF
    by_id = {sp["staff_id"]: sp for sp in pool}
    sw = np.array([max(0.0, float(sp.get("weight", 1.0))) for sp in pool])
    sw = sw / sw.sum() if sw.sum() > 0 else np.full(len(pool), 1 / len(pool))
    rng_staff = np.random.default_rng(seed + 104729)
    feat_by_id = {f.id: f for f in prep.layout.room.features}
    for sv in lanes:
        pin = feat_by_id[sv.spec["fid"]].staff_id
        sv.staff = by_id.get(pin) if pin else None
        if sv.staff is None:
            sv.staff = pool[int(rng_staff.choice(len(pool), p=sw))]
    p_nocash = np.zeros(nP)
    p_forgot = np.zeros(nP)
    no_cash_people = 0

    occ = np.zeros(n, dtype=int)
    extra = np.zeros(n, dtype=int)
    seat_mask = [0] * n
    blocked = np.zeros(n, dtype=bool)
    chairs_moved = 0
    borrow_groups = 0
    join_groups = 0
    join_tables = 0
    item_chairs_in = np.zeros(n)
    field_prev = np.full(n, amb_db)
    searching: List[Group] = []
    seated: List[Group] = []
    in_flow: List[Group] = []

    state_people = np.zeros((len(ALL_STATES), T))
    persona_people = np.zeros((nP, T))
    noise_exit_t = np.zeros((nP, T))
    balk_t = np.zeros((nP, T))
    room_db = np.zeros(T)
    exp_db_num = np.zeros(T)
    exp_db_den = np.zeros(T)
    eat_starts = np.zeros(T)
    seat_min = np.zeros((n, P))
    cap_min = np.zeros((n, P))
    db_sum = np.zeros((n, P))
    db_cnt = np.zeros(P)
    over60 = np.zeros(n)
    item_exp_num = np.zeros(n)
    item_exp_den = np.zeros(n)
    item_noise_exits = np.zeros(n)
    item_balk_desired = np.zeros(n)
    item_groups = np.zeros(n)
    door_balks = 0
    src_E_sum = np.zeros((ns, P))
    p_arrived = np.zeros(nP)
    p_balked = np.zeros(nP)
    p_qbalk = np.zeros(nP)
    p_noise = np.zeros(nP)
    p_seated = np.zeros(nP)
    p_expdb = np.zeros(nP)
    p_pmin = np.zeros(nP)
    p_wait_num = np.zeros(nP)
    p_wait_den = np.zeros(nP)
    s_qlen = np.zeros((S, T))
    s_busy = np.zeros((S, T))
    s_served = np.zeros(S)
    s_qbalk = np.zeros(S)
    waits_meal: List[tuple] = []
    waits_all: List[tuple] = []
    meals_sold = 0
    own_food = 0
    snacks_sold = 0
    breakfasts_sold = 0
    tel = defaultdict(list) if record_telemetry else None
    entrances, exits = access_points(prep.layout)
    rng_door = np.random.default_rng(seed + 7919)
    for gi, g in enumerate(groups):
        g.ent = int(rng_door.integers(len(entrances)))
        g.ext = int(rng_door.integers(len(exits)))
        g.pos = entrances[g.ent]
        g.pb = gi
    ents: List[Group] = list(groups)
    rng_pref = np.random.default_rng(seed + 31337)
    seat_items = [j for j, it in enumerate(prep.layout.items) if any(m.seat_capacity > 0 for m in it.modes)]
    for g in groups:
        sp = {k: max(0.0, float(v)) for k, v in (g.persona.seat_preferences or {}).items() if k in SEAT_PREFS}
        if not sp or sum(sp.values()) <= 0:
            sp = {"anywhere": 1.0}
        keys = list(sp)
        w = np.array([sp[k] for k in keys])
        g.pref = keys[int(rng_pref.choice(len(keys), p=w / w.sum()))]
        if seat_items:
            j0 = seat_items[int(rng_pref.integers(len(seat_items)))]
            g.anchor = (float(fld.item_pos[j0][0]), float(fld.item_pos[j0][1]))
    room_v = np.array(prep.layout.room.vertices_m, dtype=float)
    pref_D = max(1.0, 0.5 * float(np.hypot(*(room_v.max(axis=0) - room_v.min(axis=0)))))
    tg = fld.grid
    tgx0, tgy0, tcell, tnx, tny = tg["x0"], tg["y0"], tg["cell"], tg["nx"], tg["ny"]
    rg = traffic_grid_spec(prep.layout)
    rx0, ry0, rcell, rnx, rny = rg["x0"], rg["y0"], rg["cell"], rg["nx"], rg["ny"]
    traffic = np.zeros((P, rny, rnx))
    last_xy: Dict[int, tuple] = {}
    pb = None
    if record_playback:
        ins = fld.grid["inside"]
        pb = {"groups": [[g.pidx, g.size, g.ent, g.ext, int(round(100 * g.persona.walk_speed_mps)), -1] for g in groups],
              "frames": [], "item_db": [],
              "entrances": entrances, "exits": exits,
              "chair_moves": [], "table_joins": [],
              "stairs": [{"fid": st["fid"], "top": [round(st["top"][0], 2), round(st["top"][1], 2)],
                          "away": [round(st["away"][0], 3), round(st["away"][1], 3)]} for st in (prep.stairs or [])],
              "stair_wait": [],
              "servers": [{"fid": sv["fid"], "kind": sv["kind"], "station_kind": sv["station_kind"], "label": sv["label"],
                           "front": [round(sv["front"][0], 2), round(sv["front"][1], 2)],
                           "qdir": [round(sv["qdir"][0], 3), round(sv["qdir"][1], 3)], "row": sv["row"],
                           "turn": [round(sv["turn"][0], 3), round(sv["turn"][1], 3)]}
                          for sv in prep.servers],
              "staff": {},
              "nav": prep.nav or nav_grid(prep.layout),
              "noise_grid": {"x0": tgx0, "y0": tgy0, "cell": tcell, "nx": tnx, "ny": tny,
                             "inside": ["".join("1" if v else "0" for v in row) for row in ins.tolist()],
                             "every_min": NOISE_GRID_EVERY_MIN, "frames": []}}

    if pb is not None and ctx:
        pb["menu"] = {"date": ctx["date"], "weekday": ctx["weekday"], "by_slot": ctx["by_slot"],
                      "servers": {sv.spec["fid"]: sv.spec["slot"] for sv in foods}}
    if pb is not None:
        pb["staff"] = {sv.spec["fid"]: {"name": sv.staff.get("name"), "time_factor": sv.staff.get("time_factor", 1.0),
                                         "color": sv.staff.get("color")}
                       for sv in lanes}

    def log(t, g, state, item, db, excess, util):
        if tel is None:
            return
        tel["minute"].append(t)
        tel["group_id"].append(g.gid)
        tel["persona_id"].append(g.persona.persona_id)
        tel["group_size"].append(g.size)
        tel["state"].append(state)
        tel["item_id"].append(prep.item_ids[item] if item >= 0 else None)
        tel["local_db"].append(round(float(db), 2))
        tel["db_excess"].append(round(float(excess), 2))
        tel["utility_score"].append(None if util is None or math.isnan(util) else round(float(util), 3))

    zone_on = prep.zone_kind is not None and bool(prep.zone_kind.any())

    def utility(g: Group, t: int, task: Optional[int] = None) -> np.ndarray:
        p = g.persona
        cap_t = np.maximum(0, prep.cap[:, t] + extra)
        fit = 1.0 - np.clip(cap_t - occ - g.size, 0, None) / np.maximum(cap_t, 1)
        u = W["fit"] * fit
        if p.needs_power:
            u += W["power"] * np.where(prep.has_power, 1.0, -1.0)
        if p.needs_writable_surface:
            u += W["write"] * np.where(prep.has_write, 1.0, -1.0)
        if p.needs_call_pod:
            u += W["pod"] * prep.is_pod
        u -= W["noise"] * np.maximum(0.0, field_prev - p.noise_limit_db)
        u -= W["share"] * (occ > 0)
        if task is not None and zone_on:
            tname = TASKS[task]
            if tname == "solo_study":
                u += ZONE_BONUS["calm_study"] * (prep.zone_kind == ZONE_CALM) + ZONE_BONUS["loud_study"] * (prep.zone_kind == ZONE_LOUD)
            elif tname in ("group_work", "socialize", "call"):
                u += ZONE_BONUS["loud_social"] * (prep.zone_kind == ZONE_LOUD)
        if g.pref == "anywhere":
            d = np.hypot(fld.item_pos[:, 0] - g.anchor[0], fld.item_pos[:, 1] - g.anchor[1])
            u += W["pref"] * (1.0 - np.minimum(1.0, d / pref_D))
        elif prep.pref_scores and g.pref in prep.pref_scores:
            u += W["pref"] * prep.pref_scores[g.pref]
        u += W["jitter"] * rng.random(n)
        return u

    def enqueue(s: Server, g: Group, state: str):
        mu = s.spec["service_min"]
        kind = s.spec["kind"]
        sk = s.spec["station_kind"]
        if kind == "food" or (kind == "station" and sk in SELF_SCOOP_STATIONS):
            mu *= g.persona.portion_size / g.persona.scoop_speed
            if kind == "food":
                mu *= g.portion_factor
        elif kind == "tray" or (kind == "station" and sk in SELF_SERVICE_SPEED_KINDS):
            mu /= g.persona.scoop_speed
        elif kind == "cashier" and getattr(s, "staff", None):
            mu *= float(s.staff.get("time_factor", 1.0))
        people = g.topup_n if (kind == "station" and sk == "topup") else g.size
        g.work = float(sum(max(0.05 * mu, rng.normal(mu, 0.25 * mu)) for _ in range(max(1, people))))
        g.server = s
        g.state = state
        s.queue.append(g)
        if g not in in_flow:
            in_flow.append(g)

    def to_lane(g: Group, t: int, lane: Optional[Server] = None):
        open_l = [s for s in lanes if s.is_open(t)] or lanes
        lane = lane or min(open_l, key=lambda s: (s.work() + 0.01 * s.people(), rng.random()))
        if lane.spec["side"] and rng.random() < g.persona.side_station_prob:
            g.server = lane
            g.state = "QUEUE_CASHIER"
            g.side_until = t + max(1, int(round(g.size * SIDE_STATION_MIN_PER_PERSON + rng.random())))
            lane.side.append(g)
            if g not in in_flow:
                in_flow.append(g)
        else:
            enqueue(lane, g, "QUEUE_CASHIER")

    def build_plan(g: Group, kind: str, t: int = 0):
        g.plan, g.post, g.paid = [], [], False
        if kind == "breakfast":
            g.plan.append("bakery")
        if "cutlery" in stations_by_kind and (kind in TRAY_PURCHASES or rng.random() < 0.3):
            g.post.append("cutlery")
        for k, ss in stations_by_kind.items():
            if k == "cutlery" or (k == "bakery" and kind == "breakfast"):
                continue
            if kind in ("snack", "breakfast") and k not in SNACK_STATIONS:
                continue
            prob = g.persona.station_probs.get(k, 0.0)
            if kind == "breakfast" and k == "coffee":
                prob = min(0.85, 2.0 * prob + 0.2)
            if rng.random() < prob:
                (g.post if k == "water" else g.plan).append(k)

    def visit_next(g: Group, t: int, kinds: list) -> bool:
        while kinds:
            k = kinds.pop(0)
            if k.startswith("food:"):
                open_f = [sv for sv in slot_srv.get(k[5:], []) if sv.is_open(t)]
                if open_f:
                    enqueue(min(open_f, key=lambda q: (q.work(), rng.random())), g, "QUEUE_FOOD")
                    return True
                continue
            open_s = [sv for sv in stations_by_kind.get(k, []) if sv.is_open(t)]
            if open_s:
                enqueue(min(open_s, key=lambda q: (q.work(), rng.random())), g, "AT_STATION")
                return True
        return False

    def take_tray_then(g: Group, t: int, target: Optional[Server]) -> bool:
        open_t = [sv for sv in trays if sv.is_open(t)]
        if not open_t or g.purchase not in TRAY_PURCHASES:
            return False
        tx, ty = target.spec["front"] if target is not None else g.pos
        tr = min(open_t, key=lambda q: (q.work() + 0.15 * math.hypot(q.spec["front"][0] - tx, q.spec["front"][1] - ty),
                                        rng.random()))
        g.next_server = target
        start_flow(g, t, tr, "AT_STATION")
        return True

    def next_step(g: Group, t: int):
        if not visit_next(g, t, g.plan):
            to_lane(g, t)

    topups = []

    def topup_machine(t: int):
        open_m = [sv for sv in stations_by_kind.get("topup", []) if sv.is_open(t)]
        return min(open_m, key=lambda q: (q.work(), rng.random())) if open_m else None

    def check_balance(g: Group, t: int, kind: str, prices: Optional[list] = None, alone: Optional[bool] = None) -> bool:
        nonlocal no_cash_people
        g.topup_n, g.topup_first, g.topup_forgot = 0, False, False
        if topup_machine(t) is None:
            return True
        p = g.persona
        if prices:
            price = np.array(prices, dtype=float)
        else:
            price = np.full(g.size, PRICES.get(p.price_group, PRICES["student"]).get(kind, 3.0))
        bal = rng.exponential(max(0.01, p.balance_mean_eur), g.size) if p.balance_mean_eur > 0 else np.zeros(g.size)
        need = int((bal < price).sum())
        if need == 0:
            return True
        no_cash = int(rng.binomial(need, 1.0 - p.has_cash_prob))
        if no_cash and (alone if alone is not None else g.size == 1):
            no_cash_people += 1
            p_nocash[g.pidx] += 1
            return False
        g.topup_n = need - no_cash if g.size > 1 else need
        if g.topup_n <= 0:
            return True
        if rng.random() < p.forget_topup_prob:
            g.topup_forgot = True
        else:
            g.topup_first = True
        return True

    def start_flow(g: Group, t: int, server: Optional[Server], state: Optional[str]):
        if g.topup_first:
            m_ = topup_machine(t)
            if m_ is not None:
                g.topup_first = False
                g.after = (server, state)
                enqueue(m_, g, "AT_STATION")
                return
        if server is not None:
            enqueue(server, g, state)
        else:
            next_step(g, t)

    def choose_meals(g: Group, t: int, lane_wait: float):
        p = g.persona
        pg = PG_IDX.get(p.price_group, 0)
        mix = {k: max(0.0, float(v)) for k, v in (p.diet_mix or {}).items() if k in DIET_IDX}
        if not mix or sum(mix.values()) <= 0:
            mix = {"anything": 1.0}
        dkeys = list(mix)
        dw = np.array([mix[k] for k in dkeys])
        dw = dw / dw.sum()
        slot_wait = {}
        for sl, ss in slot_srv.items():
            op = [sv.work() for sv in ss if sv.is_open(t)]
            if op:
                slot_wait[sl] = min(op)
        dishes = ctx["dishes"]
        price = ctx["price"][:, pg]
        base = ctx["logpop"] - p.price_sensitivity * price
        taste = p.taste or {}
        for i, tg in enumerate(ctx["tags"]):
            base[i] += sum(float(taste.get(x, 0.0)) for x in tg)
        meat_bonus = float(taste.get("meat", 0.0)) * ctx["is_meat"]
        wait_d = np.array([min([slot_wait[c] for c in d["counters"] if c in slot_wait], default=np.inf) for d in dishes])
        q_ok = wait_d + lane_wait <= p.queue_patience_min
        out = []
        for _ in range(g.size):
            dt = dkeys[int(rng.choice(len(dkeys), p=dw))]
            cap = p.max_spend_eur * math.exp(rng.normal(0.0, SPEND_SPREAD))
            el = ctx["elig"][dt]
            af = el & (price <= cap)
            ok = af & q_ok & np.isfinite(wait_d)
            u = base - CHOICE_QUEUE_WEIGHT * np.where(np.isfinite(wait_d), wait_d, 0.0) + rng.gumbel(size=nD)
            if dt in ("anything", "no_pork"):
                u = u + meat_bonus
            u[~ok] = -np.inf
            u0 = NOTHING_UTILITY + p.pickiness + rng.gumbel()
            best = int(np.argmax(u)) if ok.any() else -1
            if best >= 0 and u[best] > u0:
                out.append((dt, cap, best, None))
            else:
                reason = "diet" if not el.any() else "budget" if not af.any() else "queue" if not ok.any() else "taste"
                out.append((dt, cap, None, reason))
        return out, slot_wait

    def start_meal(pg_: Group, t: int, slot: str, members: list, alone: Optional[bool]) -> bool:
        nonlocal revenue
        pgi = PG_IDX.get(pg_.persona.price_group, 0)
        pool = [sv for sv in slot_srv[slot] if sv.is_open(t)]
        s = min(pool, key=lambda q: (q.work(), rng.random()))
        pg_.dishes = [m[2] for m in members]
        pg_.diets = [m[0] for m in members]
        prices, extra, n_soup = [], set(), 0
        soup = ctx["soup"]
        for dt, cap, di, _ in members:
            if di is None:
                prices.append(0.0)
                continue
            pr = float(ctx["price"][di, pgi])
            if (soup is not None and di != soup and rng.random() < pg_.persona.soup_prob
                    and pr + ctx["price"][soup, pgi] <= cap):
                pr += float(ctx["price"][soup, pgi])
                n_soup += 1
                sl = ctx["dishes"][soup]["counters"]
                if slot not in sl:
                    extra.add(min(sl, key=lambda c: min([q.work() for q in slot_srv[c]], default=0.0)))
            prices.append(pr)
        pg_.prices = prices
        pg_.soup_extra = n_soup
        pg_.extra_slots = sorted(extra)
        por = [ctx["dishes"][m[2]].get("portion", 1.0) for m in members if m[2] is not None]
        pg_.portion_factor = float(np.mean(por)) if por else 1.0
        if not check_balance(pg_, t, "meal", prices, alone):
            return False
        pg_.purchase, pg_.queue_start = "meal", t
        build_plan(pg_, "meal")
        pg_.plan = [f"food:{x}" for x in pg_.extra_slots] + pg_.plan
        if not take_tray_then(pg_, t, s):
            start_flow(pg_, t, s, "QUEUE_FOOD")
        return True

    def menu_purchase(g: Group, t: int, lane_wait: float) -> str:
        nonlocal nomatch_left, nomatch_snack, came_along, split_groups, parties_n
        choices, slot_wait = choose_meals(g, t, lane_wait)
        for dt, _, di, reason in choices:
            diet_people[DIET_IDX[dt]] += 1
            if di is None:
                diet_nomatch[DIET_IDX[dt]] += 1
                nomatch_reason[NOMATCH_REASONS.index(reason)] += 1
            else:
                diet_buy[DIET_IDX[dt]] += 1
        buyers = [c for c in choices if c[2] is not None]
        if not buyers:
            reasons = [c[3] for c in choices]
            if reasons.count("queue") * 2 >= len(reasons):
                best = min([sv for sv in foods if sv.is_open(t)], key=lambda q: q.work())
                s_qbalk[best.idx] += g.size
                return "balk"
            if rng.random() < g.persona.no_match_leave_prob:
                nomatch_left += g.size
                p_nofood[g.pidx] += g.size
                for c in choices:
                    diet_left[DIET_IDX[c[0]]] += 1
                return "nofood"
            nomatch_snack += g.size
            return "snack"
        came_along += len(choices) - len(buyers)
        dish_slot = {}
        for c in buyers:
            di = c[2]
            if di not in dish_slot:
                cs = [x for x in ctx["dishes"][di]["counters"] if x in slot_wait]
                dish_slot[di] = min(cs, key=lambda x: (slot_wait[x], rng.random()))
        parties: Dict[str, list] = defaultdict(list)
        for c in buyers:
            parties[dish_slot[c[2]]].append(c)
        big = max(parties, key=lambda k: len(parties[k]))
        parties[big].extend(c for c in choices if c[2] is None)
        if len(parties) == 1:
            if not start_meal(g, t, big, parties[big], None):
                return "nocash"
            return "queued"
        split_groups += 1
        parties_n += len(parties)
        g.state, g.present, g.pending = "SPLIT", 0, len(parties)
        for k_, (sl, mem) in enumerate(sorted(parties.items())):
            c = Group(f"{g.gid}_p{k_}", g.pidx, g.persona, len(mem), t, g.steps)
            c.parent, c.ent, c.ext, c.pos, c.step = g, g.ent, g.ext, g.pos, g.step
            c.pref, c.anchor = g.pref, g.anchor
            c.pb = len(ents)
            ents.append(c)
            if pb is not None:
                pb["groups"].append([g.pidx, c.size, g.ent, g.ext, int(round(100 * g.persona.walk_speed_mps)), g.pb])
            start_meal(c, t, sl, mem, False)
        return "queued"

    def party_done(c: Group, t: int):
        par = c.parent
        if c in in_flow:
            in_flow.remove(c)
        c.server = None
        par.pending -= 1
        if par.gone:
            c.parent = None
            c.state = "SEARCHING"
            depart(c, t, "COMPLETED")
            if c.state == "RETURNING_DISHES" and c not in in_flow:
                in_flow.append(c)
            return
        if par.state == "SPLIT":
            par.present = c.size
            par.has_tray = True
            par.paid = True
            par.purchase = "meal"
            par.pos = c.pos
            par.came_from = c.pos
            par.first_ready = t
            c.state = "MERGED"
            seat_after_purchase(par, t)
            return
        c.state = "SEARCHING"
        c.join_at = t + 1
        if rng.random() < WANDER_PROB and seat_items:
            j_ = seat_items[int(rng.integers(len(seat_items)))]
            c.wander_pos = (float(item_xy[j_][0]), float(item_xy[j_][1]))
            c.join_at += int(rng.integers(1, 3))
        joiners.append(c)

    def begin_purchase(g: Group, t: int, kind: str) -> str:
        if not flow_on or kind == "none":
            return "skip"
        open_l = [s for s in lanes if s.is_open(t)]
        if not open_l:
            return "skip"
        lane_wait = min(s.work() for s in open_l)
        patience = g.persona.queue_patience_min
        if kind == "meal" and ctx and any(sv.is_open(t) for sv in foods):
            r = menu_purchase(g, t, lane_wait)
            if r != "snack":
                return r
            kind = "snack"
        if kind == "meal":
            open_f = [s for s in foods if s.is_open(t)]
            if open_f:
                offers = sorted({s.spec["offering"] for s in open_f})
                wts = np.array([max(0.0, g.persona.menu_weights.get(o, 0.0)) for o in offers], dtype=float)
                if wts.sum() <= 0:
                    wts = np.ones(len(offers))
                off = offers[rng.choice(len(offers), p=wts / wts.sum())]
                pool = [s for s in open_f if s.spec["offering"] == off]
                s = min(pool, key=lambda q: (q.work(), rng.random()))
                if s.work() + lane_wait > patience:
                    s_qbalk[s.idx] += g.size
                    return "balk"
                if not check_balance(g, t, "meal"):
                    return "nocash"
                g.purchase, g.queue_start = "meal", t
                build_plan(g, "meal")
                if not take_tray_then(g, t, s):
                    start_flow(g, t, s, "QUEUE_FOOD")
                return "queued"
            bakery_open = any(sv.is_open(t) for sv in stations_by_kind.get("bakery", []))
            kind = "breakfast" if bakery_open else "snack"
        if lane_wait > patience:
            best = min(open_l, key=lambda q: q.work())
            s_qbalk[best.idx] += g.size
            return "balk"
        if not check_balance(g, t, kind):
            return "nocash"
        g.purchase, g.queue_start = kind, t
        build_plan(g, kind, t)
        if kind == "breakfast":
            bak = [sv for sv in stations_by_kind.get("bakery", []) if sv.is_open(t)]
            if take_tray_then(g, t, min(bak, key=lambda q: q.work()) if bak else None):
                return "queued"
        start_flow(g, t, None, None)
        return "queued"

    def chair_move(t: int, item: int, delta: int):
        extra[item] += delta
        if pb is not None:
            pb["chair_moves"].append([t, int(item), int(delta)])

    def take_seats(j: int, size: int, cap: int) -> int:
        bits, got = 0, 0
        for limit in (cap, 62):
            for k in range(limit):
                if got >= size:
                    break
                if not ((seat_mask[j] | bits) >> k) & 1:
                    bits |= 1 << k
                    got += 1
        seat_mask[j] |= bits
        return bits

    def leave_seat(g: Group, t: int):
        if g.joined:
            for k, nk in g.joined:
                occ[k] -= nk
                blocked[k] = False
                seat_mask[k] = 0
            g.joined = []
            if g.join_ref is not None:
                g.join_ref[1] = t
                g.join_ref = None
            g.seats = 0
            g.last_item = g.item
            g.item = -1
            return
        seat_mask[g.item] &= ~g.seats
        g.seats = 0
        occ[g.item] -= g.size
        for k, c in g.borrowed:
            chair_move(t, g.item, -c)
            chair_move(t, k, +c)
        g.borrowed = []
        g.last_item = g.item
        g.item = -1

    def try_borrow(g: Group, t: int, task: int, cap_t: np.ndarray):
        nonlocal chairs_moved, borrow_groups
        free = cap_t - occ
        cand = (prep.allowed[task, :, t] & ~blocked & prep.extend_ok & (prep.cap[:, t] > 0) & (free >= 1) & (free < g.size)
                & (g.size - free + np.maximum(extra, 0) <= MAX_EXTRA_CHAIRS)
                & (field_prev - g.persona.noise_limit_db <= MAX_EXPECTED_EXCESS_DB))
        if not cand.any():
            return -1
        u = utility(g, t, task)
        u[~cand] = -np.inf
        for j in np.argsort(-u):
            if not np.isfinite(u[j]):
                break
            need = int(g.size - free[j])
            plan, got = [], 0
            for k in prep.near[j]:
                fk = int(cap_t[k] - occ[k])
                if prep.lend_ok[k] and fk > 0 and not blocked[k]:
                    take = min(fk, need - got)
                    plan.append((int(k), take))
                    got += take
                    if got >= need:
                        break
            if got >= need:
                for k, c in plan:
                    chair_move(t, k, -c)
                    chair_move(t, j, +c)
                g.borrowed = plan
                chairs_moved += need
                borrow_groups += 1
                item_chairs_in[j] += need
                return int(j)
        return -1

    def try_join(g: Group, t: int, task: int, cap_t: np.ndarray):
        nonlocal join_groups, join_tables
        if not prep.join_adj:
            return -1
        okt = (prep.allowed[task, :, t] & ~blocked & (occ == 0) & (cap_t > 0)
               & (field_prev - g.persona.noise_limit_db <= MAX_EXPECTED_EXCESS_DB))
        cand = okt & np.array([bool(a) for a in prep.join_adj])
        if not cand.any():
            return -1
        u = utility(g, t, task)
        u[~cand] = -np.inf
        for j in np.argsort(-u):
            if not np.isfinite(u[j]):
                break
            cluster, got, frontier = [int(j)], int(cap_t[j]), list(prep.join_adj[j])
            while got < g.size and frontier and len(cluster) < JOIN_MAX_TABLES:
                frontier = [k for k in frontier if okt[k] and k not in cluster]
                if not frontier:
                    break
                k = max(frontier, key=lambda q: u[q] if np.isfinite(u[q]) else -1e9)
                cluster.append(int(k))
                got += int(cap_t[k])
                frontier += [q for q in prep.join_adj[k] if q not in cluster]
            if got < g.size:
                continue
            left, bits_off, parts = g.size, 0, []
            for k in cluster:
                nk = min(left, int(cap_t[k]))
                occ[k] += nk
                left -= nk
                blocked[k] = True
                seat_mask[k] = (1 << int(cap_t[k])) - 1
                parts.append((k, nk))
            g.joined = parts
            g.seats = (1 << g.size) - 1
            join_groups += 1
            join_tables += len(cluster)
            if pb is not None:
                g.join_ref = [t, T, g.pb] + cluster
                pb["table_joins"].append(g.join_ref)
            return int(j)
        return -1

    def depart(g: Group, t: int, final: str):
        g.gone = True
        if g.item >= 0:
            leave_seat(g, t)
        if g.has_tray and returns:
            pos = prep.field.item_pos[g.last_item] if g.last_item >= 0 else np.array(prep.servers[0]["pos"])
            s = min(returns, key=lambda r: math.hypot(r.spec["pos"][0] - pos[0], r.spec["pos"][1] - pos[1]))
            g.final_state = final
            g.has_tray = False
            enqueue(s, g, "RETURNING_DISHES")
        else:
            g.state = final

    def finish_purchase(g: Group, t: int):
        nonlocal meals_sold, snacks_sold, breakfasts_sold, revenue
        wait = t + 1 - (g.queue_start if g.queue_start is not None else t)
        waits_all.append((wait, g.size))
        p_wait_num[g.pidx] += wait * g.size
        p_wait_den[g.pidx] += g.size
        if g.dishes:
            nb = 0
            for di, dt, pr in zip(g.dishes, g.diets, g.prices):
                diet_wait_num[DIET_IDX[dt]] += wait
                diet_wait_den[DIET_IDX[dt]] += 1
                if di is None:
                    continue
                nb += 1
                dish_sold[di] += 1
                dish_persona[g.pidx, di] += 1
                revenue += pr
                p_spend[g.pidx] += pr
                p_buyers[g.pidx] += 1
            if ctx and ctx["soup"] is not None and g.soup_extra:
                dish_sold[ctx["soup"]] += g.soup_extra
                dish_persona[g.pidx, ctx["soup"]] += g.soup_extra
            if nb:
                waits_meal.append((wait, nb))
            meals_sold += nb
        elif g.purchase == "meal":
            waits_meal.append((wait, g.size))
            meals_sold += g.size
            pr = PRICES.get(g.persona.price_group, PRICES["student"])["meal"]
            revenue += pr * g.size
            p_spend[g.pidx] += pr * g.size
            p_buyers[g.pidx] += g.size
        elif g.purchase == "breakfast":
            breakfasts_sold += g.size
            revenue += PRICES.get(g.persona.price_group, PRICES["student"])["breakfast"] * g.size
        else:
            snacks_sold += g.size
            revenue += PRICES.get(g.persona.price_group, PRICES["student"])["snack"] * g.size
        if g.server is not None and g.server.spec.get("exit_pos"):
            g.pos = g.server.spec["exit_pos"]
        if g.topup_n:
            topups.append(g.topup_n)
        g.has_tray = g.purchase in TRAY_PURCHASES or rng.random() >= SNACK_NOTHING_TO_RETURN
        g.paid = True
        g.queue_start = None
        g.server = None
        if visit_next(g, t, g.post):
            return
        seat_after_purchase(g, t)

    def seat_after_purchase(g: Group, t: int):
        if g.parent is not None:
            party_done(g, t)
            return
        g.server = None
        if g in in_flow:
            in_flow.remove(g)
        task, dwell, _ = g.steps[g.step]
        if g.purchase == "breakfast":
            dwell = max(MIN_DWELL, int(round(dwell * BREAKFAST_DWELL_FACTOR)))
            g.steps[g.step] = (task, dwell, g.steps[g.step][2])
        if g.holding_seat and g.item >= 0:
            g.holding_seat = False
            g.state = TASK_TO_STATE[TASKS[task]]
            g.remaining = dwell
            if g.state == "EATING" and t + 1 < T:
                eat_starts[t + 1] += pres(g)
            seated.append(g)
        else:
            g.state = "SEARCHING"
            g.search_start = t + 1
            searching.append(g)

    def record_balk(g: Group, t: int, task: int, queue: bool):
        nonlocal door_balks
        g.gone = True
        g.state = "BALKED"
        p_balked[g.pidx] += g.size
        balk_t[g.pidx, t] += g.size
        if queue:
            p_qbalk[g.pidx] += g.size
        else:
            cand = prep.allowed[task, :, t]
            if cand.any():
                u = utility(g, t, task)
                u[~cand] = -np.inf
                item_balk_desired[int(np.argmax(u))] += g.size
            else:
                door_balks += g.size
        log(t, g, "BALKED", -1, room_db[t - 1] if t else amb_db, 0.0, None)

    item_xy = prep.field.item_pos

    room_xy = np.array(prep.layout.room.vertices_m, dtype=float)
    bx0, by0 = room_xy.min(axis=0) + 0.2
    bx1, by1 = room_xy.max(axis=0) - 0.2

    def qpos(sv: Server, k: float):
        fx, fy = sv.spec["front"]
        dx, dy = sv.spec["qdir"]
        per_row = sv.spec.get("row", QUEUE_ROW_PEOPLE)
        tx, ty = sv.spec.get("turn", (-dy, dx))
        a, b = min(k, per_row - 1), max(0.0, k - (per_row - 1))
        x = fx + (dx * a + tx * b) * QUEUE_SPACING_M
        y = fy + (dy * a + ty * b) * QUEUE_SPACING_M
        return (min(max(x, bx0), bx1), min(max(y, by0), by1))

    def update_positions():
        for sv in servers:
            cum = 0
            for g in sv.queue:
                g.pos = qpos(sv, cum + (g.size - 1) / 2.0)
                cum += g.size
            for g in sv.side:
                g.pos = sv.spec["side_pos"] or sv.spec["front"]
        for g in seated:
            g.pos = (float(item_xy[g.item][0]), float(item_xy[g.item][1]))

    router = prep.router

    def walk(a, b, people: int, per: int):
        if router is not None and math.hypot(b[0] - a[0], b[1] - a[1]) > 0.6:
            pts = router.route(a, b)
            if len(pts) > 2:
                for q in range(1, len(pts)):
                    walk_seg(pts[q - 1], pts[q], people, per)
                return
        walk_seg(a, b, people, per)

    def walk_seg(a, b, people: int, per: int):
        L = math.hypot(b[0] - a[0], b[1] - a[1])
        if L < 1e-6:
            return
        k = int(math.ceil(L / (rcell * 0.5)))
        w = people * (L / rcell) / (k + 1)
        for s_ in range(k + 1):
            f_ = s_ / k
            i_ = int((a[0] + (b[0] - a[0]) * f_ - rx0) / rcell)
            j_ = int((a[1] + (b[1] - a[1]) * f_ - ry0) / rcell)
            if 0 <= i_ < rnx and 0 <= j_ < rny:
                traffic[per, j_, i_] += w

    def track_traffic(t: int, per: int):
        now: Dict[int, tuple] = {}
        live = list(seated) + [g for g in searching if g.search_start <= t] + list(in_flow) + list(joiners)
        for g in live:
            now[g.pb] = (g.pos, pres(g), g.ent)
        for gid, (pos, size, ent) in now.items():
            prev = last_xy.get(gid)
            start = prev[0] if prev else (ents[gid].came_from or entrances[ent])
            walk(start, pos, size, per)
        for gid, (pos, size, _) in last_xy.items():
            if gid not in now:
                e = ents[gid]
                if e.state == "MERGED":
                    continue
                walk(pos, exits[e.ext], size, per)
        last_xy.clear()
        last_xy.update(now)

    stairs = prep.stairs or []
    stair_of_ent, stair_of_ext = {}, {}
    for k, st in enumerate(stairs):
        for e in st["ent"]:
            stair_of_ent[e] = k
        for e in st["ext"]:
            stair_of_ext[e] = k
    up_q = [deque() for _ in stairs]
    down_q = [deque() for _ in stairs]
    stair_debt = [0.0] * len(stairs)
    exit_watch = []
    stair_up_wait = stair_down_wait = 0.0
    stair_up_people = stair_down_people = 0
    stair_wait_t = np.zeros((len(stairs), T, 2))

    def stair_minute(t: int, todays: list) -> list:
        nonlocal stair_up_wait, stair_down_wait, stair_up_people, stair_down_people
        direct = []
        for g in todays:
            k = stair_of_ent.get(g.ent)
            if k is None:
                direct.append(g)
            else:
                up_q[k].append((g, t))
        for k, st in enumerate(stairs):
            up_n = sum(g.size for g, _ in up_q[k])
            dn_n = sum(g.size for g, _ in down_q[k])
            if up_n + dn_n == 0:
                stair_debt[k] = 0.0
                continue
            both = bool(up_n and dn_n)
            climb = st["climb"] * (STAIR_COUNTERFLOW_SLOWDOWN if both else 1.0)
            cap = st["cap"] * (STAIR_COUNTERFLOW_FACTOR if both else 1.0) + stair_debt[k]
            bu = cap * up_n / (up_n + dn_n)
            bd = cap - bu
            while up_q[k] and bu > 0:
                g, t0 = up_q[k].popleft()
                bu -= g.size
                direct.append(g)
                stair_up_wait += (t - t0 + climb) * g.size
                stair_up_people += g.size
            while down_q[k] and bd > 0:
                g, t0 = down_q[k].popleft()
                bd -= g.size
                stair_down_wait += (t - t0 + climb) * g.size
                stair_down_people += g.size
            stair_debt[k] = min(0.0, bu) + min(0.0, bd)
            stair_wait_t[k, t, 0] = sum(g.size for g, _ in up_q[k])
            stair_wait_t[k, t, 1] = sum(g.size for g, _ in down_q[k])
        for g in direct:
            if g.ext in stair_of_ext:
                exit_watch.append(g)
        return direct

    def stair_exits(t: int):
        if not exit_watch:
            return
        keep = []
        for g in exit_watch:
            if g.state in FINAL_STATES:
                down_q[stair_of_ext[g.ext]].append((g, t + 1))
            else:
                keep.append(g)
        exit_watch[:] = keep

    def record_frame(t: int, field_db: np.ndarray, E_src: np.ndarray):
        fr = []
        for k, st in enumerate(stairs):
            tx, ty = st["top"]
            ax, ay = st["away"]
            slot = 0.0
            for g, _ in down_q[k]:
                d = 0.4 + STAIR_SLOT_M * (slot + (g.size - 1) / 2)
                fr += [g.pb, STATE_IDX["ON_STAIRS"], int(round((tx + ax * d) * 10)), int(round((ty + ay * d) * 10)), -1, 0]
                slot += g.size
        pb["stair_wait"].append([[int(stair_wait_t[k, t, 0]), int(stair_wait_t[k, t, 1])] for k in range(len(stairs))])
        for g in seated:
            fr += [g.pb, STATE_IDX[g.state], 0, 0, g.item, present_bits(g)]
        for g in searching:
            if g.search_start <= t:
                fr += [g.pb, STATE_IDX["SEARCHING"], int(round(g.pos[0] * 10)), int(round(g.pos[1] * 10)), -1, 0]
        for c in joiners:
            fr += [c.pb, STATE_IDX["SEARCHING"], int(round(c.pos[0] * 10)), int(round(c.pos[1] * 10)), -1, 0]
        for g in in_flow:
            fr += [g.pb, STATE_IDX[g.state], int(round(g.pos[0] * 10)), int(round(g.pos[1] * 10)), -1,
                   (g.server.idx + 1) if g.server is not None else 0]
        pb["frames"].append(fr)
        pb["item_db"].append([int(round(v)) for v in field_db])
        if t % NOISE_GRID_EVERY_MIN == 0:
            vals = 10.0 * np.log10(amb_E + E_src @ fld.grid_coef)
            pb["noise_grid"]["frames"].append([int(round(v)) for v in vals])

    for t in range(T):
        per = period_of(t)
        todays = stair_minute(t, list(arrivals.get(t, ()))) if stairs else arrivals.get(t, ())

        for g in todays:
            p_arrived[g.pidx] += g.size
            task, _, kind = g.steps[0]
            if kind in TRAY_PURCHASES and rng.random() < g.persona.own_food_prob:
                kind = "none"
                own_food += g.size
            r = begin_purchase(g, t, kind)
            if r == "balk":
                record_balk(g, t, task, queue=True)
            elif r == "nocash":
                g.state = "BALKED"
                g.gone = True
                p_balked[g.pidx] += g.size
                balk_t[g.pidx, t] += g.size
                log(t, g, "BALKED", -1, room_db[t - 1] if t else amb_db, 0.0, None)
            elif r == "nofood":
                g.state = "BALKED"
                g.gone = True
                log(t, g, "BALKED", -1, room_db[t - 1] if t else amb_db, 0.0, None)
            elif r == "skip":
                g.state = "SEARCHING"
                g.search_start = t
                searching.append(g)

        if flow_on:
            for s in servers:
                for g in [g for g in s.side if g.side_until <= t]:
                    s.side.remove(g)
                    enqueue(s, g, "QUEUE_CASHIER")
                cap = 1.0
                done = []
                while s.queue and cap > 1e-9:
                    g = s.queue[0]
                    take = min(cap, g.work)
                    g.work -= take
                    cap -= take
                    if g.work <= 1e-9:
                        s.queue.popleft()
                        done.append(g)
                s_busy[s.idx, t] = 1.0 - cap
                for g in done:
                    s_served[s.idx] += g.size
                    kind = s.spec["kind"]
                    if kind == "tray":
                        nxt_s, g.next_server = g.next_server, None
                        if nxt_s is not None and nxt_s.spec["kind"] == "food":
                            enqueue(nxt_s, g, "QUEUE_FOOD")
                        elif nxt_s is not None and nxt_s.spec["station_kind"] in g.plan:
                            g.plan.remove(nxt_s.spec["station_kind"])
                            enqueue(nxt_s, g, "AT_STATION")
                        else:
                            next_step(g, t)
                    elif kind == "food":
                        next_step(g, t)
                    elif kind == "station" and s.spec["station_kind"] == "topup":
                        nxt, g.after = g.after, None
                        if g.back_to_cashier:
                            g.back_to_cashier = False
                            to_lane(g, t)
                        elif nxt and nxt[0] is not None:
                            enqueue(nxt[0], g, nxt[1])
                        else:
                            next_step(g, t)
                    elif kind == "station":
                        if g.paid:
                            if not visit_next(g, t, g.post):
                                seat_after_purchase(g, t)
                        else:
                            next_step(g, t)
                    elif kind == "cashier":
                        m_ = topup_machine(t) if g.topup_forgot else None
                        if m_ is not None:
                            g.topup_forgot = False
                            g.back_to_cashier = True
                            p_forgot[g.pidx] += g.size
                            enqueue(m_, g, "AT_STATION")
                        else:
                            finish_purchase(g, t)
                    else:
                        in_flow.remove(g)
                        g.server = None
                        g.state = g.final_state
                s_qlen[s.idx, t] = s.people()

        if searching:
            still = []
            order = rng.permutation(len(searching))
            for oi in order:
                g = searching[oi]
                if g.search_start > t:
                    still.append(g)
                    continue
                task = g.steps[g.step][0]
                cap_t = np.maximum(0, prep.cap[:, t] + extra)
                ok = (prep.allowed[task, :, t] & ~blocked
                      & (cap_t - occ >= g.size)
                      & (field_prev - g.persona.noise_limit_db <= MAX_EXPECTED_EXCESS_DB))
                j = -1
                if ok.any():
                    u = utility(g, t, task)
                    u[~ok] = -np.inf
                    j = int(np.argmax(u))
                else:
                    if g.size >= 2:
                        j = try_join(g, t, task, cap_t)
                    if j < 0 and g.size >= BORROW_MIN_GROUP and rng.random() < BORROW_PROB:
                        j = try_borrow(g, t, task, cap_t)
                if j >= 0:
                    u_j = utility(g, t, task)[j] if not ok.any() else u[j]
                    g.item, g.utility = j, float(u_j)
                    g.state = TASK_TO_STATE[TASKS[task]]
                    g.remaining = g.steps[g.step][1]
                    g.last_db = float(field_prev[j])
                    g.seated_ever = True
                    if not g.joined:
                        g.seats = take_seats(j, g.size, int(cap_t[j]))
                        occ[j] += g.size
                    item_groups[j] += 1
                    if g.state == "EATING":
                        eat_starts[t] += pres(g)
                    seated.append(g)
                elif t - g.search_start >= g.persona.balk_patience_min:
                    if not g.seated_ever:
                        record_balk(g, t, task, queue=False)
                        g.has_tray = False
                    else:
                        depart(g, t, "COMPLETED")
                        log(t, g, "COMPLETED", -1, room_db[t - 1] if t else amb_db, 0.0, None)
                else:
                    still.append(g)
            searching = still

        if joiners:
            keep = []
            for c in joiners:
                par = c.parent
                if par is None or par.gone:
                    c.parent = None
                    depart(c, t, "COMPLETED")
                    if c.state == "RETURNING_DISHES" and c not in in_flow:
                        in_flow.append(c)
                    continue
                if t >= c.join_at and par.item >= 0 and par in seated:
                    par.present = pres(par) + c.size
                    par.remaining = max(par.remaining, int(round(0.8 * par.steps[par.step][1])))
                    if par.state == "EATING":
                        eat_starts[t] += c.size
                    regroup_sum += t - par.first_ready
                    regroup_n += 1
                    c.state = "MERGED"
                    continue
                if c.wander_pos is not None and t < c.join_at - 1:
                    c.pos = c.wander_pos
                else:
                    c.pos = par.pos
                keep.append(c)
            joiners = keep

        E_src = np.zeros(ns)
        for g in seated:
            L = emission_db(g.state, pres(g), g.persona.emission_db)
            if zone_on and prep.zone_kind[g.item] == ZONE_CALM:
                L -= CALM_SPEECH_DROP_DB
            if g.state in ("CO_CREATING", "SOCIALIZING") and g.last_db > LOMBARD_THRESHOLD_DB:
                L += min(LOMBARD_CAP_DB, LOMBARD_SLOPE * (g.last_db - LOMBARD_THRESHOLD_DB))
            g.E = 10.0 ** (L / 10.0)
            E_src[g.item] += g.E
        if m:
            E_src[n:n + m] = prep.static_E[:, t]
        if k_dyn:
            for s in servers:
                talkers = sum(1 for g in s.queue if g.size >= 2) + sum(1 for g in s.side if g.size >= 2)
                E_src[n + m + s.idx] = talkers * chatter_E

        fieldE = E_src @ fld.coef if n else np.zeros(0)
        field_db = 10.0 * np.log10(amb_E + fieldE)
        room_db[t] = float(field_db.mean()) if n else amb_db
        src_E_sum[:, per] += E_src
        db_sum[:, per] += field_db
        db_cnt[per] += 1
        seat_min[:, per] += occ
        cap_min[:, per] += prep.cap[:, t]

        nxt = []
        for g in seated:
            j = g.item
            L = 10.0 * math.log10(amb_E + fieldE[j] + max(0.0, E_src[j] - g.E))
            g.last_db = L
            excess = max(0.0, L - g.persona.noise_limit_db)
            gp = pres(g)
            state_people[STATE_IDX[g.state], t] += gp
            persona_people[g.pidx, t] += gp
            exp_db_num[t] += L * gp
            exp_db_den[t] += gp
            item_exp_num[j] += L * gp
            item_exp_den[j] += gp
            p_expdb[g.pidx] += L * gp
            p_pmin[g.pidx] += gp
            if L > 60.0:
                over60[j] += 1
            if excess > 0:
                g.stress += 1
            elif g.persona.stress_recovery_per_min > 0:
                g.stress = max(0.0, g.stress - g.persona.stress_recovery_per_min)
            if g.stress > g.persona.stress_patience_min:
                item_noise_exits[j] += g.size
                p_noise[g.pidx] += g.size
                noise_exit_t[g.pidx, t] += g.size
                log(t, g, "LEFT_EARLY_NOISE", j, L, excess, g.utility)
                depart(g, t, "LEFT_EARLY_NOISE")
                continue
            log(t, g, g.state, j, L, excess, g.utility)
            g.remaining -= 1
            if g.remaining > 0:
                nxt.append(g)
                continue
            g.step += 1
            if g.step >= len(g.steps):
                depart(g, t, "COMPLETED")
                continue
            task, dwell, kind = g.steps[g.step]
            stay = t + 1 < T and bool(prep.allowed[task, j, t + 1])
            if flow_on and kind != "none":
                if stay:
                    g.holding_seat = True
                else:
                    leave_seat(g, t)
                r = begin_purchase(g, t, kind)
                if r == "queued":
                    continue
                if r == "balk":
                    g.holding_seat = False
                    depart(g, t, "COMPLETED")
                    continue
                g.holding_seat = False
            if g.item >= 0 and stay:
                g.state = TASK_TO_STATE[TASKS[task]]
                g.remaining = dwell
                if g.state == "EATING":
                    eat_starts[t + 1] += g.size
                nxt.append(g)
            else:
                if g.item >= 0:
                    leave_seat(g, t)
                g.state = "SEARCHING"
                g.search_start = t + 1
                searching.append(g)
        seated = nxt
        for g in searching:
            if g.search_start <= t:
                state_people[STATE_IDX["SEARCHING"], t] += pres(g)
                persona_people[g.pidx, t] += pres(g)
                log(t, g, "SEARCHING", -1, room_db[t], 0.0, None)
        for c in joiners:
            state_people[STATE_IDX["SEARCHING"], t] += c.size
            persona_people[c.pidx, t] += c.size
        for g in in_flow:
            state_people[STATE_IDX[g.state], t] += g.size
            persona_people[g.pidx, t] += g.size
            log(t, g, g.state, g.item, room_db[t], 0.0, None)
        field_prev = field_db
        update_positions()
        track_traffic(t, per)
        if stairs:
            stair_exits(t)
        if pb is not None:
            record_frame(t, field_db, E_src)

    for g in groups:
        if g.seated_ever:
            p_seated[g.pidx] += g.size

    def wstats(ws):
        if not ws:
            return float("nan"), float("nan")
        v = np.array([w for w, _ in ws], dtype=float)
        c = np.array([p for _, p in ws], dtype=float)
        order = np.argsort(v)
        cum = np.cumsum(c[order]) / c.sum()
        p90 = float(v[order][np.searchsorted(cum, 0.9)])
        return float((v * c).sum() / c.sum()), p90

    caps = np.array([s.spec["cap_people"] for s in servers], dtype=float).reshape(-1, 1)
    overflow_t = np.clip(s_qlen - caps, 0, None).sum(axis=0) if S else np.zeros(T)
    exp_db = np.where(exp_db_den > 0, exp_db_num / np.maximum(exp_db_den, 1), np.nan)
    wm, w90 = wstats(waits_meal)
    wa, _ = wstats(waits_all)
    return {
        "seed": seed,
        "n_groups": len(groups),
        "state_people": state_people,
        "persona_people": persona_people,
        "noise_exit_t": noise_exit_t,
        "balk_t": balk_t,
        "room_db": room_db,
        "exp_db": exp_db,
        "eat_starts": eat_starts,
        "seat_min": seat_min,
        "cap_min": cap_min,
        "db_mean": db_sum / np.maximum(db_cnt, 1),
        "db_cnt": db_cnt,
        "over60": over60,
        "item_exp_db": np.where(item_exp_den > 0, item_exp_num / np.maximum(item_exp_den, 1), np.nan),
        "item_noise_exits": item_noise_exits,
        "item_balk_desired": item_balk_desired,
        "item_groups": item_groups,
        "door_balks": door_balks,
        "src_E_mean": src_E_sum / np.maximum(db_cnt, 1),
        "p_arrived": p_arrived,
        "p_balked": p_balked,
        "p_qbalk": p_qbalk,
        "p_noise": p_noise,
        "p_seated": p_seated,
        "p_expdb": np.where(p_pmin > 0, p_expdb / np.maximum(p_pmin, 1), np.nan),
        "p_wait": np.where(p_wait_den > 0, p_wait_num / np.maximum(p_wait_den, 1), np.nan),
        "flow_enabled": flow_on,
        "s_qlen": s_qlen,
        "s_busy": s_busy,
        "s_served": s_served,
        "s_qbalk": s_qbalk,
        "overflow_t": overflow_t,
        "wait_meal_mean": wm,
        "wait_meal_p90": w90,
        "wait_all_mean": wa,
        "meals_sold": meals_sold,
        "p_pmin": p_pmin,
        "snacks_sold": snacks_sold,
        "breakfasts_sold": breakfasts_sold,
        "chairs_moved": chairs_moved,
        "own_food": own_food,
        "p_nocash": p_nocash,
        "p_forgot": p_forgot,
        "topup_people": float(sum(topups)),
        "borrow_groups": borrow_groups,
        "join_groups": join_groups,
        "stair_up_wait": stair_up_wait,
        "stair_down_wait": stair_down_wait,
        "stair_up_people": stair_up_people,
        "stair_down_people": stair_down_people,
        "stair_wait_t": stair_wait_t.sum(axis=(0, 2)) if stairs else np.zeros(T),
        "join_tables": join_tables,
        "item_chairs_in": item_chairs_in,
        "playback": pb,
        "traffic": traffic,
        "menu_on": bool(ctx),
        "dish_sold": dish_sold,
        "dish_persona": dish_persona,
        "diet_people": diet_people,
        "diet_buy": diet_buy,
        "diet_nomatch": diet_nomatch,
        "diet_left": diet_left,
        "diet_wait": np.where(diet_wait_den > 0, diet_wait_num / np.maximum(diet_wait_den, 1), np.nan),
        "nomatch_reason": nomatch_reason,
        "nomatch_left": nomatch_left,
        "nomatch_snack": nomatch_snack,
        "came_along": came_along,
        "p_nofood": p_nofood,
        "p_spend": np.where(p_buyers > 0, p_spend / np.maximum(p_buyers, 1), np.nan),
        "revenue": revenue,
        "split_groups": split_groups,
        "parties": parties_n,
        "regroup_min": regroup_sum / regroup_n if regroup_n else float("nan"),
        "telemetry": dict(tel) if tel is not None else None,
    }

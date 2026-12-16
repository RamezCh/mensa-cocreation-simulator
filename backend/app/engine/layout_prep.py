"""Everything computed once per layout before a day is simulated (PreparedLayout)."""
from __future__ import annotations

import math
import numpy as np
from dataclasses import dataclass
from typing import Dict, List

from .. import geometry as G
from ..acoustics import AcousticField
from ..schemas import Layout, TASKS
from .constants import (
    MACHINE_KINDS,
    BORROW_RADIUS_M, CALM_BLOCKED_TASKS, KIND_OF, LOUNGE_WORDS, PERIODS, QUEUE_ROW_PEOPLE,
    SEAT_PREFS, SERVER_DEFAULTS, STAIR_CLIMB_MIN_PER_M, STATION_HOURS, STATION_SERVICE_S, SURFACE_LOW_M,
    SURFACE_REACH_M, TABLE_WORDS, TASK_IDX,
    ZONE_CALM, ZONE_LOUD,
)
from .furniture import join_neighbours, seating_style
from .navigation import NavRouter, access_points, access_sources, nav_grid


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
    has_surface: np.ndarray = None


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
                          [it.id for it in items], servers, _flow_enabled(servers),
                          lend_ok, extend_ok, near, seat_pref_scores(layout, pos, servers),
                          NavRouter(nav), nav, join_adj, zone_kind, stair_specs(layout),
                          has_surface=surface_within_reach(items, style))


def surface_within_reach(items, style) -> np.ndarray:
    """How good a surface each seat has: 1 at a table (the item is the table people sit at) or with a table, desk
    or modular chair laid down as a table within reach, 0.5 if the only one is a low coffee table, 0 otherwise."""
    n = len(items)
    out = np.zeros(n)
    seats = [i for i, it in enumerate(items) if any(m.seat_capacity > 0 for m in it.modes)]
    tops = []
    for k, it in enumerate(items):
        if any(m.seat_capacity > 0 for m in it.modes) or it.dimensions_m.height >= 1.4:
            continue
        lab = (it.label or "").lower()
        if getattr(it, "decor", None) == "modular_table" or any(w in lab for w in TABLE_WORDS):
            d = it.dimensions_m
            poly = G.rect_corners(it.x_m, it.y_m, d.width, d.depth, it.rotation_deg)
            tops.append((poly, 1.0 if d.height >= SURFACE_LOW_M else 0.5))
    for i in seats:
        it = items[i]
        if style[i] in ("chairs", "benches", "stools"):
            out[i] = 1.0
            continue
        reach = 0.5 * max(it.dimensions_m.width, it.dimensions_m.depth) + SURFACE_REACH_M
        for poly, q in tops:
            inside = G.point_in_polygon(it.x_m, it.y_m, poly)
            if q > out[i] and (inside or G.point_polygon_distance(it.x_m, it.y_m, poly) <= reach):
                out[i] = q
    return out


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


def _flow_enabled(servers: List[dict]) -> bool:
    """People queue and buy when there is a cashier, or, in a space without food service, machines to buy from."""
    if any(s["kind"] == "cashier" for s in servers):
        return True
    return not any(s["kind"] == "food" for s in servers) and any(
        s["kind"] == "station" and s["station_kind"] in MACHINE_KINDS for s in servers)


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

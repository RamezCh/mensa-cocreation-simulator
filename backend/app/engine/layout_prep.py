"""Everything computed once per layout before a day is simulated (PreparedLayout)."""
from __future__ import annotations

import math
import numpy as np
from dataclasses import dataclass
from typing import Dict, List, Optional

from .. import geometry as G
from ..acoustics import AcousticField
from ..schemas import Layout, TASKS
from .constants import (
    LOOKOUT_VIEW_M, QUEUE_SPACING_M,
    AUDIENCE_MAX_M,
    MACHINE_KINDS,
    BORROW_RADIUS_M, CALM_BLOCKED_TASKS, KIND_OF, LOUNGE_WORDS, PERIODS, QUEUE_ROW_PEOPLE,
    SEAT_PREFS, SERVER_DEFAULTS, STAIR_CLIMB_MIN_PER_M, STATION_HOURS, STATION_SERVICE_S, SURFACE_LOW_M,
    SURFACE_REACH_M, TABLE_WORDS, TASK_IDX, MODULE_CHAIR_TASKS, MODULE_CHAIR_W, MODULE_CLEAR_M,
    MODULE_DOOR_CLEAR_M, MODULE_REACH_M, MODULE_TABLE_D, MODULE_TABLE_W, SLOT_CLEAR_MIN,
    ZONE_CALM, ZONE_LOUD,
)
from .furniture import join_neighbours, seating_style
from .navigation import NavRouter, access_points, access_sources, nav_codes, nav_grid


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
    seat_weight: np.ndarray = None   # share of the room's seats at each item (for the room's sound level)
    modules: "ModuleInfo" = None
    audience: np.ndarray = None      # seats that face the stage
    lookouts: list = None        # places in the aisles where people looking for a seat walk past, in the order of a round
    plan: list = None            # time-of-day furniture plan: [(start_min, label, PreparedLayout, Layout)]
    slot_changed: list = None    # items staff move when this plan's slot starts


@dataclass
class ModuleInfo:
    """Modular chairs that can change form during the day (see MODULE_* in constants)."""
    idx: np.ndarray            # item indices of the modules
    form0: np.ndarray          # per item: -1 not a module, 0 chair, 1 laid down as a table (as the plan has it)
    pose0: list                # per item: (x, y, rotation) as the plan has it
    adj: list                  # per item: modules within MODULE_REACH_M
    places: list               # per item: (x, y, rotation, cost) where it fits laid down, best first
    chair_tasks: np.ndarray    # tasks a module allows as a chair
    surface_static: np.ndarray # surface within reach from furniture that is not a module
    seat_items: np.ndarray     # items people can sit on or at (modules included)
    reach: np.ndarray          # per item: how far a top may be and still count as within reach
    desks: list                # per item: [(module, place)] laying that module down there gives this seat a desk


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
    """Everything worked out once per layout. A layout with a time-of-day furniture plan ("schedule") gets one
    prepared layout per slot (walking grid, sound, seats); the first one carries the others in .plan."""
    sched = list(getattr(layout, "schedule", None) or [])
    if not sched:
        return _prepare_one(layout, gamma, end_minute)
    sched = sorted(sched, key=lambda sl: int(sl.get("start_min", 0)))
    if int(sched[0].get("start_min", 0)) > 0:
        sched = [{"start_min": 0, "label": "", "placements": {}}] + sched
    layouts = [slot_layout(layout, sl, end_minute) for sl in sched]
    preps = [_prepare_one(L, gamma, end_minute) for L in layouts]
    for k in range(1, len(preps)):
        ch = changed_items(layouts[k - 1], layouts[k])
        preps[k].slot_changed = ch
        start = int(sched[k]["start_min"])
        lo = max(0, start - SLOT_CLEAR_MIN)
        if ch and start > lo:
            # staff are about to move these: nobody new sits down on them
            preps[k - 1].cap[ch, lo:start] = 0
            preps[k - 1].allowed[:, ch, lo:start] = False
    preps[0].plan = [(int(sl["start_min"]), sl.get("label", ""), p, L) for sl, p, L in zip(sched, preps, layouts)]
    return preps[0]


def _module_chair_modes(layout: Layout, end_minute: int) -> List[dict]:
    for it in layout.items:
        if getattr(it, "decor", None) == "modular_chair" and it.modes:
            return [m.model_dump() for m in it.modes]
    return [{"name": "all_day", "active_min": [0, end_minute], "seat_capacity": 1, "allowed_tasks": list(MODULE_CHAIR_TASKS)}]


def module_specs(layout: Layout, end_minute: int) -> Dict[str, dict]:
    """How a module looks and what it offers in each form (also sent to the live view)."""
    return {
        "chair": {"label": "Modular high-back chair", "decor": "modular_chair", "seating": None, "chairs_one_side": False,
                  "dimensions_m": {"width": MODULE_CHAIR_W, "depth": MODULE_CHAIR_W, "height": MODULE_TABLE_W},
                  "modes": _module_chair_modes(layout, end_minute)},
        "table": {"label": "Modular chair as table", "decor": "modular_table", "seating": "none", "chairs_one_side": True,
                  "dimensions_m": {"width": MODULE_TABLE_W, "depth": MODULE_TABLE_D, "height": MODULE_CHAIR_W},
                  "modes": []},
    }


def slot_layout(layout: Layout, slot: dict, end_minute: int) -> Layout:
    """The layout as one slot of the furniture plan has it: pieces moved, laid down or stood up, or in storage."""
    d = layout.model_dump()
    d.pop("schedule", None)
    specs = module_specs(layout, end_minute)
    place = slot.get("placements") or {}
    for it in d["items"]:
        pl = place.get(it["id"])
        if not pl:
            continue
        for k in ("x_m", "y_m", "rotation_deg"):
            if k in pl:
                it[k] = pl[k]
        form = pl.get("form")
        if form in specs:
            label = it.get("label") or ""
            it.update({k: (dict(v) if isinstance(v, dict) else [dict(m) for m in v] if isinstance(v, list) else v)
                       for k, v in specs[form].items()})
            if form == "table" and "desk" in label.lower():
                it["label"] = "Modular chair as table (desk)"
        if pl.get("stored"):
            it["stored"] = True
            it["modes"] = []
            it["seating"] = "none"
            it["label"] = f"{it.get('label') or 'Furniture'} (in storage)"
    return Layout(**d)


def changed_items(a: Layout, b: Layout) -> List[int]:
    keys = ("x_m", "y_m", "rotation_deg", "dimensions_m", "modes", "stored", "decor")
    out = []
    for i, (p, q) in enumerate(zip(a.items, b.items)):
        dp, dq = p.model_dump(), q.model_dump()
        if any(dp.get(k) != dq.get(k) for k in keys):
            out.append(i)
    return out


def _is_module(it) -> bool:
    if getattr(it, "stored", False):
        return False
    decor = getattr(it, "decor", None)
    if decor == "modular_chair":
        return True
    return decor == "modular_table" and max([m.seat_capacity for m in it.modes] or [0]) == 0


def module_info(layout: Layout, style, end_minute: int) -> Optional[ModuleInfo]:
    items = layout.items
    n = len(items)
    idx = np.array([i for i, it in enumerate(items) if _is_module(it)], dtype=int)
    if not len(idx):
        return None
    form0 = np.full(n, -1, dtype=int)
    for i in idx:
        form0[i] = 1 if getattr(items[i], "decor", None) == "modular_table" else 0
    pose0 = [(float(it.x_m), float(it.y_m), float(it.rotation_deg)) for it in items]
    pos = np.array([[it.x_m, it.y_m] for it in items], dtype=float)
    adj = [[] for _ in range(n)]
    for i in idx:
        d = np.hypot(pos[idx, 0] - pos[i, 0], pos[idx, 1] - pos[i, 1])
        adj[i] = [int(k) for k, dk in zip(idx, d) if k != i and dk <= MODULE_REACH_M]
    tasks = set()
    for it in items:
        if getattr(it, "decor", None) == "modular_chair":
            for m in it.modes:
                tasks.update(m.allowed_tasks)
    tasks = tasks or set(MODULE_CHAIR_TASKS)
    chair_tasks = np.array([t in tasks for t in TASKS], dtype=bool)
    obstacles = _static_obstacles(layout, set(int(i) for i in idx))
    places = [[] for _ in range(n)]
    for i in idx:
        places[i] = _table_places(pose0[i], form0[i], obstacles)
    whole = _room_check(layout)
    for i in idx:                       # never across the only way into a part of the room
        places[i] = [pl for pl in places[i] if pl[:3] == pose0[i] or whole(pl)]
    skip = np.zeros(n, dtype=bool)
    skip[idx] = True
    seat_items = np.array([i for i, it in enumerate(items) if form0[i] >= 0
                           or any(m.seat_capacity > 0 for m in it.modes)], dtype=int)
    reach = np.array([0.5 * (MODULE_CHAIR_W if form0[i] >= 0 else max(it.dimensions_m.width, it.dimensions_m.depth))
                      + SURFACE_REACH_M for i, it in enumerate(items)])
    desks = [[] for _ in range(n)]
    for k in idx:
        for q in adj[k]:
            for pl in places[q]:
                if in_front_of(pose0[k][0], pose0[k][1], pl[0], pl[1], pl[2]):
                    desks[k].append((int(q), pl))
    return ModuleInfo(idx, form0, pose0, adj, places, chair_tasks,
                      surface_within_reach(items, style, skip_tops=skip), seat_items, reach, desks)


def in_front_of(px: float, py: float, x: float, y: float, rot: float) -> bool:
    """True if a seat at (px, py) is at the open side of a module lying at (x, y, rot): facing its long open
    edge (local -y), 5 to 85 cm from it, within its length. Only there can one sit at it with one's legs under it."""
    t = math.radians(rot)
    c, s_ = math.cos(t), math.sin(t)
    dx, dy = px - x, py - y
    u, v = dx * c + dy * s_, -dx * s_ + dy * c
    gap = -v - MODULE_TABLE_D / 2
    return 0.05 <= gap <= 0.85 and abs(u) <= MODULE_TABLE_W / 2


def _static_obstacles(layout: Layout, modules: set) -> dict:
    """The floor a laid-down module may use: the walking grid of the layout without the modules (walls, curtains,
    features and the other furniture with its chairs are blocked there), plus the doors to keep free."""
    d = layout.model_dump()
    d["items"] = [it for i, it in enumerate(d["items"]) if i not in modules]
    d.pop("schedule", None)
    nav = nav_grid(Layout(**d))
    code = nav_codes(nav)
    free = code == 1
    doors = [(f.x, f.y, 0.5 * (f.width_m or 1.0)) for f in layout.room.features if f.type == "entry_door"]
    return {"free": free, "x0": nav["x0"], "y0": nav["y0"], "cell": nav["cell"], "doors": doors}


def _room_check(layout: Layout, max_lost_m2: float = 1.0):
    """A test for places where a module can lie: everybody can still walk to every part of the room (corners of up
    to max_lost_m2 aside)."""
    from scipy import ndimage
    nav = nav_grid(layout)
    code, c = nav_codes(nav), nav["cell"]
    lab, n = ndimage.label((code == 1) | (code == 2))
    if not n:
        return lambda pl: True
    room = lab == int(np.bincount(lab.ravel())[1:].argmax()) + 1
    X, Y = np.meshgrid(nav["x0"] + (np.arange(nav["nx"]) + 0.5) * c, nav["y0"] + (np.arange(nav["ny"]) + 0.5) * c)

    def whole(pl) -> bool:
        on = G.points_in_polygon(X.ravel(), Y.ravel(), table_polygon(*pl[:3])).reshape(room.shape)
        parts = np.bincount(ndimage.label(room & ~on)[0].ravel())[1:]
        return not len(parts) or (parts.sum() - parts.max()) * c * c <= max_lost_m2
    return whole


def table_polygon(x: float, y: float, rot: float) -> np.ndarray:
    return G.rect_corners(x, y, MODULE_TABLE_W, MODULE_TABLE_D, rot)


def _cells_free(poly: np.ndarray, ob: dict) -> bool:
    """All grid cells whose centre lies in poly are free floor (and poly lies on the grid)."""
    c, x0, y0, free = ob["cell"], ob["x0"], ob["y0"], ob["free"]
    ny, nx = free.shape
    i0, i1 = int(math.floor((poly[:, 0].min() - x0) / c)), int(math.ceil((poly[:, 0].max() - x0) / c))
    j0, j1 = int(math.floor((poly[:, 1].min() - y0) / c)), int(math.ceil((poly[:, 1].max() - y0) / c))
    if i0 < 0 or j0 < 0 or i1 > nx or j1 > ny:
        return False
    ii, jj = np.meshgrid(np.arange(i0, i1), np.arange(j0, j1))
    px, py = x0 + (ii.ravel() + 0.5) * c, y0 + (jj.ravel() + 0.5) * c
    hit = G.points_in_polygon(px, py, poly)
    return bool(free[jj.ravel()[hit], ii.ravel()[hit]].all())


def _fits(x: float, y: float, rot: float, ob: dict) -> bool:
    """The top (plus a hand's width) stands on free floor, the open side keeps room for legs and a chair, the
    other sides keep a passage, and doors stay clear. Against a wall the closed side may touch it."""
    t = math.radians(rot)
    c, s_ = math.cos(t), math.sin(t)
    if not _cells_free(G.rect_corners(x, y, MODULE_TABLE_W + 0.1, MODULE_TABLE_D + 0.1, rot), ob):
        return False
    # in front of the open side (local -y): 0.6 m for the people sitting there
    fx, fy = x + 0.6 * s_, y - 0.6 * c
    if not _cells_free(G.rect_corners(fx, fy, MODULE_TABLE_W, 0.6, rot), ob):
        return False
    # at least one short end walkable, so the table does not close an aisle between two things
    ends = [(x + sg * (MODULE_TABLE_W / 2 + MODULE_CLEAR_M / 2) * c, y + sg * (MODULE_TABLE_W / 2 + MODULE_CLEAR_M / 2) * s_)
            for sg in (-1, 1)]
    if not any(_cells_free(G.rect_corners(ex, ey, MODULE_CLEAR_M, MODULE_TABLE_D, rot), ob) for ex, ey in ends):
        return False
    poly = table_polygon(x, y, rot)
    for dx, dy, hw in ob["doors"]:
        if G.point_polygon_distance(dx, dy, poly) < hw + MODULE_DOOR_CLEAR_M:
            return False
    return True


def _table_places(pose, form0: int, ob: dict) -> list:
    """Where this module can lie as a table: around its own place, turned to a few angles, shifted up to a metre."""
    x0, y0, r0 = pose
    out = []
    if form0 == 1:
        out.append((x0, y0, r0, 0.0))        # where the plan has it lying
    rots = []
    for r in [r0 + 90 * q for q in range(4)] + [0.0, 90.0, 180.0, 270.0]:
        r = r % 360.0
        if all(abs(r - q) > 1e-6 for q in rots):
            rots.append(r)
    for r in rots:
        t = math.radians(r)
        c, s_ = math.cos(t), math.sin(t)
        for du in (0.0, 0.5, -0.5, 1.0, -1.0):
            for dv in (0.0, 0.4, -0.4, 0.8, -0.8):
                x, y = x0 + du * c - dv * s_, y0 + du * s_ + dv * c
                cost = math.hypot(du, dv) + (0.0 if abs(r - r0 % 360.0) < 1e-6 else 0.05)
                if _fits(x, y, r, ob):
                    out.append((round(x, 3), round(y, 3), r, cost))
    out.sort(key=lambda p: p[3])
    return out[:30]


def _prepare_one(layout: Layout, gamma: float, end_minute: int) -> PreparedLayout:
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
                          has_surface=surface_within_reach(items, style), seat_weight=_seat_weight(cap),
                          modules=module_info(layout, style, end_minute), lookouts=_lookouts(layout, nav, pos, cap, servers),
                          audience=audience_seats(layout))


def audience_seats(layout: Layout) -> np.ndarray:
    """Single chairs that face the stage: near it, with no wall or curtain in between. Lounge and informal chairs, sofas,
    modular chairs and tables are places of their own."""
    out = np.zeros(len(layout.items), dtype=bool)
    stage = next((it for it in layout.items if getattr(it, "decor", None) == "stage" and not getattr(it, "stored", False)), None)
    if stage is None:
        return out
    segs = [G.line_segments(f) for f in layout.room.features]
    for i, it in enumerate(layout.items):
        if getattr(it, "decor", None) or getattr(it, "stored", False) or it.properties.is_call_pod or it.dimensions_m.height >= 1.4:
            continue
        lab = (it.label or "").lower()
        if max((m.seat_capacity for m in it.modes), default=0) != 1 or max(it.dimensions_m.width, it.dimensions_m.depth) > 0.6:
            continue
        if any(w in lab for w in ("informal", "lounge", "games", "table", "sofa", "armchair")):
            continue
        a, b = np.array([[it.x_m, it.y_m]]), np.array([[stage.x_m, stage.y_m]])
        if np.hypot(*(a - b)[0]) > AUDIENCE_MAX_M:
            continue
        if any(G.segments_cross_segment(a, b, p, q).any() for s in segs if s is not None for p, q in zip(*s)):
            continue
        out[i] = True
    return out


def _lookouts(layout: Layout, nav: dict, pos: np.ndarray, cap: np.ndarray, servers: List[dict] = (), apart_m: float = 2.0) -> list:
    """Places on free floor from where people look for a seat: near seats, `apart_m` from each other, reachable from an
    entrance, ordered as a round through the room (nearest next)."""
    from scipy import ndimage
    seats = pos[cap.max(axis=1) > 0] if len(pos) else pos
    if not len(seats):
        return []
    code, c = nav_codes(nav), nav["cell"]

    def xy_of(js, is_):
        return np.stack([nav["x0"] + (is_ + 0.5) * c, nav["y0"] + (js + 0.5) * c], axis=1)
    open_ = (code == 1) | (code == 2)
    X, Y = np.meshgrid(nav["x0"] + (np.arange(nav["nx"]) + 0.5) * c, nav["y0"] + (np.arange(nav["ny"]) + 0.5) * c)
    for f in layout.room.features:       # visitors don't go through staff doors
        if f.type == "entry_door" and getattr(f, "staff_only", None) and f.x is not None:
            open_ &= np.hypot(X - f.x, Y - f.y) > (f.width_m or 0.9) / 2 + 0.1
    lab, n = ndimage.label(open_)
    if not n:
        return []
    main = lab == int(np.bincount(lab.ravel())[1:].argmax()) + 1
    # seats in view: near enough and with no wall in between, so nobody looks for a seat from the stairs outside
    outline = np.array(layout.room.vertices_m, dtype=float)
    walls = list(zip(outline, np.roll(outline, -1, axis=0)))
    for f in layout.room.features:
        if f.type == "wall" and G.line_segments(f) is not None:
            walls += list(zip(*G.line_segments(f)))
    # where a few friends can stand together without being in anybody's way: an open spot, not a gap between chairs or a
    # corner; in a room so full that there is none, a clear step around has to do
    main &= G.points_in_polygon(X, Y, G.indoor_polygon(layout.room))
    for sv in servers:                   # nor in front of a machine or counter, where others stand in line
        for k in range(3):
            x, y = sv["front"][0] + sv["qdir"][0] * k * QUEUE_SPACING_M, sv["front"][1] + sv["qdir"][1] * k * QUEUE_SPACING_M
            main &= np.hypot(X - x, Y - y) > 0.9
    room = ndimage.distance_transform_edt(np.pad(code == 1, 1))[1:-1, 1:-1] * c
    for need in (0.6, 0.3):
        js, is_ = np.nonzero(main & (room >= need))
        if not len(js):
            continue
        xy = xy_of(js, is_)
        d = np.sqrt(((xy[:, None, :] - seats[None, :, :]) ** 2).sum(-1))
        a, b = np.nonzero(d < LOOKOUT_VIEW_M)
        for p, q in walls:
            hit = G.segments_cross_segment(xy[a], seats[b], p, q)
            a, b = a[~hit], b[~hit]
        seen = np.zeros(d.shape, dtype=bool)
        seen[a, b] = True
        if seen.any(0).mean() > 0.8:
            break
    if not len(js):
        return []
    # how many seats are in view from there (within LOOKOUT_VIEW_M); not right at a door
    doors = np.array([[f.x, f.y] for f in layout.room.features if f.type == "entry_door" and f.x is not None], dtype=float).reshape(-1, 2)
    score = seen.sum(1).astype(float)
    if len(doors):
        score[np.sqrt(((xy[:, None, :] - doors[None, :, :]) ** 2).sum(-1)).min(1) < 1.2] = 0
    out = []
    while score.max() > 0:
        k = int(score.argmax())
        out.append((float(xy[k, 0]), float(xy[k, 1])))
        score[np.hypot(xy[:, 0] - xy[k, 0], xy[:, 1] - xy[k, 1]) < apart_m] = 0
    start = access_points(layout)[0][0] if access_points(layout)[0] else out[0]
    tour, here = [], start
    while out:
        here = min(out, key=lambda p: (p[0] - here[0]) ** 2 + (p[1] - here[1]) ** 2)
        out.remove(here)
        tour.append(here)
    return tour


def _seat_weight(cap: np.ndarray) -> Optional[np.ndarray]:
    w = cap.max(axis=1).astype(float) if cap.size else np.zeros(0)
    return w / w.sum() if w.sum() > 0 else None


def surface_within_reach(items, style, skip_tops=None) -> np.ndarray:
    """How good a surface each seat has: 1 at a table (the item is the table people sit at) or with a table, desk
    or modular chair laid down as a table within reach, 0.5 if the only one is a low coffee table, 0 otherwise."""
    n = len(items)
    out = np.zeros(n)
    seats = [i for i, it in enumerate(items) if any(m.seat_capacity > 0 for m in it.modes)]
    tops = []
    for k, it in enumerate(items):
        if any(m.seat_capacity > 0 for m in it.modes) or it.dimensions_m.height >= 1.4 or getattr(it, "stored", False):
            continue
        if skip_tops is not None and skip_tops[k]:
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

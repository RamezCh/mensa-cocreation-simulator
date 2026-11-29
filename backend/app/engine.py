"""Agent-based Monte Carlo engine (one seed per call).

Each simulated minute:
  1. arrivals join the SEARCHING pool
  2. searching groups score candidate furniture and sit down, or balk after
     balk_patience_min minutes
  3. seated groups emit sound (state table + Lombard boost from last minute)
  4. the acoustic field is evaluated at every item (one mat-vec)
  5. every seated group hears the field + other groups at its table,
     accumulates acoustic stress, may leave early, or advances its activity

If the layout contains cashier lanes, meals/snacks are bought first:
  food line queue -> (optional side station) -> cashier queue -> seat search,
and trays go to the dish-return conveyor on the way out. Queues are FIFO servers
processing 1 minute of service work per tick; queue chatter is a noise source.
"""
from __future__ import annotations

import math
from collections import defaultdict, deque
from dataclasses import dataclass, field
from typing import Dict, List, Optional

import numpy as np

from . import geometry as G
from .acoustics import QUEUE_CHATTER_DB, AcousticField, emission_db
from .schemas import ACTIVE_STATES, ALL_STATES, TASK_TO_STATE, TASKS, Layout, Persona

# --------------------------------------------------------------------------
# Behaviour constants
# --------------------------------------------------------------------------
UTILITY_WEIGHTS = {
    "fit": 1.0,       # snug group fit (fewer empty seats)
    "power": 1.5,     # +/- if power needed
    "write": 1.5,     # +/- if writable surface needed
    "pod": 3.0,       # call pod bonus for call seekers
    "window": 0.4,    # natural-light bonus
    "noise": 0.15,    # per dB of expected excess over noise_limit_db
    "share": 0.6,     # penalty for sharing a table with strangers
    "jitter": 0.05,   # random tie-breaker
    "light": 0.4,     # per 100 lux below the persona's min_lux
    "glare": 1.2,     # direct-sun glare on the seat (glare-sensitive personas)
}
MAX_EXPECTED_EXCESS_DB = 8.0  # seats louder than limit+8 dB are not even considered
LOMBARD_THRESHOLD_DB = 65.0
LOMBARD_SLOPE = 0.5
LOMBARD_CAP_DB = 10.0
WINDOW_ADJ_M = 3.0
WINDOW_BLOCK_M = 2.0
MIN_DWELL = 5

PERIODS = [("morning", 0, 180), ("lunch", 180, 390), ("extended", 390, 600)]
STATE_IDX = {s: i for i, s in enumerate(ALL_STATES)}
TASK_IDX = {t: i for i, t in enumerate(TASKS)}


def period_of(minute: int) -> int:
    for k, (_, lo, hi) in enumerate(PERIODS):
        if lo <= minute < hi:
            return k
    return len(PERIODS) - 1


# --------------------------------------------------------------------------
# Static per-layout preparation (shared by all seeds)
# --------------------------------------------------------------------------
@dataclass
class PreparedLayout:
    layout: Layout
    T: int
    n: int
    cap: np.ndarray  # (n, T)
    allowed: np.ndarray  # (n_tasks, n, T)
    has_power: np.ndarray
    has_write: np.ndarray
    is_pod: np.ndarray
    window_ok: np.ndarray
    field: AcousticField
    static_E: np.ndarray  # (m, T)
    item_ids: List[str]
    servers: List[dict]
    flow_enabled: bool
    lux: np.ndarray = None  # (n, T) illuminance at each item
    glare: np.ndarray = None  # (n, T) bool: direct sun through a nearby window
    weather: str = "partly_cloudy"
    month: int = 11


def prepare(layout: Layout, gamma: float, end_minute: int, weather: str = "partly_cloudy", month: int = 11) -> PreparedLayout:
    items = layout.items
    n, T = len(items), end_minute
    cap = np.zeros((n, T), dtype=int)
    allowed = np.zeros((len(TASKS), n, T), dtype=bool)
    for i, it in enumerate(items):
        for mode in it.modes:  # later modes win on overlap
            lo, hi = max(0, int(mode.active_min[0])), min(T, int(mode.active_min[1]))
            if hi <= lo:
                continue
            cap[i, lo:hi] = mode.seat_capacity
            allowed[:, i, lo:hi] = False
            for task in mode.allowed_tasks:
                if task in TASK_IDX:
                    allowed[TASK_IDX[task], i, lo:hi] = True
    has_power = np.array([it.properties.has_power for it in items], dtype=bool)
    has_write = np.array([it.properties.has_writable_surface for it in items], dtype=bool)
    is_pod = np.array([it.properties.is_call_pod for it in items], dtype=bool)

    # window adjacency (penalised if a tall object sits between table and window)
    windows = [f for f in layout.room.features if f.type == "window_wall"]
    polys = [G.item_polygon(it) for it in items]
    tall = [k for k, it in enumerate(items) if it.dimensions_m.height > 1.4]
    window_ok = np.zeros(n, dtype=bool)
    for i, it in enumerate(items):
        best, bp = math.inf, None
        for w in windows:
            p = G.closest_point_on_segment(it.x_m, it.y_m, w.x1, w.y1, w.x2, w.y2)
            dd = math.hypot(p[0] - it.x_m, p[1] - it.y_m)
            if dd < best:
                best, bp = dd, p
        if bp is None or best > WINDOW_ADJ_M:
            continue
        blocked = False
        A = np.array([[it.x_m, it.y_m]])
        B = np.array([bp])
        for k in tall:
            if k == i:
                continue
            if G.segments_hit_polygon(A, B, polys[k])[0] and G.polygon_polygon_distance(polys[i], polys[k]) <= WINDOW_BLOCK_M:
                blocked = True
                break
        window_ok[i] = not blocked

    servers = _server_specs(layout)
    fld = AcousticField(layout, gamma, dynamic_points=[s["pos"] for s in servers])
    static_E = np.stack([fld.static_energy(t) for t in range(T)], axis=1) if fld.m else np.zeros((0, T))
    lux, glare = lighting(layout, T, weather, month)
    return PreparedLayout(layout, T, n, cap, allowed, has_power, has_write, is_pod, window_ok, fld, static_E,
                          [it.id for it in items], servers, any(s["kind"] == "cashier" for s in servers),
                          lux, glare, weather, month)


# --------------------------------------------------------------------------
# Lighting: artificial base + luminaires + daylight (sun position, month, weather) + glare
# --------------------------------------------------------------------------
BERLIN_LAT, BERLIN_LON = 52.52, 13.40
SKY_LUX = {"sunny": 25000.0, "partly_cloudy": 18000.0, "overcast": 10000.0, "rainy": 5000.0}  # diffuse, at sun elev 90
SUN_GLARE = {"sunny": 1.0, "partly_cloudy": 0.5, "overcast": 0.0, "rainy": 0.0}
DAYLIGHT_FACTOR_AT_WINDOW = 0.08  # 8 % of outdoor diffuse light right at the glazing
DAYLIGHT_DEPTH_M = 2.5  # e-folding depth of daylight into the room
GLARE_DEPTH_M = 3.5  # seats closer than this to a sunlit window get glare
GLARE_HALF_ANGLE = 75.0  # sun must be within this angle of the window's outward normal


def sun_position(month: int, clock_min_since_8: float):
    """Approximate solar elevation/azimuth (deg) for Berlin, mid-month, local clock time."""
    doy = [15, 46, 74, 105, 135, 166, 196, 227, 258, 288, 319, 349][month - 1]
    dst = 1.0 if 4 <= month <= 10 else 0.0
    solar_h = 8.0 + clock_min_since_8 / 60.0 - 1.0 - dst + (BERLIN_LON - 15.0) / 15.0
    decl = math.radians(23.44) * math.sin(math.radians(360.0 / 365.0 * (284 + doy)))
    lat = math.radians(BERLIN_LAT)
    H = math.radians(15.0 * (solar_h - 12.0))
    sin_el = math.sin(lat) * math.sin(decl) + math.cos(lat) * math.cos(decl) * math.cos(H)
    el = math.asin(max(-1.0, min(1.0, sin_el)))
    az = math.degrees(math.atan2(math.sin(H), math.cos(H) * math.sin(lat) - math.tan(decl) * math.cos(lat))) + 180.0
    return math.degrees(el), az % 360.0


def lighting(layout: Layout, T: int, weather: str = "partly_cloudy", month: int = 11):
    items = layout.items
    n = len(items)
    room = layout.room
    poly = np.array(room.vertices_m, dtype=float)
    pos = np.array([[it.x_m, it.y_m] for it in items], dtype=float).reshape(-1, 2)
    lux = np.full((n, T), float(room.base_lux))
    glare = np.zeros((n, T), dtype=bool)
    # luminaires (inverse-square, capped at 1 m)
    for f in room.features:
        if f.type == "light" and n:
            d = np.maximum(1.0, np.hypot(pos[:, 0] - f.x, pos[:, 1] - f.y))
            lux += ((f.lux_at_1m or 400.0) / d ** 2)[:, None]
    windows = [f for f in room.features if f.type == "window_wall"]
    if not windows or n == 0:
        return lux, glare
    sun = [sun_position(month, t) for t in range(T)]
    sky = SKY_LUX.get(weather, 15000.0)
    cx, cy = poly.mean(axis=0)
    for w in windows:
        a, b = np.array([w.x1, w.y1], float), np.array([w.x2, w.y2], float)
        d = G.point_segment_distance(pos[:, 0], pos[:, 1], *a, *b)
        e = b - a
        nrm = np.array([e[1], -e[0]]) / (np.hypot(*e) or 1.0)
        mid = (a + b) / 2
        if np.dot(nrm, np.array([cx, cy]) - mid) > 0:
            nrm = -nrm  # make it point outwards
        bearing = (math.degrees(math.atan2(nrm[0], -nrm[1])) + room.north_deg) % 360.0
        tau = (w.transmittance if w.transmittance is not None else 0.7) / 0.7
        df = DAYLIGHT_FACTOR_AT_WINDOW * tau * np.exp(-d / DAYLIGHT_DEPTH_M)
        for t, (el, az) in enumerate(sun):
            if el <= 0:
                continue
            lux[:, t] += df * sky * math.sin(math.radians(el))
            if SUN_GLARE.get(weather, 0) > 0 and el > 3:
                diff = abs((az - bearing + 180.0) % 360.0 - 180.0)
                if diff < GLARE_HALF_ANGLE:
                    glare[:, t] |= d < GLARE_DEPTH_M * (0.6 if SUN_GLARE[weather] < 1 else 1.0)
    return lux, glare


# --------------------------------------------------------------------------
# Service flow (food lines -> cashier lanes -> seat -> dish return)
# --------------------------------------------------------------------------
SERVER_DEFAULTS = {
    # kind: (service seconds / person, queue capacity in people, active window)
    "food": (21.0, 6, (180, 390)),
    "cashier": (20.0, 8, (0, 600)),
    "return": (6.0, 6, (0, 600)),
    "station": (12.0, 4, (180, 390)),
}
ALL_DAY_STATIONS = {"coffee", "water", "cake"}
SNACK_STATIONS = {"coffee", "cake", "dessert", "yoghurt", "fruit", "water"}
SIDE_STATION_MIN_PER_PERSON = 0.5
KIND_OF = {"food_line": "food", "cashier_lane": "cashier", "dish_return": "return", "station": "station"}


def _server_specs(layout: Layout) -> List[dict]:
    room = np.array(layout.room.vertices_m, dtype=float)
    out = []
    for f in layout.room.features:
        kind = KIND_OF.get(f.type)
        if not kind:
            continue
        svc_s, qcap, act = SERVER_DEFAULTS[kind]
        if kind == "cashier":
            pos = (f.x, f.y)  # queue chatter located mid-lane
        else:  # people queue in front of a wall counter
            idx, _ = G.nearest_edge(room, f.x, f.y)
            nrm = G.inward_normal(room, idx)
            off = (f.depth_m or 1.0) / 2 + 0.9
            pos = (f.x + nrm[0] * off, f.y + nrm[1] * off)
        if kind == "station" and (f.station_kind or "dessert") in ALL_DAY_STATIONS:
            act = (0, 600)
        if kind in ("food", "station") and f.active_min:
            act = tuple(f.active_min)
        if kind == "cashier" and f.active_min:
            act = tuple(f.active_min)
        out.append({
            "fid": f.id, "kind": kind, "pos": pos, "offering": (f.offering or "main") if kind == "food" else None,
            "service_min": (f.service_s_per_person or svc_s) / 60.0,
            "cap_people": int(f.queue_capacity if f.queue_capacity is not None else qcap),
            "active": (int(act[0]), int(act[1])),
            "side": bool(f.side_station) if kind == "cashier" else False,
            "label": f.label or f.id,
            "station_kind": (f.station_kind or "dessert") if kind == "station" else None,
        })
    return out


@dataclass(eq=False)
class Server:
    spec: dict
    idx: int
    queue: deque = field(default_factory=deque)
    side: list = field(default_factory=list)  # groups at the lane's side station (cashier lanes)

    def is_open(self, t: int) -> bool:
        lo, hi = self.spec["active"]
        return lo <= t < hi

    def work(self) -> float:
        return sum(g.work for g in self.queue)

    def people(self) -> int:
        return sum(g.size for g in self.queue) + sum(g.size for g in self.side)


# --------------------------------------------------------------------------
# Groups
# --------------------------------------------------------------------------
@dataclass(eq=False)
class Group:
    gid: str
    pidx: int
    persona: Persona
    size: int
    arrival: int
    steps: List[tuple]  # (task_idx, dwell, purchase_kind)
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
    # service flow
    server: Optional[Server] = None
    work: float = 0.0
    queue_start: Optional[int] = None
    side_until: int = 0
    holding_seat: bool = False
    has_tray: bool = False
    purchase: str = "none"
    plan: list = field(default_factory=list)  # station kinds to visit before the cashier
    post: list = field(default_factory=list)  # station kinds after paying (water refill)
    paid: bool = False
    final_state: str = "COMPLETED"
    last_item: int = -1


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


# --------------------------------------------------------------------------
# One Monte Carlo replication
# --------------------------------------------------------------------------
WEATHER_DEMAND = {  # people stay in on rainy days, some eat outside when it is sunny
    "rainy": {"P_COFFEE_SOCIAL": 1.2, "P_EARLY_STUDIER": 1.1, "P_PROJECT_TEAM": 1.1, "P_MASTER_LUNCH_1130": 1.05,
              "P_PHD_LUNCH_1230": 1.05},
    "sunny": {"P_COFFEE_SOCIAL": 0.85, "P_MASTER_LUNCH_1130": 0.95, "P_PHD_LUNCH_1230": 0.95},
}


def run_seed(prep: PreparedLayout, personas: List[Persona], seed: int, record_telemetry: bool = False,
             demand_scale: float = 1.0, weather_demand: bool = False) -> Dict:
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

    pd = dict(prep.layout.persona_demand)
    if weather_demand:
        for pid, mult in WEATHER_DEMAND.get(prep.weather, {}).items():
            pd[pid] = pd.get(pid, 1.0) * mult
    groups = generate_groups(personas, rng, T, demand_scale, pd)
    arrivals = defaultdict(list)
    for g in groups:
        arrivals[g.arrival].append(g)

    servers = [Server(s, i) for i, s in enumerate(prep.servers)]
    foods = [s for s in servers if s.spec["kind"] == "food"]
    lanes = [s for s in servers if s.spec["kind"] == "cashier"]
    returns = [s for s in servers if s.spec["kind"] == "return"]
    stations_by_kind: Dict[str, List[Server]] = defaultdict(list)
    for sv in servers:
        if sv.spec["kind"] == "station":
            stations_by_kind[sv.spec["station_kind"]].append(sv)
    flow_on = prep.flow_enabled
    S = len(servers)

    occ = np.zeros(n, dtype=int)
    field_prev = np.full(n, amb_db)
    searching: List[Group] = []
    seated: List[Group] = []
    in_flow: List[Group] = []

    # accumulators ---------------------------------------------------------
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
    p_dark = np.zeros(nP)  # person-minutes seated below min_lux
    p_glare = np.zeros(nP)  # person-minutes in glare (glare-sensitive personas)
    s_qlen = np.zeros((S, T))
    s_busy = np.zeros((S, T))
    s_served = np.zeros(S)
    s_qbalk = np.zeros(S)
    waits_meal: List[tuple] = []  # (minutes, people)
    waits_all: List[tuple] = []
    meals_sold = 0
    snacks_sold = 0
    tel = defaultdict(list) if record_telemetry else None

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

    def utility(g: Group, t: int) -> np.ndarray:
        p = g.persona
        cap_t = prep.cap[:, t]
        fit = 1.0 - np.clip(cap_t - occ - g.size, 0, None) / np.maximum(cap_t, 1)
        u = W["fit"] * fit
        if p.needs_power:
            u += W["power"] * np.where(prep.has_power, 1.0, -1.0)
        if p.needs_writable_surface:
            u += W["write"] * np.where(prep.has_write, 1.0, -1.0)
        if p.needs_call_pod:
            u += W["pod"] * prep.is_pod
        u += W["window"] * prep.window_ok
        if prep.lux is not None:
            u -= W["light"] * np.maximum(0.0, p.min_lux - prep.lux[:, t]) / 100.0
            if p.glare_sensitive:
                u -= W["glare"] * prep.glare[:, t]
        u -= W["noise"] * np.maximum(0.0, field_prev - p.noise_limit_db)
        u -= W["share"] * (occ > 0)
        u += W["jitter"] * rng.random(n)
        return u

    # ---------------------------------------------------------------- flow helpers
    def enqueue(s: Server, g: Group, state: str):
        mu = s.spec["service_min"]
        g.work = float(sum(max(0.05 * mu, rng.normal(mu, 0.25 * mu)) for _ in range(g.size)))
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

    def build_plan(g: Group, kind: str):
        g.plan, g.post, g.paid = [], [], False
        for k, ss in stations_by_kind.items():
            if kind == "snack" and k not in SNACK_STATIONS:
                continue
            if rng.random() < g.persona.station_probs.get(k, 0.0):
                (g.post if k == "water" else g.plan).append(k)

    def visit_next(g: Group, t: int, kinds: list) -> bool:
        while kinds:
            k = kinds.pop(0)
            open_s = [sv for sv in stations_by_kind.get(k, []) if sv.is_open(t)]
            if open_s:
                enqueue(min(open_s, key=lambda q: (q.work(), rng.random())), g, "AT_STATION")
                return True
        return False

    def next_step(g: Group, t: int):  # after the food line / a station, before paying
        if not visit_next(g, t, g.plan):
            to_lane(g, t)

    def begin_purchase(g: Group, t: int, kind: str) -> str:
        """Returns 'queued', 'skip' (nothing to buy / no cashier) or 'balk' (queue too long)."""
        if not flow_on or kind == "none":
            return "skip"
        open_l = [s for s in lanes if s.is_open(t)]
        if not open_l:
            return "skip"
        lane_wait = min(s.work() for s in open_l)
        patience = g.persona.queue_patience_min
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
                g.purchase, g.queue_start = "meal", t
                build_plan(g, "meal")
                enqueue(s, g, "QUEUE_FOOD")
                return "queued"
            kind = "snack"  # food lines closed -> buy a snack / coffee at the cashier only
        if lane_wait > patience:
            best = min(open_l, key=lambda q: q.work())
            s_qbalk[best.idx] += g.size
            return "balk"
        g.purchase, g.queue_start = kind, t
        build_plan(g, kind)
        next_step(g, t)
        return "queued"

    def depart(g: Group, t: int, final: str):
        if g.item >= 0:
            occ[g.item] -= g.size
            g.last_item = g.item
            g.item = -1
        if g.has_tray and returns:
            pos = prep.field.item_pos[g.last_item] if g.last_item >= 0 else np.array(prep.servers[0]["pos"])
            s = min(returns, key=lambda r: math.hypot(r.spec["pos"][0] - pos[0], r.spec["pos"][1] - pos[1]))
            g.final_state = final
            g.has_tray = False
            enqueue(s, g, "RETURNING_DISHES")
        else:
            g.state = final

    def finish_purchase(g: Group, t: int):
        nonlocal meals_sold, snacks_sold
        wait = t + 1 - (g.queue_start if g.queue_start is not None else t)
        waits_all.append((wait, g.size))
        p_wait_num[g.pidx] += wait * g.size
        p_wait_den[g.pidx] += g.size
        if g.purchase == "meal":
            waits_meal.append((wait, g.size))
            meals_sold += g.size
        else:
            snacks_sold += g.size
        g.has_tray = True
        g.paid = True
        g.queue_start = None
        g.server = None
        if visit_next(g, t, g.post):  # e.g. water refill after paying
            return
        seat_after_purchase(g, t)

    def seat_after_purchase(g: Group, t: int):
        g.server = None
        if g in in_flow:
            in_flow.remove(g)
        task, dwell, _ = g.steps[g.step]
        if g.holding_seat and g.item >= 0:
            g.holding_seat = False
            g.state = TASK_TO_STATE[TASKS[task]]
            g.remaining = dwell
            if g.state == "EATING" and t + 1 < T:
                eat_starts[t + 1] += g.size
            seated.append(g)
        else:
            g.state = "SEARCHING"
            g.search_start = t + 1
            searching.append(g)

    def record_balk(g: Group, t: int, task: int, queue: bool):
        nonlocal door_balks
        g.state = "BALKED"
        p_balked[g.pidx] += g.size
        balk_t[g.pidx, t] += g.size
        if queue:
            p_qbalk[g.pidx] += g.size
        else:
            cand = prep.allowed[task, :, t]
            if cand.any():
                u = utility(g, t)
                u[~cand] = -np.inf
                item_balk_desired[int(np.argmax(u))] += g.size
            else:
                door_balks += g.size
        log(t, g, "BALKED", -1, room_db[t - 1] if t else amb_db, 0.0, None)

    for t in range(T):
        per = period_of(t)

        # 1. arrivals ------------------------------------------------------
        for g in arrivals.get(t, ()):
            p_arrived[g.pidx] += g.size
            task, _, kind = g.steps[0]
            r = begin_purchase(g, t, kind)
            if r == "balk":
                record_balk(g, t, task, queue=True)
            elif r == "skip":
                g.state = "SEARCHING"
                g.search_start = t
                searching.append(g)

        # 2. service flow --------------------------------------------------
        if flow_on:
            for s in servers:
                for g in [g for g in s.side if g.side_until <= t]:  # leave side station -> cashier queue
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
                    if kind == "food":
                        next_step(g, t)
                    elif kind == "station":
                        if g.paid:
                            if not visit_next(g, t, g.post):
                                seat_after_purchase(g, t)
                        else:
                            next_step(g, t)
                    elif kind == "cashier":
                        finish_purchase(g, t)
                    else:
                        in_flow.remove(g)
                        g.server = None
                        g.state = g.final_state
                s_qlen[s.idx, t] = s.people()

        # 3. seat search ---------------------------------------------------
        if searching:
            still = []
            order = rng.permutation(len(searching))
            for oi in order:
                g = searching[oi]
                if g.search_start > t:
                    still.append(g)
                    continue
                task = g.steps[g.step][0]
                ok = (prep.allowed[task, :, t]
                      & (prep.cap[:, t] - occ >= g.size)
                      & (field_prev - g.persona.noise_limit_db <= MAX_EXPECTED_EXCESS_DB))
                if ok.any():
                    u = utility(g, t)
                    u[~ok] = -np.inf
                    j = int(np.argmax(u))
                    g.item, g.utility = j, float(u[j])
                    g.state = TASK_TO_STATE[TASKS[task]]
                    g.remaining = g.steps[g.step][1]
                    g.last_db = float(field_prev[j])
                    g.seated_ever = True
                    occ[j] += g.size
                    item_groups[j] += 1
                    if g.state == "EATING":
                        eat_starts[t] += g.size
                    seated.append(g)
                elif t - g.search_start >= g.persona.balk_patience_min:
                    if not g.seated_ever:
                        record_balk(g, t, task, queue=False)
                        g.has_tray = False  # takes the food away
                    else:
                        depart(g, t, "COMPLETED")  # could not continue its next activity
                        log(t, g, "COMPLETED", -1, room_db[t - 1] if t else amb_db, 0.0, None)
                else:
                    still.append(g)
            searching = still

        # 4. emissions -----------------------------------------------------
        E_src = np.zeros(ns)
        for g in seated:
            L = emission_db(g.state, g.size, g.persona.emission_db)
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

        # 5. field ---------------------------------------------------------
        fieldE = E_src @ fld.coef if n else np.zeros(0)
        field_db = 10.0 * np.log10(amb_E + fieldE)
        room_db[t] = float(field_db.mean()) if n else amb_db
        src_E_sum[:, per] += E_src
        db_sum[:, per] += field_db
        db_cnt[per] += 1
        seat_min[:, per] += occ
        cap_min[:, per] += prep.cap[:, t]

        # 6. listeners -----------------------------------------------------
        nxt = []
        for g in seated:
            j = g.item
            L = 10.0 * math.log10(amb_E + fieldE[j] + max(0.0, E_src[j] - g.E))
            g.last_db = L
            excess = max(0.0, L - g.persona.noise_limit_db)
            state_people[STATE_IDX[g.state], t] += g.size
            persona_people[g.pidx, t] += g.size
            exp_db_num[t] += L * g.size
            exp_db_den[t] += g.size
            item_exp_num[j] += L * g.size
            item_exp_den[j] += g.size
            p_expdb[g.pidx] += L * g.size
            p_pmin[g.pidx] += g.size
            if L > 60.0:
                over60[j] += 1
            if prep.lux is not None:
                if prep.lux[j, t] < g.persona.min_lux:
                    p_dark[g.pidx] += g.size
                if g.persona.glare_sensitive and prep.glare[j, t]:
                    p_glare[g.pidx] += g.size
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
                    g.holding_seat = True  # keep the table while fetching food
                else:
                    occ[j] -= g.size
                    g.last_item = j
                    g.item = -1
                r = begin_purchase(g, t, kind)
                if r == "queued":
                    continue
                if r == "balk":
                    g.holding_seat = False
                    depart(g, t, "COMPLETED")
                    continue
                g.holding_seat = False  # "skip": nothing to buy, carry on below
            if g.item >= 0 and stay:
                g.state = TASK_TO_STATE[TASKS[task]]
                g.remaining = dwell
                if g.state == "EATING":
                    eat_starts[t + 1] += g.size
                nxt.append(g)
            else:
                if g.item >= 0:
                    occ[g.item] -= g.size
                    g.last_item = g.item
                    g.item = -1
                g.state = "SEARCHING"
                g.search_start = t + 1
                searching.append(g)
        seated = nxt
        for g in searching:
            if g.search_start <= t:
                state_people[STATE_IDX["SEARCHING"], t] += g.size
                persona_people[g.pidx, t] += g.size
                log(t, g, "SEARCHING", -1, room_db[t], 0.0, None)
        for g in in_flow:
            state_people[STATE_IDX[g.state], t] += g.size
            persona_people[g.pidx, t] += g.size
            log(t, g, g.state, g.item, room_db[t], 0.0, None)
        field_prev = field_db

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
        "p_dark": p_dark,
        "p_glare": p_glare,
        "p_pmin": p_pmin,
        "snacks_sold": snacks_sold,
        "telemetry": dict(tel) if tel is not None else None,
    }

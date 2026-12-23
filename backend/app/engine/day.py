"""The simulated day: DaySimulation ties the subsystems together and steps through the minutes."""
from __future__ import annotations

import math
import numpy as np
from collections import Counter, defaultdict, deque
from typing import Dict, List, Optional

from .. import menu as menu_lib
from ..acoustics import QUEUE_CHATTER_DB, emission_db
from ..schemas import ALL_STATES, Persona, TASKS, TASK_TO_STATE
from .agents import Group, Server, generate_groups, pres, set_here
from .constants import (
    EVENT_AFTER_MIN, EVENT_LEAD_MIN, BORROW_MIN_GROUP, BORROW_PROB, CALM_SPEECH_DROP_DB, DEFAULT_STAFF, LOMBARD_CAP_DB,
    LOMBARD_SLOPE, LOMBARD_THRESHOLD_DB, MAX_EXPECTED_EXCESS_DB, MIN_DWELL, NOISE_GRID_EVERY_MIN,
    MODULE_STAND_PENALTY, NOMATCH_REASONS, PERIODS, SEAT_PREFS, STATE_IDX, TRAY_PURCHASES, UTILITY_WEIGHTS, ZONE_CALM,
)
from .layout_prep import PreparedLayout, module_specs, period_of
from .navigation import access_points, nav_grid, traffic_grid_spec
from .movement import MovementMixin
from .payment import PaymentMixin
from .queues import QueueMixin
from .recording import RecordingMixin
from .seating import SeatingMixin
from .modules import ModulesMixin


class DaySimulation(RecordingMixin, QueueMixin, PaymentMixin, SeatingMixin, ModulesMixin, MovementMixin):
    """One simulated day for one seed. Build it, then call run()."""

    def __init__(self, prep: PreparedLayout, personas: List[Persona], seed: int, record_telemetry: bool = False,
                 demand_scale: float = 1.0, record_playback: bool = False, staff: Optional[list] = None,
                 menu_ctx: Optional[dict] = None):
        self.prep = prep
        self.seed = seed
        self.rng = np.random.default_rng(self.seed)
        self.T, self.n = self.prep.T, self.prep.n
        self.fld = self.prep.field
        self.ns, self.m, self.k_dyn = self.fld.ns, self.fld.m, self.fld.k
        P = len(PERIODS)
        nP = len(personas)
        self.amb_db = self.prep.layout.room.ambient_db
        self.amb_E = 10.0 ** (self.amb_db / 10.0)
        self.chatter_E = 10.0 ** (QUEUE_CHATTER_DB / 10.0)
        self.W = UTILITY_WEIGHTS
        self.groups = generate_groups(personas, self.rng, self.T, demand_scale, dict(self.prep.layout.persona_demand))
        self.arrivals = defaultdict(list)
        for g in self.groups:
            self.arrivals[g.arrival].append(g)
        self.servers = [Server(s, i) for i, s in enumerate(self.prep.servers)]
        self.foods = [s for s in self.servers if s.spec["kind"] == "food"]
        self.lanes = [s for s in self.servers if s.spec["kind"] == "cashier"]
        self.returns = [s for s in self.servers if s.spec["kind"] == "return"]
        self.trays = [s for s in self.servers if s.spec["kind"] == "tray"]
        self.stations_by_kind: Dict[str, List[Server]] = defaultdict(list)
        for sv in self.servers:
            if sv.spec["kind"] == "station":
                self.stations_by_kind[sv.spec["station_kind"]].append(sv)
        self.flow_on = self.prep.flow_enabled
        self.S = len(self.servers)
        self.slot_srv: Dict[str, List[Server]] = defaultdict(list)
        for sv in self.foods:
            self.slot_srv[sv.spec["slot"]].append(sv)
        self.ctx = menu_ctx
        self.nD = len(self.ctx["dishes"]) if self.ctx else 0
        nDT = len(menu_lib.DIET_TYPES)
        self.dish_sold = np.zeros(self.nD)
        self.dish_persona = np.zeros((nP, self.nD))
        self.diet_people = np.zeros(nDT)
        self.diet_buy = np.zeros(nDT)
        self.diet_nomatch = np.zeros(nDT)
        self.diet_left = np.zeros(nDT)
        self.diet_wait_num = np.zeros(nDT)
        self.diet_wait_den = np.zeros(nDT)
        self.nomatch_reason = np.zeros(len(NOMATCH_REASONS))
        self.nomatch_left = 0
        self.nomatch_snack = 0
        self.came_along = 0
        self.p_nofood = np.zeros(nP)
        self.p_spend = np.zeros(nP)
        self.p_buyers = np.zeros(nP)
        self.revenue = 0.0
        self.split_groups = 0
        self.parties_n = 0
        self.regroup_sum = 0.0
        self.regroup_n = 0
        self.joiners: List[Group] = []
        self.split_now: List[Group] = []         # who went off alone this minute
        self.crew_seen: Dict[int, list] = {}
        self.early_leavers = 0
        pool = [sp if isinstance(sp, dict) else sp.model_dump() for sp in (staff or DEFAULT_STAFF)] or DEFAULT_STAFF
        by_id = {sp["staff_id"]: sp for sp in pool}
        sw = np.array([max(0.0, float(sp.get("weight", 1.0))) for sp in pool])
        sw = sw / sw.sum() if sw.sum() > 0 else np.full(len(pool), 1 / len(pool))
        rng_staff = np.random.default_rng(self.seed + 104729)
        feat_by_id = {f.id: f for f in self.prep.layout.room.features}
        for sv in self.lanes:
            pin = feat_by_id[sv.spec["fid"]].staff_id
            sv.staff = by_id.get(pin) if pin else None
            if sv.staff is None:
                sv.staff = pool[int(rng_staff.choice(len(pool), p=sw))]
        self.p_nocash = np.zeros(nP)
        self.p_forgot = np.zeros(nP)
        self.no_cash_people = 0
        self.occ = np.zeros(self.n, dtype=int)
        self.extra = np.zeros(self.n, dtype=int)
        self.seat_mask = [0] * self.n
        self.blocked = np.zeros(self.n, dtype=bool)
        self.chairs_moved = 0
        self.borrow_groups = 0
        # spare chairs kept in a storage room that visitors may fetch when no chair nearby is free
        self.storage_left = int(getattr(self.prep.layout, "storage_spare_chairs", 0) or 0)
        self.storage_used = 0
        self.join_groups = 0
        self.join_tables = 0
        self.item_chairs_in = np.zeros(self.n)
        self.field_prev = np.full(self.n, self.amb_db)
        self.searching: List[Group] = []
        self.seated: List[Group] = []
        self.in_flow: List[Group] = []
        self.state_people = np.zeros((len(ALL_STATES), self.T))
        self.persona_people = np.zeros((nP, self.T))
        self.noise_exit_t = np.zeros((nP, self.T))
        self.balk_t = np.zeros((nP, self.T))
        self.room_db = np.zeros(self.T)
        self.exp_db_num = np.zeros(self.T)
        self.exp_db_den = np.zeros(self.T)
        self.eat_starts = np.zeros(self.T)
        self.seat_min = np.zeros((self.n, P))
        self.cap_min = np.zeros((self.n, P))
        self.db_sum = np.zeros((self.n, P))
        self.db_cnt = np.zeros(P)
        self.over60 = np.zeros(self.n)
        self.item_exp_num = np.zeros(self.n)
        self.item_exp_den = np.zeros(self.n)
        self.item_noise_exits = np.zeros(self.n)
        self.item_balk_desired = np.zeros(self.n)
        self.item_groups = np.zeros(self.n)
        self.door_balks = 0
        self.grid_E_sum = np.zeros((P, self.fld.grid_coef.shape[1]))
        self.quiet_t = np.zeros(self.T)          # seated people within their own noise limit, per minute
        self.noise_moves = 0
        self.src_E = np.zeros((3, self.n))       # sound that arrives at each seat: from people talking, queues, stage and counters
        self.p_arrived = np.zeros(nP)
        self.p_balked = np.zeros(nP)
        self.p_qbalk = np.zeros(nP)
        self.p_noise = np.zeros(nP)
        self.p_seated = np.zeros(nP)
        self.p_expdb = np.zeros(nP)
        self.p_pmin = np.zeros(nP)
        self.p_wait_num = np.zeros(nP)
        self.p_wait_den = np.zeros(nP)
        self.s_qlen = np.zeros((self.S, self.T))
        self.s_busy = np.zeros((self.S, self.T))
        self.s_served = np.zeros(self.S)
        self.s_qbalk = np.zeros(self.S)
        self.waits_meal: List[tuple] = []
        self.waits_all: List[tuple] = []
        self.meals_sold = 0
        self.own_food = 0
        self.snacks_sold = 0
        self.breakfasts_sold = 0
        self.tel = defaultdict(list) if record_telemetry else None
        self.entrances, self.exits = access_points(self.prep.layout)
        rng_door = np.random.default_rng(self.seed + 7919)
        for gi, g in enumerate(self.groups):
            g.ent = int(rng_door.integers(len(self.entrances)))
            g.ext = int(rng_door.integers(len(self.exits)))
            g.pos = self.entrances[g.ent]
            g.pb = gi
            # every group has its own random stream, so a choice one group makes in one layout does not reshuffle the
            # luck of all the others: comparing layouts day by day gets tighter (common random numbers)
            g.rng = np.random.default_rng((self.seed, 271828, gi))
        self.ents: List[Group] = list(self.groups)
        rng_pref = np.random.default_rng(self.seed + 31337)
        self.seat_items = [j for j, it in enumerate(self.prep.layout.items) if any(m.seat_capacity > 0 for m in it.modes)]
        for g in self.groups:
            sp = {k: max(0.0, float(v)) for k, v in (g.persona.seat_preferences or {}).items() if k in SEAT_PREFS}
            if not sp or sum(sp.values()) <= 0:
                sp = {"anywhere": 1.0}
            keys = list(sp)
            w = np.array([sp[k] for k in keys])
            g.pref = keys[int(rng_pref.choice(len(keys), p=w / w.sum()))]
            if self.seat_items:
                j0 = self.seat_items[int(rng_pref.integers(len(self.seat_items)))]
                g.anchor = (float(self.fld.item_pos[j0][0]), float(self.fld.item_pos[j0][1]))
        room_v = np.array(self.prep.layout.room.vertices_m, dtype=float)
        self.pref_D = max(1.0, 0.5 * float(np.hypot(*(room_v.max(axis=0) - room_v.min(axis=0)))))
        tg = self.fld.grid
        tgx0, tgy0, tcell, tnx, tny = tg["x0"], tg["y0"], tg["cell"], tg["nx"], tg["ny"]
        rg = traffic_grid_spec(self.prep.layout)
        self.rx0, self.ry0, self.rcell, self.rnx, self.rny = rg["x0"], rg["y0"], rg["cell"], rg["nx"], rg["ny"]
        self.traffic = np.zeros((P, self.rny, self.rnx))
        # cells crossed by each walk, shared by all days run on this prepared layout (the grid never changes)
        self._walk_cache = self.prep.__dict__.setdefault("_walk_cache", {})
        self.last_xy: Dict[int, tuple] = {}
        self.pb = None
        if record_playback:
            ins = self.fld.grid["inside"]
            self.pb = {"groups": [[g.pidx, g.size, g.ent, g.ext, int(round(100 * g.persona.walk_speed_mps)), -1] for g in self.groups],
                  "frames": [], "item_db": [], "item_src": [], "static": [s["id"] for s in self.fld.static],
                  "entrances": self.entrances, "exits": self.exits,
                  "chair_moves": [], "table_joins": [], "chair_carries": [], "crews": [],
                  # where chairs fetched from storage come from: the first staff-only door (the storage room's)
                  "storage_xy": next(([round(f.x, 2), round(f.y, 2)] for f in self.prep.layout.room.features
                                      if f.type == "entry_door" and getattr(f, "staff_only", False)), None),
                  "stairs": [{"fid": st["fid"], "top": [round(st["top"][0], 2), round(st["top"][1], 2)],
                              "away": [round(st["away"][0], 3), round(st["away"][1], 3)]} for st in (self.prep.stairs or [])],
                  "stair_wait": [],
                  "servers": [{"fid": sv["fid"], "kind": sv["kind"], "station_kind": sv["station_kind"], "label": sv["label"],
                               "front": [round(sv["front"][0], 2), round(sv["front"][1], 2)],
                               "qdir": [round(sv["qdir"][0], 3), round(sv["qdir"][1], 3)], "row": sv["row"],
                               "turn": [round(sv["turn"][0], 3), round(sv["turn"][1], 3)]}
                              for sv in self.prep.servers],
                  "staff": {},
                  "nav": self.prep.nav or nav_grid(self.prep.layout),
                  "noise_grid": {"x0": tgx0, "y0": tgy0, "cell": tcell, "nx": tnx, "ny": tny,
                                 "inside": ["".join("1" if v else "0" for v in row) for row in ins.tolist()],
                                 "every_min": NOISE_GRID_EVERY_MIN, "frames": []}}
        if self.pb is not None and self.ctx:
            self.pb["menu"] = {"date": self.ctx["date"], "weekday": self.ctx["weekday"], "by_slot": self.ctx["by_slot"],
                          "servers": {sv.spec["fid"]: sv.spec["slot"] for sv in self.foods}}
        if self.pb is not None:
            self.pb["staff"] = {sv.spec["fid"]: {"name": sv.staff.get("name"), "time_factor": sv.staff.get("time_factor", 1.0),
                                             "color": sv.staff.get("color")}
                           for sv in self.lanes}
        self.zone_on = self.prep.zone_kind is not None and bool(self.prep.zone_kind.any())
        self.topups = []
        self.item_xy = self.prep.field.item_pos
        room_xy = np.array(self.prep.layout.room.vertices_m, dtype=float)
        self.bx0, self.by0 = room_xy.min(axis=0) + 0.2
        self.bx1, self.by1 = room_xy.max(axis=0) - 0.2
        self.router = self.prep.router
        # modular chairs that change form, and the time-of-day furniture plan
        self.mod_laid = self.mod_stood = 0
        self.staff_moved = 0
        self.plan = self.prep.plan or []
        self.plan_k = 0
        self.programme = list(self.prep.layout.stage_programme) if self.fld.stage_src else []
        self.listen_t = np.zeros(self.T)
        self.init_modules()
        if self.pb is not None and self.programme:
            self.pb["stage"] = [{"start": e.start_min, "end": min(e.end_min, self.T), "kind": e.kind, "title": e.title,
                                 "db": self.fld.static[k]["db"], "audience": np.flatnonzero(self.audience_at(e.start_min)).tolist()}
                                for k, e in zip(self.fld.stage_src, self.programme) if e.start_min < self.T]
        if self.pb is not None:
            self.pb["module_forms"] = []
            if self.mod_on or self.plan:
                self.pb["module_specs"] = module_specs(self.prep.layout, self.T)
            if self.plan:
                self.pb["slots"] = [{"start": s0, "label": lab, "nav": p.nav,
                                     "items": {str(i): it.model_dump() for i, it in enumerate(L.items)}}
                                    for s0, lab, p, L in self.plan]
        self.stairs = self.prep.stairs or []
        self.stair_of_ent, self.stair_of_ext = {}, {}
        for k, st in enumerate(self.stairs):
            for e in st["ent"]:
                self.stair_of_ent[e] = k
            for e in st["ext"]:
                self.stair_of_ext[e] = k
        self.up_q = [deque() for _ in self.stairs]
        self.down_q = [deque() for _ in self.stairs]
        self.stair_debt = [0.0] * len(self.stairs)
        self.exit_watch = []
        self.stair_up_wait = self.stair_down_wait = 0.0
        self.stair_up_people = self.stair_down_people = 0
        self.stair_wait_t = np.zeros((len(self.stairs), self.T, 2))

    def run(self) -> Dict:
        for t in range(self.T):
            self.minute(t)
        for g in self.groups:
            if g.seated_ever:
                self.p_seated[g.pidx] += g.size0
        def wstats(ws):
            if not ws:
                return float("nan"), float("nan")
            v = np.array([w for w, _ in ws], dtype=float)
            c = np.array([p for _, p in ws], dtype=float)
            order = np.argsort(v)
            cum = np.cumsum(c[order]) / c.sum()
            p90 = float(v[order][np.searchsorted(cum, 0.9)])
            return float((v * c).sum() / c.sum()), p90
        caps = np.array([s.spec["cap_people"] for s in self.servers], dtype=float).reshape(-1, 1)
        overflow_t = np.clip(self.s_qlen - caps, 0, None).sum(axis=0) if self.S else np.zeros(self.T)
        exp_db = np.where(self.exp_db_den > 0, self.exp_db_num / np.maximum(self.exp_db_den, 1), np.nan)
        wm, w90 = wstats(self.waits_meal)
        wa, _ = wstats(self.waits_all)
        return {
            "seed": self.seed,
            "n_groups": len(self.groups),
            "state_people": self.state_people,
            "persona_people": self.persona_people,
            "noise_exit_t": self.noise_exit_t,
            "balk_t": self.balk_t,
            "room_db": self.room_db,
            "exp_db": exp_db,
            "eat_starts": self.eat_starts,
            "seat_min": self.seat_min,
            "cap_min": self.cap_min,
            "db_mean": self.db_sum / np.maximum(self.db_cnt, 1),
            "db_cnt": self.db_cnt,
            "over60": self.over60,
            "item_exp_db": np.where(self.item_exp_den > 0, self.item_exp_num / np.maximum(self.item_exp_den, 1), np.nan),
            "item_noise_exits": self.item_noise_exits,
            "item_balk_desired": self.item_balk_desired,
            "item_groups": self.item_groups,
            "door_balks": self.door_balks,
            "grid_E_mean": self.grid_E_sum / np.maximum(self.db_cnt, 1)[:, None],
            "quiet_t": self.quiet_t,
            "seated_t": self.exp_db_den,
            "noise_moves": float(self.noise_moves),
            "p_arrived": self.p_arrived,
            "p_balked": self.p_balked,
            "p_qbalk": self.p_qbalk,
            "p_noise": self.p_noise,
            "p_seated": self.p_seated,
            "p_expdb": np.where(self.p_pmin > 0, self.p_expdb / np.maximum(self.p_pmin, 1), np.nan),
            "p_wait": np.where(self.p_wait_den > 0, self.p_wait_num / np.maximum(self.p_wait_den, 1), np.nan),
            "flow_enabled": self.flow_on,
            "s_qlen": self.s_qlen,
            "s_busy": self.s_busy,
            "s_served": self.s_served,
            "s_qbalk": self.s_qbalk,
            "overflow_t": overflow_t,
            "wait_meal_mean": wm,
            "wait_meal_p90": w90,
            "wait_all_mean": wa,
            "meals_sold": self.meals_sold,
            "p_pmin": self.p_pmin,
            "snacks_sold": self.snacks_sold,
            "breakfasts_sold": self.breakfasts_sold,
            "chairs_moved": self.chairs_moved,
            "storage_chairs": self.storage_used,
            "own_food": self.own_food,
            "p_nocash": self.p_nocash,
            "p_forgot": self.p_forgot,
            "topup_people": float(sum(self.topups)),
            "borrow_groups": self.borrow_groups,
            "join_groups": self.join_groups,
            "stair_up_wait": self.stair_up_wait,
            "stair_down_wait": self.stair_down_wait,
            "stair_up_people": self.stair_up_people,
            "stair_down_people": self.stair_down_people,
            "stair_wait_t": self.stair_wait_t.sum(axis=(0, 2)) if self.stairs else np.zeros(self.T),
            "join_tables": self.join_tables,
            "item_chairs_in": self.item_chairs_in,
            "playback": self.pb,
            "traffic": self.traffic,
            "menu_on": bool(self.ctx),
            "dish_sold": self.dish_sold,
            "dish_persona": self.dish_persona,
            "diet_people": self.diet_people,
            "diet_buy": self.diet_buy,
            "diet_nomatch": self.diet_nomatch,
            "diet_left": self.diet_left,
            "diet_wait": np.where(self.diet_wait_den > 0, self.diet_wait_num / np.maximum(self.diet_wait_den, 1), np.nan),
            "nomatch_reason": self.nomatch_reason,
            "nomatch_left": self.nomatch_left,
            "nomatch_snack": self.nomatch_snack,
            "came_along": self.came_along,
            "p_nofood": self.p_nofood,
            "p_spend": np.where(self.p_buyers > 0, self.p_spend / np.maximum(self.p_buyers, 1), np.nan),
            "revenue": self.revenue,
            "split_groups": self.split_groups,
            "modules_laid": self.mod_laid,
            "modules_stood": self.mod_stood,
            "staff_moved": self.staff_moved,
            "listen_t": self.listen_t,
            "parties": self.parties_n,
            "item_src_E": self.src_E,
            "regroup_min": self.regroup_sum / self.regroup_n if self.regroup_n else float("nan"),
            "telemetry": dict(self.tel) if self.tel is not None else None,
        }

    def minute(self, t: int):
        """One simulated minute: arrivals, queues and service, seat search, seated people, noise and recording."""
        per = period_of(t)
        if self.plan_k + 1 < len(self.plan) and t >= self.plan[self.plan_k + 1][0]:
            self._next_plan_slot(t)
        todays = self.stair_minute(t, list(self.arrivals.get(t, ()))) if self.stairs else self.arrivals.get(t, ())
        self.split_now.clear()
        self._arrivals(t, todays)
        if self.flow_on and not self.lanes:
            self.switch_machines(t)
        self._service(t)
        self.split_now.clear()
        self._seat_search(t)
        self._regroup_parties(t)
        if self.programme:
            self._stage(t)
        E_src, fieldE, field_db = self._noise(t, per)
        counted = self._seated(t, E_src, fieldE)
        self._count_moving(t, counted)
        self.field_prev = field_db
        self.update_positions()
        self.track_traffic(t, per)
        if self.stairs:
            self.stair_exits(t)
        if self.pb is not None:
            self.record_frame(t, field_db, E_src)

    def event_at(self, t: int, lead: int = 0):
        """The index of the event on the stage at minute t (or starting within `lead` minutes), or None."""
        return next((k for k, e in enumerate(self.programme) if e.start_min - lead <= t < e.end_min), None)

    def audience_at(self, t: int) -> np.ndarray:
        """The seats in front of the stage, with the furniture of that time of day."""
        p = self.prep
        for s0, _, q, _ in self.plan:
            if s0 <= t:
                p = q
        return p.audience

    def _stage(self, t: int):
        """Whoever sits in front of the stage during an event listens to it, and stays until it ends; then they go on
        with what they were doing."""
        on = self.event_at(t) is not None
        for g in self.seated:
            here = g.item >= 0 and bool(self.prep.audience[g.item])
            if on and here:
                g.state = "LISTENING"
                g.remaining = max(g.remaining, 2 if self.event_at(t + 1) is not None else 1)
                self.listen_t[t] += pres(g)
            elif g.state == "LISTENING":
                task = g.steps[g.step][0]
                g.state = TASK_TO_STATE[TASKS[task]]
                if g.item < 0 or not self.allowed_now(task, t)[g.item]:       # a calm area: a few words, then they go
                    g.remaining = min(g.remaining, EVENT_AFTER_MIN)

    def _next_plan_slot(self, t: int):
        """Staff rearrange the furniture for the next slot of the day's plan. Pieces they move were kept free for
        the last SLOT_CLEAR_MIN minutes; anyone still sitting on one, or on a modular chair people changed, moves on
        to find another seat. Modules go back to the form the plan gives them."""
        self.plan_k += 1
        _, _, nxt, _ = self.plan[self.plan_k]
        moved = set(nxt.slot_changed or [])
        if self.mod_on:
            M = self.prep.modules
            moved |= {int(k) for k in M.idx if self.form[k] != M.form0[k]}
            moved |= set(self.mod_user)
            for k in M.idx:
                self.extra[k] -= self._delta(k, int(self.form[k]))
        self.rearranging = True
        for g in list(self.seated):
            its = [k for k, _ in g.joined] if g.joined else [g.item]
            if any(k in moved for k in its):
                self.seated.remove(g)
                self.leave_seat(g, t)
                g.state = "SEARCHING"
                g.search_start = t
                self.searching.append(g)
                self.staff_moved += pres(g)
        for g in self.in_flow:
            if g.holding_seat and g.item in moved:
                g.holding_seat = False
                self.leave_seat(g, t)
        self.prep = nxt
        self.fld = nxt.field
        self.item_xy = nxt.field.item_pos
        self.router = nxt.router
        self._walk_cache = nxt.__dict__.setdefault("_walk_cache", {})
        self.zone_on = nxt.zone_kind is not None and bool(nxt.zone_kind.any())
        self.rearranging = False
        self.init_modules()

    def _arrivals(self, t: int, todays: list):
        """People who arrive this minute start buying food or look for a seat."""
        for g in todays:
            self.p_arrived[g.pidx] += g.size
            task, _, kind = g.steps[0]
            if kind in TRAY_PURCHASES and self.rng.random() < g.persona.own_food_prob:
                kind = "none"
                self.own_food += g.size
            r = self.begin_purchase(g, t, kind)
            if r == "balk":
                self.record_balk(g, t, task, queue=True)
            elif r == "nocash":
                g.state = "BALKED"
                g.gone = True
                self.p_balked[g.pidx] += g.size
                self.balk_t[g.pidx, t] += g.size
                self.log(t, g, "BALKED", -1, self.room_db[t - 1] if t else self.amb_db, 0.0, None)
            elif r == "nofood":
                g.state = "BALKED"
                g.gone = True
                self.log(t, g, "BALKED", -1, self.room_db[t - 1] if t else self.amb_db, 0.0, None)
            elif r == "skip":
                g.state = "SEARCHING"
                g.search_start = t
                self.searching.append(g)

    def _service(self, t: int):
        """Queues, counters, stations and cashiers serve people and send them on."""
        if self.flow_on:
            for s in self.servers:
                for g in [g for g in s.side if g.side_until <= t]:
                    s.side.remove(g)
                    self.enqueue(s, g, "QUEUE_CASHIER")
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
                self.s_busy[s.idx, t] = 1.0 - cap
                for g in done:
                    self.s_served[s.idx] += g.size
                    kind = s.spec["kind"]
                    if kind == "tray":
                        nxt_s, g.next_server = g.next_server, None
                        if nxt_s is not None and nxt_s.spec["kind"] == "food":
                            self.enqueue(nxt_s, g, "QUEUE_FOOD")
                        elif nxt_s is not None and nxt_s.spec["station_kind"] in g.plan:
                            g.plan.remove(nxt_s.spec["station_kind"])
                            self.enqueue(nxt_s, g, "AT_STATION")
                        else:
                            self.next_step(g, t)
                    elif kind == "food":
                        self.next_step(g, t)
                    elif kind == "station" and s.spec["station_kind"] == "topup":
                        nxt, g.after = g.after, None
                        if g.back_to_cashier:
                            g.back_to_cashier = False
                            self.to_lane(g, t)
                        elif nxt and nxt[0] is not None:
                            self.enqueue(nxt[0], g, nxt[1])
                        else:
                            self.next_step(g, t)
                    elif kind == "station":
                        if g.paid:
                            if not self.visit_next(g, t, g.post):
                                self.seat_after_purchase(g, t)
                        else:
                            self.next_step(g, t)
                    elif kind == "cashier":
                        m_ = self.topup_machine(t) if g.topup_forgot else None
                        if m_ is not None:
                            g.topup_forgot = False
                            g.back_to_cashier = True
                            self.p_forgot[g.pidx] += max(1, g.topup_n)
                            self.enqueue(m_, g, "AT_STATION")
                        else:
                            self.finish_purchase(g, t)
                    else:
                        self.in_flow.remove(g)
                        g.server = None
                        g.state = g.final_state
                self.s_qlen[s.idx, t] = s.people()

    def _seat_search(self, t: int):
        """People looking for a seat take one, borrow chairs, join tables or give up."""
        if self.searching:
            still = []
            order = self.rng.permutation(len(self.searching))
            for oi in order:
                g = self.searching[oi]
                if g.search_start > t:
                    still.append(g)
                    continue
                task = g.steps[g.step][0]
                cap_t = np.maximum(0, self.prep.cap[:, t] + self.extra)
                quiet = self.field_prev - g.persona.noise_limit_db <= MAX_EXPECTED_EXCESS_DB
                ok = (self.allowed_now(task, t) & ~self.blocked & (cap_t - self.occ >= g.size) & quiet)
                # someone alone may stand up a modular chair that lies as a table nobody uses, if no seat is free
                stand = np.zeros(self.n, dtype=bool)
                if self.mod_on and g.size == 1 and not ok.any():
                    stand = self.standable(task) & quiet
                j = -1
                direct = bool(ok.any() or stand.any())
                if direct:
                    u = self.utility(g, t, task)
                    if g.size == 1:
                        u += self.gap_terms(cap_t)
                    u[stand & ~ok] -= MODULE_STAND_PENALTY
                    u[~(ok | stand)] = -np.inf
                    j = self.pick_seat(g, u)
                    if stand[j] and not ok[j]:
                        self.stand_up(j, t, g=g)
                        cap_t = np.maximum(0, self.prep.cap[:, t] + self.extra)
                else:
                    if g.size >= 2:
                        j = self.try_join(g, t, task, cap_t)
                    if j < 0 and g.size >= BORROW_MIN_GROUP and g.rng.random() < BORROW_PROB:
                        j = self.try_borrow(g, t, task, cap_t)
                if j >= 0:
                    u_j = self.utility(g, t, task)[j] if not direct else u[j]
                    g.item, g.utility = j, float(u_j)
                    g.look = g.look_pos = None
                    g.state = TASK_TO_STATE[TASKS[task]]
                    g.remaining = g.steps[g.step][1]
                    g.last_db = float(self.field_prev[j])
                    g.seated_ever = True
                    if not g.joined:
                        g.seats = self.take_seats(j, g.size, int(cap_t[j]), g)
                        self.occ[j] += g.size
                    self.item_groups[j] += 1
                    if g.state == "EATING":
                        self.eat_starts[t] += pres(g)
                    self.seated.append(g)
                    self.after_seated(g, t, task)
                    self.plan_goodbye(g)
                elif not g.away and t - g.search_start >= g.persona.balk_patience_min:     # nobody leaves a friend in the queue
                    if not g.seated_ever:
                        self.record_balk(g, t, task, queue=False)
                        g.has_tray = False
                    else:
                        self.depart(g, t, "COMPLETED")
                        self.log(t, g, "COMPLETED", -1, self.room_db[t - 1] if t else self.amb_db, 0.0, None)
                else:
                    self.look_around(g)
                    still.append(g)
            self.searching = still

    def _regroup_parties(self, t: int):
        """Friends who split up to buy food find their group again at its table."""
        if self.joiners:
            keep = []
            for c in self.joiners:
                par = c.parent
                if c.member >= 0:                    # back from the machine, wherever the friends are by now
                    if par.gone:
                        self.go_home(c)
                    elif t >= c.join_at and (par in self.seated or par in self.searching):
                        par.away -= 1
                        set_here(par, [*(par.here if par.here is not None else []), c.member])
                        if par in self.seated:
                            par.remaining = max(par.remaining, MIN_DWELL)
                            if par.state == "EATING":
                                self.eat_starts[t] += 1
                        c.state = "MERGED"
                    else:
                        keep.append(c)
                    continue
                if par is None or par.gone:
                    c.parent = None
                    self.depart(c, t, "COMPLETED")
                    if c.state == "RETURNING_DISHES" and c not in self.in_flow:
                        self.in_flow.append(c)
                    continue
                if t >= c.join_at and par.item >= 0 and par in self.seated:
                    par.present = pres(par) + c.size
                    par.remaining = max(par.remaining, int(round(0.8 * par.steps[par.step][1])))
                    if par.state == "EATING":
                        self.eat_starts[t] += c.size
                    self.regroup_sum += t - par.first_ready
                    self.regroup_n += 1
                    c.state = "MERGED"
                    continue
                if c.wander_pos is not None and t < c.join_at - 1:
                    c.pos = c.wander_pos
                else:
                    c.pos = par.pos
                keep.append(c)
            self.joiners = keep

    def _noise(self, t: int, per: int):
        """Sound from tables, stations and queues; the noise field for this minute."""
        E_src = np.zeros(self.ns)
        for g in self.seated:
            L = emission_db(g.state, pres(g), g.persona.emission_db, alone=g.away > 0 and pres(g) == 1)
            if self.zone_on and self.prep.zone_kind[g.item] == ZONE_CALM:
                L -= CALM_SPEECH_DROP_DB
            if g.state in ("CO_CREATING", "SOCIALIZING") and not (g.away and pres(g) == 1) and g.last_db > LOMBARD_THRESHOLD_DB:
                L += min(LOMBARD_CAP_DB, LOMBARD_SLOPE * (g.last_db - LOMBARD_THRESHOLD_DB))
            g.E = 10.0 ** (L / 10.0)
            E_src[g.item] += g.E
        if self.m:
            E_src[self.n:self.n + self.m] = self.prep.static_E[:, t]
        if self.k_dyn:
            for s in self.servers:
                talkers = sum(1 for g in s.queue if g.size >= 2) + sum(1 for g in s.side if g.size >= 2)
                mates = Counter(g.parent.pb for g in s.queue if g.member >= 0)      # friends who stand in the same queue
                talkers += sum(1 for n in mates.values() if n >= 2)
                E_src[self.n + self.m + s.idx] = talkers * self.chatter_E
        fieldE = E_src @ self.fld.coef if self.n else np.zeros(0)
        field_db = 10.0 * np.log10(self.amb_E + fieldE)
        if self.n:
            part = E_src[:, None] * self.fld.coef
            a, b = self.n, self.n + self.m
            self.src_E += (part[:a].sum(axis=0), part[b:].sum(axis=0), part[a:b].sum(axis=0))
            if self.pb is not None:                  # what is heard most at each seat: a table, an event or counter, a queue
                top = part.argmax(axis=0)
                self.pb["item_src"].append([int(k) if part[k, j] > self.amb_E else -1 for j, k in enumerate(top)])
        # the room's level = the mean over the places people can sit (each weighted by its seats). Side tables,
        # stored furniture and the floor outside don't count, and it is what the measurement guide asks to measure
        w = self.prep.seat_weight
        self.room_db[t] = float(field_db @ w) if w is not None else self.amb_db
        self.grid_E_sum[per] += E_src @ self.fld.grid_coef      # per plan slot the furniture stands elsewhere
        self.db_sum[:, per] += field_db
        self.db_cnt[per] += 1
        self.seat_min[:, per] += self.occ
        self.cap_min[:, per] += self.prep.cap[:, t]
        return E_src, fieldE, field_db

    def _seated(self, t: int, E_src: np.ndarray, fieldE: np.ndarray):
        """Seated people: count them, noise stress, finish their step and start the next one."""
        nxt = []
        # what they came to hear is no noise to listeners
        k = self.event_at(t) if self.programme else None
        src = self.n + self.fld.stage_src[k] if k is not None else None
        wanted = E_src[src] * self.fld.coef[src] if src is not None else None
        counted = set()
        for g in self.seated:
            counted.add(id(g))
            j = g.item
            own = float(wanted[j]) if wanted is not None and g.state == "LISTENING" else 0.0
            L = 10.0 * math.log10(self.amb_E + max(0.0, fieldE[j] - own) + max(0.0, E_src[j] - g.E))
            g.last_db = L
            excess = max(0.0, L - g.persona.noise_limit_db)
            gp = pres(g)
            if excess <= 0:
                self.quiet_t[t] += gp
            self.state_people[STATE_IDX[g.state], t] += gp
            self.persona_people[g.pidx, t] += gp
            self.exp_db_num[t] += L * gp
            self.exp_db_den[t] += gp
            self.item_exp_num[j] += L * gp
            self.item_exp_den[j] += gp
            self.p_expdb[g.pidx] += L * gp
            self.p_pmin[g.pidx] += gp
            if L > 60.0:
                self.over60[j] += 1
            if excess > 0:
                g.stress += 1
            elif g.persona.stress_recovery_per_min > 0:
                g.stress = max(0.0, g.stress - g.persona.stress_recovery_per_min)
            if g.stress > g.persona.stress_patience_min:
                if self.move_to_quieter_seat(g, t):
                    nxt.append(g)
                    continue
                gone = gp + g.away                 # friends still at a machine leave with them
                self.item_noise_exits[j] += gone
                self.p_noise[g.pidx] += gone
                self.noise_exit_t[g.pidx, t] += gone
                self.log(t, g, "LEFT_EARLY_NOISE", j, L, excess, g.utility)
                self.depart(g, t, "LEFT_EARLY_NOISE")
                continue
            self.log(t, g, g.state, j, L, excess, g.utility)
            g.remaining -= 1
            if g.away and g.remaining <= 0:
                g.remaining = 1                    # they wait for whoever is still at a machine
            if g.early and g.remaining <= g.early and not g.away and g.state != "LISTENING":
                self.say_goodbye(g, t)
            if g.remaining > 0:
                nxt.append(g)
                continue
            g.step += 1
            if g.step >= len(g.steps):
                self.depart(g, t, "COMPLETED")
                continue
            task, dwell, kind = g.steps[g.step]
            stay = t + 1 < self.T and bool(self.allowed_now(task, t + 1)[j])
            if self.flow_on and kind != "none":
                if stay:
                    g.holding_seat = True
                else:
                    self.leave_seat(g, t)
                r = self.begin_purchase(g, t, kind)
                counted.update(id(c) for c in self.split_now)      # they were counted at their seat this minute
                if r == "queued":
                    continue
                if r in ("balk", "nocash", "nofood"):
                    # Could not buy the next thing (queue too long, no money on the card,
                    # nothing on the menu for them): they leave instead of staying on.
                    g.holding_seat = False
                    self.depart(g, t, "COMPLETED")
                    continue
                g.holding_seat = False
            if g.item >= 0 and stay:
                g.state = TASK_TO_STATE[TASKS[task]]
                g.remaining = dwell
                if g.state == "EATING" and t + 1 < self.T:
                    self.eat_starts[t + 1] += pres(g)
                self.plan_goodbye(g)
                nxt.append(g)
            else:
                if g.item >= 0:
                    self.leave_seat(g, t)
                g.state = "SEARCHING"
                g.search_start = t + 1
                self.searching.append(g)
        self.seated = nxt
        return counted

    def _count_moving(self, t: int, counted: set):
        """Count and log people searching, regrouping or moving between counters."""
        for g in self.searching:
            # also in the minute somebody leaves a machine or a till (they look for a seat from the next minute on);
            # who got up from a seat this minute was already counted there
            if id(g) not in counted:
                self.state_people[STATE_IDX["SEARCHING"], t] += pres(g)
                self.persona_people[g.pidx, t] += pres(g)
                self.log(t, g, "SEARCHING", -1, self.room_db[t], 0.0, None)
        for c in self.joiners:
            self.state_people[STATE_IDX["SEARCHING"], t] += c.size
            self.persona_people[c.pidx, t] += c.size
        for g in self.in_flow:
            if id(g) in counted:
                continue  # already counted and logged in its seat this minute
            self.state_people[STATE_IDX[g.state], t] += g.size
            self.persona_people[g.pidx, t] += g.size
            self.log(t, g, g.state, g.item, self.room_db[t], 0.0, None)


def run_seed(prep: PreparedLayout, personas: List[Persona], seed: int, record_telemetry: bool = False,
             demand_scale: float = 1.0, record_playback: bool = False, staff: Optional[list] = None,
             menu_ctx: Optional[dict] = None) -> Dict:
    return DaySimulation(prep, personas, seed, record_telemetry, demand_scale, record_playback, staff, menu_ctx).run()

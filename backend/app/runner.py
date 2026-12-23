from __future__ import annotations

import gzip
import csv
import math
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Dict, List, Optional

import warnings

import numpy as np
from scipy.stats import t as student_t

warnings.filterwarnings("ignore", message="Mean of empty slice")

from .acoustics import effective_gamma
from . import menu as menu_lib
from . import parallel
from .engine import NOMATCH_REASONS, PERIODS, build_menu_ctx, prepare, run_seed, traffic_grid_spec
from .schemas import ACTIVE_STATES, ALL_STATES, FLOW_STATES, Layout, Menu, Persona, SimulationParams
from .validation import validate_layout

TELEMETRY_COLUMNS = ["layout_id", "seed", "minute", "group_id", "persona_id", "group_size", "state",
                     "item_id", "local_db", "db_excess", "utility_score"]


def _t975(df: int) -> float:
    """97.5 % quantile of Student's t: with a handful of simulated days the normal 1.96 is too narrow."""
    return float(student_t.ppf(0.975, df)) if df > 0 else 0.0


def _seats_per_minute(prep, T: int) -> np.ndarray:
    """Seats offered each minute (items x minutes), following the furniture plan's time slots if there is one."""
    if not prep.plan:
        return prep.cap[:, :T]
    out = np.zeros_like(prep.cap[:, :T])
    starts = [s for s, *_ in prep.plan] + [T]
    for (s0, _, p, _), s1 in zip(prep.plan, starts[1:]):
        out[:, s0:min(s1, T)] = p.cap[:, s0:min(s1, T)]
    return out


def _stat(values) -> Dict:
    a = np.asarray(values, dtype=float)
    a = a[~np.isnan(a)]
    if len(a) == 0:
        return {"mean": None, "std": None, "ci95": None, "min": None, "max": None}
    sd = float(a.std(ddof=1)) if len(a) > 1 else 0.0
    return {
        "mean": round(float(a.mean()), 3),
        "std": round(sd, 3),
        "ci95": round(_t975(len(a) - 1) * sd / math.sqrt(len(a)), 3),
        "min": round(float(a.min()), 3),
        "max": round(float(a.max()), 3),
    }


def _r(arr, nd=2):
    return [None if (x is None or (isinstance(x, float) and math.isnan(x))) else round(float(x), nd) for x in arr]


def _seed_kpis(res: Dict, layout: Layout, T: int) -> Dict:
    arrived = res["p_arrived"].sum()
    sp = res["state_people"]
    si = {s: i for i, s in enumerate(ALL_STATES)}
    study_pmin = sp[si["WORKING"]].sum() + sp[si["CO_CREATING"]].sum()
    eat = res["eat_starts"]
    lo, hi = 180, min(390, T)
    peak = 0.0
    if hi > lo:
        win = min(60, hi - lo)
        c = np.concatenate([[0], np.cumsum(eat[lo:hi])])
        peak = float((c[win:] - c[:-win]).max()) * (60.0 / win)
    op = res["room_db"][:T]
    lunch_db = res["room_db"][lo:hi] if hi > lo else op
    occ_seat = res["seat_min"].sum(axis=0)
    cap_seat = res["cap_min"].sum(axis=0)
    return {
        "visitors": float(arrived),
        "balking_rate_pct": 100.0 * res["p_balked"].sum() / arrived if arrived else 0.0,
        "noise_exit_rate_pct": 100.0 * res["p_noise"].sum() / arrived if arrived else 0.0,
        "served_rate_pct": 100.0 * res["p_seated"].sum() / arrived if arrived else 0.0,
        "study_cocreation_hours": study_pmin / 60.0,
        # one measure that counts both failures: people turned away and people leaving early both lose hours
        "hours_of_use": float(res["p_pmin"].sum()) / 60.0,
        "call_hours": sp[si["CALL"]].sum() / 60.0,
        "peak_lunch_throughput_per_h": peak,
        "lunch_covers": float(eat[lo:hi].sum()) if hi > lo else 0.0,
        "chairs_borrowed": float(res["chairs_moved"]),
        "chairs_from_storage": float(res.get("storage_chairs", 0)),
        "brought_own_food": float(res["own_food"]),
        "groups_pulling_up_chairs": float(res["borrow_groups"]),
        "groups_joining_tables": float(res["join_groups"]),
        "tables_per_joined_group": float(res["join_tables"] / res["join_groups"]) if res["join_groups"] else 0.0,
        "modular_chairs_laid_down": float(res.get("modules_laid", 0)),
        "modular_tables_stood_up": float(res.get("modules_stood", 0)),
        "people_moved_by_rearranging": float(res.get("staff_moved", 0)),
        "moved_to_quieter_seat": float(res["noise_moves"]),
        "quiet_enough_pct": 100.0 * float(res["quiet_t"].sum() / res["seated_t"].sum()) if res["seated_t"].sum() else float("nan"),
        "mean_room_db": float(op.mean()),
        "mean_lunch_room_db": float(lunch_db.mean()),
        "peak_room_db": float(op.max()),
        "mean_experienced_db": float(np.nanmean(res["exp_db"])) if np.isfinite(res["exp_db"]).any() else float("nan"),
        "seat_utilization_morning_pct": 100.0 * occ_seat[0] / cap_seat[0] if cap_seat[0] else float("nan"),
        "seat_utilization_lunch_pct": 100.0 * occ_seat[1] / cap_seat[1] if cap_seat[1] else float("nan"),
        **(_stage_kpis(res, layout, T) if _has_programme(layout) else {}),
        **(_stair_kpis(res, T) if any(f.type == "stairs" and f.capacity_ppm for f in layout.room.features) else {}),
        **(_flow_kpis(res, arrived, lo, hi) if res["flow_enabled"] else {}),
    }


def _has_programme(layout: Layout) -> bool:
    return bool(layout.stage_programme) and any(getattr(it, "decor", None) == "stage" for it in layout.items)


def _stage_kpis(res: Dict, layout: Layout, T: int) -> Dict:
    on = np.zeros(T, dtype=bool)
    for e in layout.stage_programme:
        on[e.start_min:min(e.end_min, T)] = True
    listen = res["listen_t"][:T]
    return {
        "listening_hours": float(listen.sum()) / 60.0,
        "audience_mean": float(listen[on].mean()) if on.any() else 0.0,
        "audience_peak": float(listen.max()) if T else 0.0,
    }


def _stair_kpis(res: Dict, T: int) -> Dict:
    ppl = res["stair_up_people"] + res["stair_down_people"]
    return {
        "stairs_peak_waiting": float(res["stair_wait_t"].max()),
        "stairs_mean_delay_min": (res["stair_up_wait"] + res["stair_down_wait"]) / ppl if ppl else 0.0,
        "stairs_people_per_h": ppl / (T / 60.0),
    }


def _status(value, good, ok, higher_better=True):
    if value is None or (isinstance(value, float) and math.isnan(value)):
        return "poor"
    if higher_better:
        return "good" if value >= good else "ok" if value >= ok else "poor"
    return "good" if value <= good else "ok" if value <= ok else "poor"


def _clock(minute: int) -> str:
    total = 8 * 60 + int(minute)
    return f"{total // 60:02d}:{total % 60:02d}"


def _dashboard(prep, results: List[Dict], kpis: Dict, T: int) -> Dict:
    si = {s: i for i, s in enumerate(ALL_STATES)}
    sp = np.mean(np.stack([r["state_people"] for r in results]), axis=0)
    inside_states = ["SEARCHING", *FLOW_STATES, *ACTIVE_STATES]
    seated_states = list(ACTIVE_STATES)
    inside = sum(sp[si[s]] for s in inside_states)[:T]
    seated = sum(sp[si[s]] for s in seated_states)[:T]
    cap_t = _seats_per_minute(prep, T).sum(axis=0).astype(float)
    seats = int(cap_t.max()) if len(cap_t) else 0
    # furniture staff are about to move takes no new guests, but people still sit there
    cap_t = np.maximum(cap_t, np.ceil(seated)) if seats else cap_t
    free = np.maximum(0.0, cap_t - seated)
    # comfort: how much of people's seated time is within what they themselves put up with
    quiet_t = np.mean(np.stack([r["quiet_t"][:T] for r in results]), axis=0)
    seated_t = np.mean(np.stack([r["seated_t"][:T] for r in results]), axis=0)

    def comfort_in(seg) -> Optional[float]:
        return 100.0 * float(quiet_t[seg].sum() / seated_t[seg].sum()) if seated_t[seg].sum() > 0 else None

    busy = inside > 0.5
    def km(key):
        v = kpis.get(key, {}).get("mean")
        return None if v is None else float(v)

    share_t = np.divide(100.0 * seated, cap_t, out=np.zeros_like(seated), where=cap_t > 0)
    cap_peak = float(share_t.max()) if seats else 0.0
    avail = float(100.0 * ((free >= 0.1 * cap_t) & (cap_t > 0) & busy).sum() / max(1, busy.sum())) if seats else 0.0
    comfort = comfort_in(slice(None))
    heard = km("mean_experienced_db")
    util = float(100.0 * seated.sum() / cap_t.sum()) if cap_t.sum() else 0.0
    wait = km("mean_food_wait_min")
    wait_kind = "food"
    if wait is None and km("snacks_sold"):      # no food counter (co-working hub): the wait at the machines
        wait, wait_kind = km("mean_purchase_wait_min"), "machines"
    away = km("balking_rate_pct") or 0.0
    hours = []
    for h in range(int(math.ceil(T / 60))):
        seg = slice(60 * h, min(T, 60 * (h + 1)))
        ppl = float(inside[seg].max()) if inside[seg].size else 0.0
        cp = float(share_t[seg].max()) if share_t[seg].size else 0.0
        cf = comfort_in(seg)
        hours.append({"label": _clock(60 * h), "people": round(ppl, 1), "capacity_pct": round(cp, 1),
                      "comfort": None if cf is None else round(cf), "status": _status(cp, 80, 95, higher_better=False)})
    ph = max(range(len(hours)), key=lambda k: hours[k]["people"]) if hours else 0
    stairs = None
    if prep.stairs:
        pk, dl, pph = km("stairs_peak_waiting"), km("stairs_mean_delay_min"), km("stairs_people_per_h")
        if pk is not None:
            stairs = {"peak_waiting": {"value": round(pk, 1), "status": _status(pk, 3, 8, higher_better=False)},
                      "mean_delay_min": {"value": round(dl, 2), "status": _status(dl, 0.5, 1.5, higher_better=False)},
                      "people_per_hour": round(pph, 1)}
    advice = []
    if seats == 0:
        advice.append("The room has no seats yet. Pick the Mensa or Hackathon setup, or add tables in Advanced.")
    else:
        if cap_peak > 95 or away > 10:
            advice.append(f"It gets full around {hours[ph]['label']}. More seats, or spreading visits over the day (staggered breaks, evening events), would help.")
        left = km("noise_exit_rate_pct") or 0.0
        if left > 15:
            loud = min((h for h in hours if h["comfort"] is not None and h["people"] > 0.3 * seats), key=lambda h: h["comfort"], default=None)
            when = f", worst around {loud['label']}" if loud else ""
            advice.append(f"{left:.0f} % of visitors leave because it is too loud for them{when}. Keep talking and studying apart: a calm area, curtains, or sound-absorbing ceiling panels.")
        if wait is not None and wait > 6:
            advice.append("The wait for food is long. A second till or a grab-and-go shelf would shorten it.")
        if stairs and stairs["peak_waiting"]["status"] != "good":
            advice.append("People queue at the spiral stairs at busy times. Sending some guests through the main door would ease it.")
        if util < 25:
            advice.append("Many seats stay empty most of the day. Fewer tables would leave room for other uses.")
    if not advice:
        advice.append("No problems found for this setup.")
    return {
        "seats": seats,
        "open_from_min": 0,
        "open_to_min": T,
        "capacity_peak_pct": {"value": round(cap_peak, 1),
                              "status": _status(cap_peak, 80, 95, higher_better=False) if seats else "poor"},
        "seat_availability_pct": {"value": round(avail, 1), "status": _status(avail, 90, 70)},
        "comfort_score": {"value": round(comfort) if comfort is not None else 0, "status": _status(comfort, 90, 75),
                          "mean_db": round(heard, 1) if heard is not None else None,
                          "left_pct": round(km("noise_exit_rate_pct") or 0.0, 1)},
        "space_utilization_pct": {"value": round(util, 1),
                                  "status": "good" if 40 <= util <= 85 else "ok" if 25 <= util <= 95 else "poor"},
        "wait_min": {"value": round(wait, 1) if wait is not None else 0.0,
                     "status": _status(wait, 3, 6, higher_better=False) if wait is not None else "good"},
        "wait_kind": wait_kind,
        "turned_away_pct": {"value": round(away, 1), "status": _status(away, 3, 10, higher_better=False)},
        "peak_hour": {"label": f"{hours[ph]['label']}–{_clock(60 * ph + 60)}" if hours else "", "people": round(hours[ph]["people"]) if hours else 0},
        "stairs": stairs,
        "hourly": hours,
        "people_inside": _r(inside, 1),
        "free_seats": _r(free, 1),
        "seats_by_minute": [int(v) for v in cap_t],
        "advice": advice[:3],
    }


def _flow_kpis(res: Dict, arrived: float, lo: int, hi: int) -> Dict:
    busy = res["s_busy"]
    kinds = res["_kinds"]
    cashier = [i for i, k in enumerate(kinds) if k == "cashier"]
    food = [i for i, k in enumerate(kinds) if k == "food"]
    seg = slice(lo, hi) if hi > lo else slice(None)
    return {
        "queue_balk_rate_pct": 100.0 * res["p_qbalk"].sum() / arrived if arrived else 0.0,
        "mean_food_wait_min": res["wait_meal_mean"],
        "p90_food_wait_min": res["wait_meal_p90"],
        "mean_purchase_wait_min": res["wait_all_mean"],
        "peak_queue_overflow_people": float(res["overflow_t"].max()) if len(res["overflow_t"]) else 0.0,
        "queue_overflow_person_min": float(res["overflow_t"].sum()),
        "cashier_utilization_lunch_pct": 100.0 * float(busy[cashier][:, seg].mean()) if cashier else float("nan"),
        "food_line_utilization_lunch_pct": 100.0 * float(busy[food][:, seg].mean()) if food else float("nan"),
        "meals_sold": float(res["meals_sold"]),
        "snacks_sold": float(res["snacks_sold"]),
        "breakfasts_sold": float(res["breakfasts_sold"]),
        "card_topups": float(res["topup_people"]),
        "turned_away_no_cash": float(res["p_nocash"].sum()),
        "sent_back_to_top_up": float(res["p_forgot"].sum()),
        "revenue_eur": float(res["revenue"]),
        **(_menu_kpis(res, arrived) if res.get("menu_on") else {}),
    }


def _menu_kpis(res: Dict, arrived: float) -> Dict:
    nr = res["nomatch_reason"]
    return {
        "left_nothing_suitable": float(res["nomatch_left"]),
        "left_nothing_suitable_pct": 100.0 * res["nomatch_left"] / arrived if arrived else 0.0,
        "no_dish_for_diet": float(nr[NOMATCH_REASONS.index("diet")]),
        "no_dish_in_budget": float(nr[NOMATCH_REASONS.index("budget")]),
        "nothing_appealing": float(nr[NOMATCH_REASONS.index("taste")]),
        "snack_instead_of_meal": float(res["nomatch_snack"]),
        "came_along_without_food": float(res["came_along"]),
        "groups_split_up": float(res["split_groups"]),
        "regroup_delay_min": float(res["regroup_min"]),
    }


def circularity_pct(layout: Layout) -> float:
    if not layout.items:
        return 0.0
    return 100.0 * sum(1 for it in layout.items if it.properties.circular_repo_item) / len(layout.items)


def run_simulation(layout: Layout, personas: List[Persona], params: SimulationParams,
                   runs_dir: Optional[Path] = None, staff: Optional[list] = None, menu: Optional[Menu] = None) -> Dict:
    t0 = time.time()
    gamma_base = params.absorption_gamma if params.absorption_gamma is not None else layout.room.absorption_gamma
    baffles = params.ceiling_baffles if params.ceiling_baffles is not None else layout.room.ceiling_baffles
    gamma = effective_gamma(gamma_base, baffles)
    T = params.end_minute
    demand = params.demand_scale if params.demand_scale is not None else layout.demand_scale

    # the same request again (same layout, visitors and settings) gives the same answer: return it straight away
    ckey = _result_key(layout, personas, params, staff, menu)
    hit = _RESULTS.get(ckey)
    if hit is not None:
        return {**hit, "run_id": datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S-") + uuid.uuid4().hex[:6],
                "created_at": datetime.now(timezone.utc).isoformat(), "runtime_s": round(time.time() - t0, 3),
                "from_cache": True}

    validation = validate_layout(layout)
    layout_json = layout.model_dump_json()
    pkey = parallel.prep_key(layout_json, gamma, T)
    prep = parallel.get_prep(pkey, layout_json, gamma, T)
    day = None
    if menu is not None and menu.days:
        day = menu.days[min(params.menu_day, len(menu.days) - 1)]
    ctx = build_menu_ctx(day, prep.servers) if prep.flow_enabled else None

    run_id = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S-") + uuid.uuid4().hex[:6]
    seeds = [params.base_seed + k for k in range(params.n_seeds)]
    results = []
    tel_rows = []
    playback = None

    def kw_for(k):
        return dict(record_telemetry=params.telemetry == "all" or (params.telemetry == "first_seed" and k == 0),
                    demand_scale=demand, record_playback=params.playback and k == 0, staff=staff, menu_ctx=ctx)

    days = parallel.run_days(pkey, layout_json, gamma, T, personas, seeds, kw_for)
    for k, (seed, r) in enumerate(zip(seeds, days)):
        if r.get("playback"):
            playback = {**r["playback"], "seed": seed, "states": ALL_STATES}
        r["playback"] = None
        r["_kinds"] = [sv["kind"] for sv in prep.servers]
        if r["telemetry"]:
            tel_rows.append((seed, r["telemetry"]))
        r["telemetry"] = None
        results.append(r)

    per_seed = [_seed_kpis(r, layout, T) for r in results]
    kpis = {key: _stat([s[key] for s in per_seed]) for key in per_seed[0]}
    kpis["circularity_pct"] = _stat([circularity_pct(layout)])
    robustness = None
    if params.robustness and params.n_seeds >= 2:
        robustness = _robustness(pkey, layout_json, gamma, T, personas, seeds, demand, staff, ctx, layout, per_seed)

    def mean_of(key):
        with warnings.catch_warnings():
            warnings.simplefilter("ignore", category=RuntimeWarning)
            return np.nanmean(np.stack([r[key] for r in results]), axis=0)

    sp = mean_of("state_people")
    room = np.stack([r["room_db"] for r in results])
    minutes = list(range(T))
    timeseries = {
        "minutes": minutes,
        "states": {s: _r(sp[i], 2) for i, s in enumerate(ALL_STATES)
                   if (s in ACTIVE_STATES and (s != "LISTENING" or sp[i].any())) or s == "SEARCHING" or (s in FLOW_STATES and prep.flow_enabled)},
        "by_persona": {p.persona_id: _r(v, 2) for p, v in zip(personas, mean_of("persona_people"))},
        "noise_exits_cum_by_persona": {p.persona_id: _r(np.cumsum(v), 2) for p, v in zip(personas, mean_of("noise_exit_t"))},
        "balks_cum_by_persona": {p.persona_id: _r(np.cumsum(v), 2) for p, v in zip(personas, mean_of("balk_t"))},
        "room_db_mean": _r(room.mean(axis=0), 2),
        "room_db_p10": _r(np.percentile(room, 10, axis=0), 2),
        "room_db_p90": _r(np.percentile(room, 90, axis=0), 2),
        "experienced_db_mean": _r(mean_of("exp_db"), 2),
    }

    seat_min = mean_of("seat_min")
    cap_min = mean_of("cap_min")
    db_mean = mean_of("db_mean")
    with np.errstate(invalid="ignore", divide="ignore"):
        util = np.where(cap_min > 0, 100.0 * seat_min / cap_min, np.nan)
        with warnings.catch_warnings():
            warnings.simplefilter("ignore", category=RuntimeWarning)
            item_exp = np.nanmean(np.stack([r["item_exp_db"] for r in results]), axis=0)
    noise_exits = mean_of("item_noise_exits")
    balk_desired = mean_of("item_balk_desired")
    over60 = mean_of("over60")
    groups = mean_of("item_groups")
    chairs_in = mean_of("item_chairs_in")
    active_periods = [k for k, (_, lo, hi) in enumerate(PERIODS) if lo < T]
    dur = {k: float(min(PERIODS[k][2], T) - PERIODS[k][1]) for k in active_periods}
    dur_tot = sum(dur.values())
    item_metrics = {}
    src_E = mean_of("item_src_E")
    heard = ("people talking", "queues", "stage and counters")
    for i, iid in enumerate(prep.item_ids):
        m = {"seated_groups": round(float(groups[i]), 2),
             "noise_exits": round(float(noise_exits[i]), 3),
             "chairs_pulled_up": round(float(chairs_in[i]), 2),
             "balk_desired": round(float(balk_desired[i]), 3),
             "pct_minutes_over_60db": round(100.0 * float(over60[i]) / T, 1),
             "mean_db_occupied": None if math.isnan(item_exp[i]) else round(float(item_exp[i]), 1)}
        for k in active_periods:
            name = PERIODS[k][0]
            lo_, hi_ = PERIODS[k][1], min(PERIODS[k][2], T)
            m[f"util_{name}"] = None if math.isnan(util[i, k]) else round(float(util[i, k]), 1)
            m[f"mean_db_{name}"] = round(float(db_mean[i, k]), 1)
        # the whole opening day: the periods together, each weighted by how long it lasts
        tot_cap = sum(float(cap_min[i, k]) for k in active_periods)
        m["util_day"] = round(100.0 * sum(float(seat_min[i, k]) for k in active_periods) / tot_cap, 1) if tot_cap > 0 else None
        m["mean_db_day"] = round(sum(float(db_mean[i, k]) * dur[k] for k in active_periods) / dur_tot, 1)
        # which sound makes up most of what is heard there, over the whole day
        tot = float(src_E[:, i].sum())
        if tot > 0:
            k = int(src_E[:, i].argmax())
            m["heard_most"] = f"{heard[k]} ({100.0 * float(src_E[k, i]) / tot:.0f} %)"
        item_metrics[iid] = m

    gridE = mean_of("grid_E_mean")
    g = prep.field.grid
    grid = {"x0": g["x0"], "y0": g["y0"], "cell": g["cell"], "nx": g["nx"], "ny": g["ny"], "layers": {}}
    for k in active_periods:
        grid["layers"][PERIODS[k][0]] = prep.field.grid_db(gridE[k])
    grid["layers"]["day"] = prep.field.grid_db(sum(gridE[k] * dur[k] for k in active_periods) / dur_tot)
    trf = mean_of("traffic")
    rg = traffic_grid_spec(layout)
    inside = rg["inside"]
    grid["traffic_grid"] = {k: rg[k] for k in ("x0", "y0", "cell", "nx", "ny")}
    grid["traffic"] = {}
    for k in active_periods:
        hours = max(1e-9, (min(PERIODS[k][2], T) - PERIODS[k][1]) / 60.0)
        lay = np.where(inside, trf[k] / hours / rg["cell"], np.nan)
        grid["traffic"][PERIODS[k][0]] = [[None if np.isnan(v) else round(float(v), 1) for v in row] for row in lay]
    lay = np.where(inside, sum(trf[k] for k in active_periods) / (dur_tot / 60.0) / rg["cell"], np.nan)
    grid["traffic"]["day"] = [[None if np.isnan(v) else round(float(v), 1) for v in row] for row in lay]

    def pmean(key):
        return mean_of(key)

    pa, pb, pn, ps, pdb = pmean("p_arrived"), pmean("p_balked"), pmean("p_noise"), pmean("p_seated"), pmean("p_expdb")
    persona_kpis = []
    for i, p in enumerate(personas):
        persona_kpis.append({
            "persona_id": p.persona_id,
            "name": p.name,
            "visitors": round(float(pa[i]), 2),
            "balk_pct": round(100.0 * pb[i] / pa[i], 2) if pa[i] else 0.0,
            "noise_exit_pct": round(100.0 * pn[i] / pa[i], 2) if pa[i] else 0.0,
            "served_pct": round(100.0 * ps[i] / pa[i], 2) if pa[i] else 0.0,
            "mean_experienced_db": None if math.isnan(pdb[i]) else round(float(pdb[i]), 1),
            "noise_limit_db": p.noise_limit_db,
        })

    telemetry_file = None
    if runs_dir is not None and tel_rows:
        telemetry_file = write_telemetry(runs_dir / run_id, layout.layout_id, tel_rows)

    servers = {}
    if prep.servers:
        qlen = mean_of("s_qlen")
        busy = mean_of("s_busy")
        peaks = np.mean(np.stack([r["s_qlen"].max(axis=1) for r in results]), axis=0)
        served = mean_of("s_served")
        qb = mean_of("s_qbalk")
        lo, hi = 180, min(390, T)
        for i, sv in enumerate(prep.servers):
            seg = slice(lo, hi) if hi > lo else slice(None)
            servers[sv["fid"]] = {
                "kind": sv["kind"], "label": sv["label"], "offering": sv["offering"], "slot": sv.get("slot"),
                "dishes": (ctx["by_slot"].get(sv["slot"], []) if ctx and sv["kind"] == "food" else None),
                "queue_capacity": sv["cap_people"],
                "mean_queue_lunch": round(float(qlen[i, seg].mean()), 2),
                "peak_queue": round(float(peaks[i]), 1),
                "utilization_lunch_pct": round(100.0 * float(busy[i, seg].mean()), 1),
                "served_people": round(float(served[i]), 1),
                "queue_balks": round(float(qb[i]), 2),
                "minutes_over_capacity": round(float(np.mean([(r["s_qlen"][i] > sv["cap_people"]).sum() for r in results])), 1),
            }
        by_kind = {}
        for i, sv in enumerate(prep.servers):
            by_kind.setdefault(sv["kind"], np.zeros(T))
            by_kind[sv["kind"]] = by_kind[sv["kind"]] + qlen[i]
        timeseries["queue_people_by_kind"] = {k: _r(v, 2) for k, v in by_kind.items()}
        timeseries["queue_overflow"] = _r(mean_of("overflow_t"), 2)
        pw = mean_of("p_wait")
        for i, pk in enumerate(persona_kpis):
            pk["queue_balk_pct"] = round(100.0 * float(mean_of("p_qbalk")[i]) / pk["visitors"], 2) if pk["visitors"] else 0.0
            pk["mean_purchase_wait_min"] = None if math.isnan(pw[i]) else round(float(pw[i]), 1)

    food = None
    if ctx:
        food = _food_results(ctx, results, personas, servers, prep)
        pspend = mean_of("p_spend")
        pnf = mean_of("p_nofood")
        for i, pk in enumerate(persona_kpis):
            pk["left_nothing_suitable_pct"] = round(100.0 * float(pnf[i]) / pk["visitors"], 2) if pk["visitors"] else 0.0
            pk["mean_spend_eur"] = None if math.isnan(pspend[i]) else round(float(pspend[i]), 2)

    out = {
        "run_id": run_id,
        "servers": servers,
        "food": food,
        "flow_enabled": prep.flow_enabled,
        "layout_id": layout.layout_id,
        "layout_name": layout.name or layout.layout_id,
        "created_at": datetime.now(timezone.utc).isoformat(),
        "params": {**params.model_dump(), "gamma_base": gamma_base, "ceiling_baffles": baffles, "gamma_effective": gamma,
                   "demand_scale": demand},
        "runtime_s": round(time.time() - t0, 2),
        "n_seeds": len(seeds),
        "kpis": kpis,
        "per_seed_kpis": [{k: (None if isinstance(v, float) and math.isnan(v) else round(v, 3)) for k, v in s.items()} for s in per_seed],
        "persona_kpis": persona_kpis,
        "timeseries": timeseries,
        "items": item_metrics,
        "door_balks": round(float(np.mean([r["door_balks"] for r in results])), 2),
        "robustness": robustness,
        "warnings": unservable_visitors(prep, personas, layout, results),
        "grid": grid,
        "validation": {k: v for k, v in validation.items() if k != "egress"},
        "telemetry_file": telemetry_file,
        "playback": playback,
        "dashboard": _dashboard(prep, results, kpis, T),
    }
    while len(_RESULTS) >= _MAX_RESULTS:    # a repeat points to the same telemetry file, which stays on disk
        _RESULTS.pop(next(iter(_RESULTS)))
    _RESULTS[ckey] = out
    return out


# Finished results by request: the simulation is deterministic (fixed seeds), so the same layout, visitors and
# settings always give the same answer. Kept in memory for the last few requests.
_RESULTS: Dict[str, Dict] = {}
_MAX_RESULTS = 12


ROBUST_DB = 5.0              # noise tolerance assumed this much lower and higher in the robustness check
ROBUST_SEEDS = 6             # days per variant (the same days as the first days of the main run)
ROBUST_KPIS = ("served_rate_pct", "noise_exit_rate_pct", "study_cocreation_hours", "hours_of_use", "balking_rate_pct")


def _robustness(pkey, layout_json, gamma, T, personas, seeds, demand, staff, ctx, layout, per_seed) -> Dict:
    """How much the key results depend on the one input nobody measured: how much noise visitors tolerate.
    The same days are run with every visitor type tolerating ROBUST_DB less and more; the result is a range per KPI.
    A comparison whose winner is the same at both ends does not hinge on that assumption."""
    sub = seeds[:min(ROBUST_SEEDS, len(seeds))]
    out = {"delta_db": ROBUST_DB, "n_seeds": len(sub), "kpis": {}}
    variants = {}
    for name, d in (("less_tolerant", -ROBUST_DB), ("more_tolerant", ROBUST_DB)):
        ps = [p.model_copy(update={"noise_limit_db": p.noise_limit_db + d}) for p in personas]
        days = parallel.run_days(pkey, layout_json, gamma, T, ps, sub,
                                 lambda k: dict(record_telemetry=False, demand_scale=demand, record_playback=False, staff=staff, menu_ctx=ctx))
        rows = []
        for r in days:
            r["_kinds"] = []
            r["flow_enabled"] = False
            rows.append(_seed_kpis(r, layout, T))
        variants[name] = rows
    for key in ROBUST_KPIS:
        base = float(np.mean([s[key] for s in per_seed[:len(sub)]]))
        out["kpis"][key] = {"base": round(base, 2),
                            "less_tolerant": round(float(np.mean([s[key] for s in variants["less_tolerant"]])), 2),
                            "more_tolerant": round(float(np.mean([s[key] for s in variants["more_tolerant"]])), 2)}
    return out


def unservable_visitors(prep, personas, layout, results) -> List[Dict]:
    """Visitor types who come but can never sit down, because no seat in the layout allows what they come for
    (group work in a set-up without a group-work area, say). Their turn-aways are a layout rule, not a lack of seats."""
    from .schemas import TASKS
    from .engine.constants import TASK_IDX
    out = []
    arrived = np.mean(np.stack([r["p_arrived"] for r in results]), axis=0)
    seated = np.mean(np.stack([r["p_seated"] for r in results]), axis=0)
    M = prep.modules
    for i, p in enumerate(personas):
        if arrived[i] <= 0:
            continue
        steps = (p.activity_variants[0].sequence if p.activity_variants else p.activity_sequence) or []
        if not steps:
            continue
        task = steps[0].task
        if task not in TASK_IDX:
            continue
        allowed = bool(prep.allowed[TASK_IDX[task]].any())
        if not allowed and task == "group_work" and M is not None:
            allowed = any(M.desks[k] for k in M.idx)       # modular chairs that can become a desk allow it
        if seated[i] > 0.05 * arrived[i]:
            continue
        what = task.replace("_", " ")
        sizes = sorted(int(k) for k, v in (p.group_size_probs or {}).items() if v > 0)
        if not allowed:
            msg = (f"No seat allows {what}, so every '{p.name}' visitor is turned away (about {arrived[i]:.0f} a day). "
                   f"Allow {what} at some seats, or set this visitor type's demand to 0 for this set-up.")
        else:
            msg = (f"Almost no '{p.name}' visitor finds a seat (about {arrived[i]:.0f} a day): the seats that allow {what} "
                   f"are too few, too small for groups of {sizes[0]}–{sizes[-1]} or too loud for them.")
        out.append({"persona_id": p.persona_id, "name": p.name, "task": task, "visitors_per_day": round(float(arrived[i]), 1),
                    "seated_pct": round(100.0 * float(seated[i] / arrived[i]), 1), "message": msg})
    return out


def _result_key(layout, personas, params, staff, menu) -> str:
    import hashlib
    import json as _json
    h = hashlib.sha1()
    h.update(layout.model_dump_json().encode())
    for p in personas:
        h.update(p.model_dump_json().encode())
    h.update(params.model_dump_json().encode())
    h.update(_json.dumps(staff, sort_keys=True, default=str).encode())
    h.update((menu.model_dump_json() if menu is not None else "").encode())
    return h.hexdigest()


def _food_results(ctx: dict, results: List[Dict], personas: List[Persona], servers: Dict, prep) -> Dict:
    def mean(key):
        return np.nanmean(np.stack([r[key] for r in results]), axis=0)

    sold = mean("dish_sold")
    dp = mean("dish_persona")
    total = float(sold.sum()) or 1.0
    dishes = []
    for i, d in enumerate(ctx["dishes"]):
        dishes.append({
            "dish_id": d["dish_id"], "name": d["name"], "category": d["category"], "diet": d["diet"],
            "pork": bool(d.get("pork")), "price_student": d["prices"].get("student"), "counters": d["counters"],
            "sold": round(float(sold[i]), 1), "share_pct": round(100.0 * float(sold[i]) / total, 1),
            "by_persona": {p.persona_id: round(float(dp[j, i]), 1) for j, p in enumerate(personas)},
        })
    slots = {}
    for sl, n in ctx["slots"].items():
        fids = [sv["fid"] for sv in prep.servers if sv["kind"] == "food" and sv["slot"] == sl]
        srv = [servers[f] for f in fids if f in servers]
        slots[sl] = {
            "lines": n, "dishes": ctx["by_slot"].get(sl, []), "features": fids,
            "served": round(sum(s["served_people"] for s in srv), 1),
            "peak_queue": round(max([s["peak_queue"] for s in srv], default=0.0), 1),
            "utilization_lunch_pct": round(float(np.mean([s["utilization_lunch_pct"] for s in srv])) if srv else 0.0, 1),
        }
    dpp, dbuy, dnm, dleft, dwait = (mean(k) for k in ("diet_people", "diet_buy", "diet_nomatch", "diet_left", "diet_wait"))
    diets = []
    for i, dt in enumerate(menu_lib.DIET_TYPES):
        diets.append({
            "diet": dt, "label": menu_lib.DIET_LABELS[dt], "people": round(float(dpp[i]), 1),
            "bought_meal": round(float(dbuy[i]), 1), "no_match": round(float(dnm[i]), 1),
            "left_mensa": round(float(dleft[i]), 1),
            "no_match_pct": round(100.0 * float(dnm[i]) / float(dpp[i]), 1) if dpp[i] else 0.0,
            "mean_wait_min": None if math.isnan(dwait[i]) else round(float(dwait[i]), 1),
        })
    nr = mean("nomatch_reason")
    return {
        "date": ctx["date"], "weekday": ctx["weekday"],
        "dishes": sorted(dishes, key=lambda x: -x["sold"]),
        "slots": slots,
        "diets": diets,
        "no_match_reasons": {r: round(float(nr[i]), 1) for i, r in enumerate(NOMATCH_REASONS)},
        "revenue_eur": round(float(np.mean([r["revenue"] for r in results])), 2),
    }


def write_telemetry(run_dir: Path, layout_id: str, tel_rows) -> str:
    run_dir.mkdir(parents=True, exist_ok=True)
    try:
        import pyarrow as pa
        import pyarrow.parquet as pq

        cols = {c: [] for c in TELEMETRY_COLUMNS}
        for seed, tel in tel_rows:
            n = len(tel["minute"])
            cols["layout_id"].extend([layout_id] * n)
            cols["seed"].extend([seed] * n)
            for c in TELEMETRY_COLUMNS[2:]:
                cols[c].extend(tel[c])
        path = run_dir / "sim_telemetry.parquet"
        pq.write_table(pa.table(cols), path)
        return path.name
    except ImportError:
        path = run_dir / "sim_telemetry.csv.gz"
        with gzip.open(path, "wt", newline="") as fh:
            w = csv.writer(fh)
            w.writerow(TELEMETRY_COLUMNS)
            for seed, tel in tel_rows:
                for i in range(len(tel["minute"])):
                    w.writerow([layout_id, seed] + [tel[c][i] for c in TELEMETRY_COLUMNS[2:]])
        return path.name

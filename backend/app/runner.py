"""Multi-seed orchestration, KPI computation, heatmap aggregation, telemetry export."""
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

warnings.filterwarnings("ignore", message="Mean of empty slice")

from .acoustics import effective_gamma
from .engine import PERIODS, prepare, run_seed
from .schemas import ACTIVE_STATES, ALL_STATES, FLOW_STATES, Layout, Persona, SimulationParams
from .validation import validate_layout

TELEMETRY_COLUMNS = ["layout_id", "seed", "minute", "group_id", "persona_id", "group_size", "state",
                     "item_id", "local_db", "db_excess", "utility_score"]


def _stat(values) -> Dict:
    a = np.asarray(values, dtype=float)
    a = a[~np.isnan(a)]
    if len(a) == 0:
        return {"mean": None, "std": None, "ci95": None, "min": None, "max": None}
    sd = float(a.std(ddof=1)) if len(a) > 1 else 0.0
    return {
        "mean": round(float(a.mean()), 3),
        "std": round(sd, 3),
        "ci95": round(1.96 * sd / math.sqrt(len(a)), 3),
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
        "call_hours": sp[si["CALL"]].sum() / 60.0,
        "peak_lunch_throughput_per_h": peak,
        "lunch_covers": float(eat[lo:hi].sum()) if hi > lo else 0.0,
        "chairs_borrowed": float(res["chairs_moved"]),
        "groups_pulling_up_chairs": float(res["borrow_groups"]),
        "mean_room_db": float(op.mean()),
        "mean_lunch_room_db": float(lunch_db.mean()),
        "peak_room_db": float(op.max()),
        "mean_experienced_db": float(np.nanmean(res["exp_db"])) if np.isfinite(res["exp_db"]).any() else float("nan"),
        "seat_utilization_morning_pct": 100.0 * occ_seat[0] / cap_seat[0] if cap_seat[0] else float("nan"),
        "seat_utilization_lunch_pct": 100.0 * occ_seat[1] / cap_seat[1] if cap_seat[1] else float("nan"),
        **(_flow_kpis(res, arrived, lo, hi) if res["flow_enabled"] else {}),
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
        "served_by_rude_cashier_pct": 100.0 * res["p_rude"].sum() / max(1.0, float(res["meals_sold"] + res["snacks_sold"] + res["breakfasts_sold"])),
        "served_by_polite_cashier_pct": 100.0 * res["p_polite"].sum() / max(1.0, float(res["meals_sold"] + res["snacks_sold"] + res["breakfasts_sold"])),
    }


def circularity_pct(layout: Layout) -> float:
    if not layout.items:
        return 0.0
    return 100.0 * sum(1 for it in layout.items if it.properties.circular_repo_item) / len(layout.items)


def run_simulation(layout: Layout, personas: List[Persona], params: SimulationParams,
                   runs_dir: Optional[Path] = None, staff: Optional[list] = None) -> Dict:
    t0 = time.time()
    gamma_base = params.absorption_gamma if params.absorption_gamma is not None else layout.room.absorption_gamma
    baffles = params.ceiling_baffles if params.ceiling_baffles is not None else layout.room.ceiling_baffles
    gamma = effective_gamma(gamma_base, baffles)
    T = params.end_minute
    demand = params.demand_scale if params.demand_scale is not None else layout.demand_scale

    validation = validate_layout(layout)
    prep = prepare(layout, gamma, T)

    run_id = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S-") + uuid.uuid4().hex[:6]
    seeds = [params.base_seed + k for k in range(params.n_seeds)]
    results = []
    tel_rows = []
    playback = None
    for k, seed in enumerate(seeds):
        want_tel = params.telemetry == "all" or (params.telemetry == "first_seed" and k == 0)
        r = run_seed(prep, personas, seed, record_telemetry=want_tel, demand_scale=demand,
                     record_playback=params.playback and k == 0, staff=staff)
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

    def mean_of(key):
        return np.nanmean(np.stack([r[key] for r in results]), axis=0)

    # ------------------------------------------------------------ time series
    sp = mean_of("state_people")
    room = np.stack([r["room_db"] for r in results])
    minutes = list(range(T))
    timeseries = {
        "minutes": minutes,
        "states": {s: _r(sp[i], 2) for i, s in enumerate(ALL_STATES)
                   if s in ACTIVE_STATES or s == "SEARCHING" or (s in FLOW_STATES and prep.flow_enabled)},
        "by_persona": {p.persona_id: _r(v, 2) for p, v in zip(personas, mean_of("persona_people"))},
        "noise_exits_cum_by_persona": {p.persona_id: _r(np.cumsum(v), 2) for p, v in zip(personas, mean_of("noise_exit_t"))},
        "balks_cum_by_persona": {p.persona_id: _r(np.cumsum(v), 2) for p, v in zip(personas, mean_of("balk_t"))},
        "room_db_mean": _r(room.mean(axis=0), 2),
        "room_db_p10": _r(np.percentile(room, 10, axis=0), 2),
        "room_db_p90": _r(np.percentile(room, 90, axis=0), 2),
        "experienced_db_mean": _r(np.nanmean(np.stack([r["exp_db"] for r in results]), axis=0), 2),
    }

    # ------------------------------------------------------------ per-item heatmap data
    seat_min = mean_of("seat_min")
    cap_min = mean_of("cap_min")
    db_mean = mean_of("db_mean")
    with np.errstate(invalid="ignore", divide="ignore"):
        util = np.where(cap_min > 0, 100.0 * seat_min / cap_min, np.nan)
        item_exp = np.nanmean(np.stack([r["item_exp_db"] for r in results]), axis=0)
    noise_exits = mean_of("item_noise_exits")
    balk_desired = mean_of("item_balk_desired")
    over60 = mean_of("over60")
    groups = mean_of("item_groups")
    chairs_in = mean_of("item_chairs_in")
    active_periods = [k for k, (_, lo, hi) in enumerate(PERIODS) if lo < T]
    item_metrics = {}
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
        item_metrics[iid] = m

    # ------------------------------------------------------------ continuous acoustic field (Leq)
    srcE = mean_of("src_E_mean")
    g = prep.field.grid
    grid = {"x0": g["x0"], "y0": g["y0"], "cell": g["cell"], "nx": g["nx"], "ny": g["ny"], "layers": {}}
    for k in active_periods:
        grid["layers"][PERIODS[k][0]] = prep.field.grid_db(srcE[:, k])
    # traffic: people passing through each cell per hour (mean over seeds)
    trf = mean_of("traffic")
    inside = prep.field.grid["inside"]
    grid["traffic"] = {}
    for k in active_periods:
        hours = max(1e-9, (min(PERIODS[k][2], T) - PERIODS[k][1]) / 60.0)
        lay = np.where(inside, trf[k] / hours, np.nan)
        grid["traffic"][PERIODS[k][0]] = [[None if np.isnan(v) else round(float(v), 1) for v in row] for row in lay]

    # ------------------------------------------------------------ persona table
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

    # ------------------------------------------------------------ service points (queues)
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
                "kind": sv["kind"], "label": sv["label"], "offering": sv["offering"],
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

    return {
        "run_id": run_id,
        "servers": servers,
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
        "grid": grid,
        "validation": {k: v for k, v in validation.items() if k != "egress"},
        "telemetry_file": telemetry_file,
        "playback": playback,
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

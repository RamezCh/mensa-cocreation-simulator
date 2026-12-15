"""Calibrate the BHT Mensa noise model against a real sound measurement.

Input: data/bht_noise_measurements.csv, one row per reading (see docs/NOISE_MEASUREMENT.md):

    date,time,spot,dba,people,note
    2027-01-12,11:00,middle,58.4,,
    2027-01-12,12:15,middle,71.2,,peak lecture break
    2027-01-12,15:00,middle,44.0,empty,after closing

  time   clock time at the middle of the reading (HH:MM); the reading is a 1-5 minute average (Leq, dB(A))
  spot   where in the hall (several spots per time are averaged; the model's level is the hall average)
  people "empty" marks readings with (almost) nobody in the hall: these set the background level

Steps:
  1. background level (ambient_db) = average of the "empty" readings (kept at 45 dB if there are none)
  2. absorption_gamma (how quickly sound fades with distance; lower = louder hall) is tuned until the simulated
     hall level at the measured times matches the readings on average
  3. the visitors' noise limits are shifted until the share who leave because of noise matches the survey
     (6 of 22 answers name "too loud" as a reason to leave early)
  Steps 2 and 3 affect each other (people who stay make noise), so they are repeated twice.

Output: backend/app/data/calibration_bht_mensa.json, read by build_samples.py (room) and build_bht_personas.py
(noise limits). Then the two build scripts are run again so the app uses the calibrated values.

Run:  python scripts/calibrate_bht_noise.py [--seeds 4]
"""
from __future__ import annotations

import argparse
import csv
import json
import subprocess
import sys
from datetime import date
from pathlib import Path

import numpy as np

BACKEND = Path(__file__).resolve().parents[1]
ROOT = BACKEND.parent
sys.path.insert(0, str(BACKEND))
MEASURED = ROOT / "data" / "bht_noise_measurements.csv"
OUT = BACKEND / "app" / "data" / "calibration_bht_mensa.json"
SURVEY_NOISE_SHARE = 6 / 22 * 100      # % of survey answers naming "too loud" as a reason to leave early
WINDOW_MIN = 7                         # simulated level: average over +-7 minutes around the reading


def clock_to_min(t: str) -> int:
    h, m = t.strip().split(":")
    return (int(h) - 8) * 60 + int(m)  # minute 0 = 08:00


def read_measurements():
    rows = list(csv.DictReader(MEASURED.open(encoding="utf-8-sig")))
    if not rows:
        sys.exit(f"no readings in {MEASURED}")
    empty = [float(r["dba"]) for r in rows if r.get("people", "").strip().lower() == "empty"]
    by_time: dict[int, list[float]] = {}
    for r in rows:
        if r.get("people", "").strip().lower() == "empty":
            continue
        by_time.setdefault(clock_to_min(r["time"]), []).append(float(r["dba"]))
    # several spots at one time: energetic average (dB values are averaged as sound energy)
    points = {m: 10 * np.log10(np.mean(10 ** (np.array(v) / 10))) for m, v in sorted(by_time.items())}
    return points, (float(np.mean(empty)) if empty else None), len(rows)


def simulate(layout: dict, personas: list, gamma: float, seeds: int) -> dict:
    from app.runner import run_simulation
    from app.schemas import Layout, Persona, SimulationParams
    lay = Layout(**layout)
    params = SimulationParams(n_seeds=seeds, absorption_gamma=gamma, playback=False, telemetry="none")
    res = run_simulation(lay, [Persona(**p) for p in personas], params, None)
    return {"room_db": np.array(res["timeseries"]["room_db_mean"], dtype=float),
            "noise_exit_pct": res["kpis"]["noise_exit_rate_pct"]["mean"],
            "lunch_db": res["kpis"]["mean_lunch_room_db"]["mean"]}


def sim_at(room_db: np.ndarray, minute: int) -> float:
    lo, hi = max(0, minute - WINDOW_MIN), min(len(room_db), minute + WINDOW_MIN + 1)
    return float(np.mean(room_db[lo:hi])) if hi > lo else float("nan")


def personas_with_shift(shift: float) -> list:
    sys.path.insert(0, str(BACKEND / "scripts"))
    import importlib
    import build_bht_personas as b
    importlib.reload(b)
    return b.build(noise_shift=shift)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--seeds", type=int, default=4, help="simulated days per try (more = slower, steadier)")
    args = ap.parse_args()
    if not MEASURED.exists():
        sys.exit(f"{MEASURED} not found: see docs/NOISE_MEASUREMENT.md for how to measure and the file format")
    points, ambient, n = read_measurements()
    if not points:
        sys.exit("only 'empty' readings: measure with people in the hall too")
    layout = json.loads((BACKEND / "app" / "data" / "layouts" / "bht_mensa.json").read_text())
    if ambient is not None:
        layout["room"]["ambient_db"] = round(ambient, 1)
    print(f"{n} readings, {len(points)} times with people; background level: "
          f"{layout['room']['ambient_db']} dB{' (measured)' if ambient is not None else ' (default, no empty-hall reading)'}")

    def gap(gamma, shift):
        r = simulate(layout, personas_with_shift(shift), gamma, args.seeds)
        diffs = [sim_at(r["room_db"], m) - v for m, v in points.items()]
        return float(np.nanmean(diffs)), r

    def solve(f, lo, hi, target=0.0, increasing=True, steps=7):
        """bisection on a monotonic function (simulation noise makes it only roughly monotonic)."""
        for _ in range(steps):
            mid = (lo + hi) / 2
            v = f(mid)
            if (v > target) == increasing:
                hi = mid
            else:
                lo = mid
        return (lo + hi) / 2

    gamma, shift = 1.5, 0.0
    for rnd in range(2):
        # louder hall with smaller gamma: the gap (sim - measured) falls as gamma grows
        gamma = solve(lambda g: gap(g, shift)[0], 0.6, 3.5, increasing=False)
        # higher limits -> fewer noise exits
        shift = solve(lambda s: simulate(layout, personas_with_shift(s), gamma, args.seeds)["noise_exit_pct"],
                      -6.0, 12.0, target=SURVEY_NOISE_SHARE, increasing=False)
        print(f"round {rnd + 1}: absorption_gamma {gamma:.2f}, noise limits shifted by {shift:+.1f} dB")

    d, r = gap(gamma, shift)
    fit = [{"time": f"{8 + m // 60:02d}:{m % 60:02d}", "measured_db": round(v, 1),
            "simulated_db": round(sim_at(r["room_db"], m), 1)} for m, v in points.items()]
    cal = {"calibrated_on": date.today().isoformat(), "source": MEASURED.name, "readings": n,
           "ambient_db": layout["room"]["ambient_db"], "absorption_gamma": round(gamma, 2),
           "noise_limit_shift_db": round(shift, 1),
           "target_noise_exit_pct": round(SURVEY_NOISE_SHARE, 1),
           "result": {"mean_gap_db": round(d, 2), "noise_exit_pct": round(r["noise_exit_pct"], 1),
                      "mean_lunch_room_db": round(r["lunch_db"], 1), "fit": fit}}
    OUT.write_text(json.dumps(cal, indent=2))
    print(json.dumps(cal, indent=2))
    for script in ("build_bht_personas.py", "build_samples.py"):
        subprocess.run([sys.executable, str(BACKEND / "scripts" / script)], check=True, cwd=BACKEND,
                       stdout=subprocess.DEVNULL)
    print(f"written {OUT.name}; BHT Mensa layout and visitors rebuilt with the calibrated values")


if __name__ == "__main__":
    main()

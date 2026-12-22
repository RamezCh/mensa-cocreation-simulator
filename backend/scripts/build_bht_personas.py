"""Visitors of the BHT Mensa, built from the BHT Mensa student survey (data/bht_mensa_survey.csv).

How visitors split between the types follows the number of answers in each type (each person counted once:
with 2-10 answers per type, weighting the split by visit frequency let two staff answers take a third of all
visits). Inside a type, answers are weighted by how often that person visits (days per week / 5), so a person
who eats there every day counts more than one who comes once a month. Answers are split into
four visitor types: people who stay to study or work in a group after eating, and lunch-only Bachelor
students, Master students and staff. All numbers below come from the answers of the people in each type;
what the survey does not ask is noted as an assumption.

Run:  python scripts/build_bht_personas.py   (writes app/data/personas_bht_mensa.json)
"""
from __future__ import annotations

import csv
import json
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SURVEY = ROOT / "data" / "bht_mensa_survey.csv"
DATA = Path(__file__).resolve().parents[1] / "app" / "data"
OUT = DATA / "personas_bht_mensa.json"

# Visitor numbers are not in the survey: keep the same number of visitors a day as the old Mensa personas
# (so results stay comparable with earlier runs); the survey only decides how they split into types.
DEMAND_SCALE = 3.6   # demand_scale of the BHT Mensa layout

# minute 0 = 08:00
WINDOWS = {"10:00 – 11:00": (120, 180), "11:00 – 11:45": (180, 225), "11:45 – 12:30": (225, 270),
           "12:30 – 13:30": (270, 330), "After 13:30": (330, 390)}
VISITS_PER_WEEK = {"4–5 days per week": 4.5, "3 days per week": 3, "2 days per week": 2, "1 day per week": 1,
                   "Every 2–3 weeks": 0.4, "About once a month": 0.25,
                   "Never / Almost never (less than once a month)": 0.1}
GROUP = {"Alone": {1: 1.0}, "In a pair": {2: 1.0}, "In a small group (3–4 people)": {3: 0.5, 4: 0.5},
         "In a large group (5 or more)": {5: 0.6, 6: 0.4}}
MINUTES = {"Under 20 min": 15, "20–40 min": 30, "40–60 min": 50, "Over 60 min": 75}
WAIT = {"I'd leave right away": 0.5, "1-3 min": 2, "3-5 min": 4, "5-10 min": 7.5, "Over 10 min": 12}
TOPUP = {"Never, I always top up in advance": 0.0, "Rarely (less than 1 in 5 visits)": 0.1,
         "Every 3–4 visits": 0.3, "Every 2nd visit": 0.5}
SEAT = {"A quiet area at the back": "quiet_back", "Along a wall or window": "by_the_wall",
        "Anywhere, it doesn't matter": "anywhere", "Close to the food counters": "near_food",
        "Near the exit": "near_exit", "Near the entrance": "near_entrance"}
# noise sensitivity 1 (not at all) .. 5 (very): the level at which a visit gets uncomfortable. The scale is not
# in dB; the base values (around the old Mensa personas' 71-75 dB) are an assumption, shifted so that as many people
# leave because of noise as say so in the survey (6 of 22, 27 %).
NOISE_DB_BASE = {1: 79, 2: 77, 3: 75, 4: 73, 5: 71}
# Until the hall is measured: +5 dB, which gives 27 % noise exits with the assumed loudness of the hall (22 Dec 2026;
# +0 dB gives 50 %, +4 dB 31 %, +6 dB 21 %).
SURVEY_SHIFT_DB = 5.0
# a real sound measurement replaces it (scripts/calibrate_bht_noise.py writes the shift)
CALIBRATION = DATA / "calibration_bht_mensa.json"


def calibrated_shift() -> float:
    return json.loads(CALIBRATION.read_text()).get("noise_limit_shift_db", 0.0) if CALIBRATION.exists() else SURVEY_SHIFT_DB

TYPES = {
    "P_BHT_WORK": ("Student – lunch, then study or group work", "Student", "#4C78A8", "student"),
    "P_BHT_BACHELOR": ("Bachelor student – lunch with friends", "Bachelor student", "#F58518", "student"),
    "P_BHT_MASTER": ("Master student – lunch", "Master student", "#54A24B", "student"),
    "P_BHT_STAFF": ("Staff / faculty – lunch break", "Staff", "#B279A2", "staff"),
}


def col(head, start):
    return next(i for i, h in enumerate(head) if h.strip().startswith(start))


def picks(cell):
    return [x.strip() for x in cell.split(";") if x.strip()]


def wavg(pairs, default):
    tw = sum(w for _, w in pairs)
    return sum(v * w for v, w in pairs) / tw if tw else default


def norm(d):
    t = sum(d.values())
    return {k: round(v / t, 3) for k, v in sorted(d.items(), key=lambda kv: -kv[1])} if t else {}


def diet_of(sel):
    s = set(sel)
    if "Vegan" in s:
        return "vegan"
    if "Halal or kosher only" in s:          # halal + vegetarian: eats halal meat or vegetarian
        return "halal_kosher"
    if "Vegetarian" in s:
        return "vegetarian"
    if "Anything except pork" in s:
        return "no_pork"
    return "anything"


def build(noise_shift: float | None = None) -> list:
    shift = calibrated_shift() if noise_shift is None else noise_shift
    NOISE_DB = {k: v + shift for k, v in NOISE_DB_BASE.items()}
    rows = list(csv.reader(SURVEY.open(encoding="utf-8-sig")))
    h, rows = rows[0], [r + [""] * (len(rows[0]) - len(r)) for r in rows[1:]]
    c = {k: col(h, s) for k, s in {
        "role": "What is your primary role", "freq": "How often do you usually visit", "arrive": "When do you usually arrive",
        "group": "How do you most often arrive", "items": "What do you usually get", "diet": "Do you follow any dietary",
        "matters": "What matters most", "maxpay": "What is the most you would pay", "nomatch": "If nothing on today",
        "topup": "How often do you run out", "cash": "Do you usually carry banknotes", "queue": "How long would you wait",
        "seat": "How long would you look", "where": "Where do you prefer", "noise": "How sensitive", "leave": "What most often makes"}.items()}
    act = {k: next(i for i, x in enumerate(h) if f"[{k}" in x) for k in ("Eating", "Studying", "Group work", "Coffee", "Phone")}

    seg = defaultdict(list)
    for r in rows:
        w = VISITS_PER_WEEK.get(r[c["freq"]].strip(), 1.0) / 5
        works = r[act["Studying"]] in MINUTES or r[act["Group work"]] in MINUTES
        role = r[c["role"]]
        key = "P_BHT_WORK" if works else ("P_BHT_STAFF" if role.startswith("Staff") else
                                           "P_BHT_MASTER" if role.startswith("Master") else "P_BHT_BACHELOR")
        seg[key].append((r, w))

    # the old personas' visitors a day (groups x mean group size x demand scale) stay the same in total
    old = json.loads((DATA / "personas.json").read_text())
    old_people = sum(p["daily_group_count_mean"] * sum(int(k) * v for k, v in p["group_size_probs"].items())
                     for p in old) * DEMAND_SCALE
    total_n = sum(len(rs) for rs in seg.values())

    out = []
    for pid, (name, cat, colour, price) in TYPES.items():
        rs = seg.get(pid, [])
        if not rs:
            continue
        sw = sum(w for _, w in rs)
        # arrival: each person's picks share their weight
        win = defaultdict(float)
        for r, w in rs:
            ps = [p for p in picks(r[c["arrive"]]) if p in WINDOWS] or ["11:45 – 12:30"]
            for p in ps:
                win[WINDOWS[p]] += w / len(ps)
        sizes = defaultdict(float)
        for r, w in rs:
            for k, v in GROUP.get(r[c["group"]].strip(), {1: 1.0}).items():
                sizes[k] += w * v
        sizes = norm(sizes)
        mean_size = sum(k * v for k, v in sizes.items())
        people = old_people * len(rs) / total_n
        groups = people / mean_size / DEMAND_SCALE

        def share(colname, value):
            return sum(w for r, w in rs if value in picks(r[c[colname]])) / sw

        def minutes(k, default):
            vals = [(MINUTES[r[act[k]]], w) for r, w in rs if r[act[k]] in MINUTES]
            return wavg(vals, default), sum(w for r, w in rs if r[act[k]] in MINUTES) / sw

        eat, _ = minutes("Eating", 25)
        soc, soc_p = minutes("Coffee", 20)
        study, study_p = minutes("Studying", 50)
        team, team_p = minutes("Group work", 40)
        call, call_p = minutes("Phone", 15)
        seq = [{"task": "eat", "dwell_mean_min": round(eat), "dwell_std_min": round(eat / 3), "probability": 1.0}]
        if soc_p:
            seq.append({"task": "socialize", "dwell_mean_min": round(soc), "dwell_std_min": round(soc / 3),
                        "probability": round(soc_p, 2), "purchase": "snack" if share("items", "Hot Drink") > 0.2 else "none"})
        for task, m, p in (("solo_study", study, study_p), ("group_work", team, team_p), ("call", call, call_p)):
            if p:
                seq.append({"task": task, "dwell_mean_min": round(m), "dwell_std_min": round(m / 3),
                            "probability": round(p, 2), "purchase": "none"})

        diets = defaultdict(float)
        for r, w in rs:
            diets[diet_of(picks(r[c["diet"]]))] += w
        seats = defaultdict(float)
        for r, w in rs:
            ps = [SEAT[p] for p in picks(r[c["where"]]) if p in SEAT] or ["anywhere"]
            for p in ps:
                seats[p] += w / len(ps)
        healthy, filling, low_price = share("matters", "Healthy / light meal"), share("matters", "Filling portion"), share("matters", "Low price")
        sweet = (share("items", "Cake") + share("items", "Yoghurt")) / 2
        out.append({
            "persona_id": pid, "name": name, "category": cat, "color": colour,
            "daily_group_count_mean": round(groups, 1),
            "arrival_windows": [{"start_min": a, "end_min": b, "weight": round(v / sw, 3)} for (a, b), v in sorted(win.items())],
            "group_size_probs": {str(k): v for k, v in sorted(sizes.items())},
            "activity_sequence": seq,
            "noise_limit_db": round(wavg([(NOISE_DB.get(int(r[c["noise"]] or 3), 70), w) for r, w in rs], 70), 1),
            "needs_power": pid == "P_BHT_WORK" and share("leave", "No power outlet") > 0,
            "needs_writable_surface": pid == "P_BHT_WORK",
            "balk_patience_min": max(1, round(wavg([(WAIT.get(r[c["seat"]].strip(), 3), w) for r, w in rs], 3))),
            "queue_patience_min": round(wavg([(WAIT.get(r[c["queue"]].strip(), 4), w) for r, w in rs], 4), 1),
            "stress_patience_min": 15 if pid == "P_BHT_WORK" else 10,   # long stays take more (as in the TU hub)
            # people who stay to work recover from a few loud minutes (as in the TU hub personas, assumption)
            "stress_recovery_per_min": 0.5 if pid == "P_BHT_WORK" else 0.0,
            "station_probs": {"soup": round(share("items", "Soup"), 2), "salad": round(share("items", "Salad bowl"), 2),
                              "coffee": round(share("items", "Hot Drink"), 2), "yoghurt": round(share("items", "Yoghurt"), 2),
                              "cake": round(share("items", "Cake"), 2), "dessert": 0.0, "fruit": 0.05,
                              "water": round(max(0.1, share("items", "Soda drinks")), 2)},
            "soup_prob": round(share("items", "Soup"), 2),
            "own_food_prob": round(share("items", "Nothing, I bring my own food"), 2),
            "has_cash_prob": round(sum(w for r, w in rs if r[c["cash"]].strip() == "Yes") / sw, 2),
            "forget_topup_prob": round(wavg([(TOPUP.get(r[c["topup"]].strip(), 0.1), w) for r, w in rs], 0.1), 2),
            "balance_mean_eur": 15.0 if price == "staff" else 8.0,   # not asked (assumption)
            "price_group": price,
            "diet_mix": norm(diets),
            "max_spend_eur": round(wavg([(float(r[c["maxpay"]]), w) for r, w in rs if r[c["maxpay"]].strip()], 5), 1),
            "price_sensitivity": round(0.1 + 0.5 * low_price, 2),
            "taste": {"junk": 0.4, "pasta": 0.3, "sweet": round(sweet, 2), "asian": 0.3,
                      "hearty": round(0.1 + 0.6 * filling, 2), "healthy": round(0.1 + 0.6 * healthy, 2), "meat": 0.4},
            "no_match_leave_prob": round(sum(w for r, w in rs if r[c["nomatch"]].strip() == "Eat somewhere else") / sw, 2),
            "seat_preferences": norm(seats),
            "survey_answers": len(rs),
        })
    return out


def main():
    out = build()
    OUT.write_text(json.dumps(out, indent=2, ensure_ascii=False))
    print(f"noise limits shifted by {calibrated_shift():+.1f} dB" + (" (from the sound measurement)" if CALIBRATION.exists() else " (fitted to the survey; no measurement yet)"))
    for p in out:
        print(f'{p["persona_id"]:16} {p["survey_answers"]:2} answers  {p["daily_group_count_mean"]:5} groups/day  '
              f'sizes {p["group_size_probs"]}  diet {p["diet_mix"]}')


if __name__ == "__main__":
    main()

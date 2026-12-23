import json
import math
from pathlib import Path

import numpy as np
import pytest
from fastapi.testclient import TestClient

from app import geometry as G
from app.acoustics import AcousticField
from app.engine import prepare, run_seed
from app.main import app
from app.schemas import Layout, Persona, SimulationParams
from app.validation import validate_layout

DATA = Path(__file__).resolve().parents[1] / "app" / "data"
PERSONAS = [Persona(**p) for p in json.loads((DATA / "personas.json").read_text())]


FIXTURES = Path(__file__).resolve().parent / "fixtures"   # concept halls kept for engine tests only, not in the app


def load(lid):
    p = DATA / "layouts" / f"{lid}.json"
    return Layout(**json.loads((p if p.exists() else FIXTURES / f"{lid}.json").read_text()))


def tiny_layout(items, features=None):
    return Layout(**{
        "layout_id": "t",
        "room": {"vertices_m": [[0, 0], [10, 0], [10, 6], [0, 6]],
                 "features": features if features is not None else [
                     {"id": "D1", "type": "entry_door", "x": 0, "y": 3, "width_m": 2.0},
                     {"id": "P1", "type": "power_outlet", "x": 5, "y": 0}]},
        "items": items})


def table(iid, x, y, w=1.6, d=0.8, h=0.75, **props):
    return {"id": iid, "x_m": x, "y_m": y, "dimensions_m": {"width": w, "depth": d, "height": h},
            "properties": props, "modes": [{"name": "m", "active_min": [0, 600], "seat_capacity": 4,
                                            "allowed_tasks": ["eat", "solo_study"]}]}


def test_rect_rotation_and_overlap():
    a = G.rect_corners(0, 0, 2, 1, 90)
    assert np.allclose(sorted(a[:, 0]), [-0.5, -0.5, 0.5, 0.5])
    assert G.convex_overlap(G.rect_corners(0, 0, 2, 2, 0), G.rect_corners(1, 1, 2, 2, 45))
    assert not G.convex_overlap(G.rect_corners(0, 0, 2, 2, 0), G.rect_corners(2, 0, 2, 2, 0))


def test_l_shape_inside():
    room = np.array([[0, 0], [20, 0], [20, 7], [10, 7], [10, 15], [0, 15]], float)
    assert G.polygon_inside_polygon(G.rect_corners(5, 10, 2, 1, 0), room)
    assert not G.polygon_inside_polygon(G.rect_corners(15, 10, 2, 1, 0), room)


def test_samples_validate_clean():
    for lid in ("baseline_grid", "zoned_hub"):
        v = validate_layout(load(lid))
        assert v["n_errors"] == 0, v["issues"]


def test_collision_and_power_flags():
    lay = tiny_layout([table("a", 5, 3, has_power=True), table("b", 5.5, 3), table("c", 8.5, 5, has_power=True)])
    codes = {(i["code"], tuple(i["item_ids"])) for i in validate_layout(lay)["issues"]}
    assert ("COLLISION", ("a", "b")) in codes
    assert ("POWER_UNREACHABLE", ("c",)) in codes


def test_daisy_chain_powers_item():
    lay = tiny_layout([table("a", 5, 1, has_power=True), table("b", 5, 3.5, has_power=True, daisy_chain=True)])
    assert "b" in validate_layout(lay)["powered_item_ids"]


def test_no_escape_route_check():
    # we have no fire-escape data for the rooms, so the layout check does not judge escape routes
    items = [table(f"w{k}", 4, 0.5 + k, w=0.4, d=1.0, h=1.8) for k in range(6)]
    for it in items:
        it["modes"] = []
    items.append(table("far", 8, 3))
    v = validate_layout(tiny_layout(items))
    assert "egress" not in v and not any(i["code"].startswith("EGRESS") for i in v["issues"])


def test_distance_decay_and_barrier():
    items = [table("s", 2, 3), table("l", 8, 3)]
    base = AcousticField(tiny_layout(items), gamma=1.5)
    expect = 10 * 1.5 * np.log10(6.0)
    assert np.isclose(-10 * np.log10(base.coef[0, 1]), expect)
    items.append({"id": "div", "x_m": 5, "y_m": 3, "rotation_deg": 90,
                  "dimensions_m": {"width": 2.0, "depth": 0.4, "height": 1.85},
                  "properties": {"acoustic_loss_db": 10.0}, "modes": []})
    shielded = AcousticField(tiny_layout(items), gamma=1.5)
    assert np.isclose(-10 * np.log10(shielded.coef[0, 1]), expect + 10.0)
    items[-1]["dimensions_m"]["height"] = 0.75
    low = AcousticField(tiny_layout(items), gamma=1.5)
    assert np.isclose(-10 * np.log10(low.coef[0, 1]), expect)


def test_engine_is_deterministic_and_conserves_people():
    prep = prepare(load("baseline_grid"), 1.5, 390)
    a = run_seed(prep, PERSONAS, 7)
    b = run_seed(prep, PERSONAS, 7)
    assert np.array_equal(a["state_people"], b["state_people"])
    assert a["p_arrived"].sum() > 0
    assert (a["p_balked"] + a["p_seated"] <= a["p_arrived"] + 1e-9).all()


def test_zoning_protects_quiet_studiers():
    pid = [p.persona_id for p in PERSONAS].index("P_MASTER_STUDY")
    base = run_seed(prepare(load("baseline_grid"), 1.5, 390), PERSONAS, 3)
    hub = run_seed(prepare(load("zoned_hub"), 1.5, 390), PERSONAS, 3)
    assert hub["p_noise"][pid] < base["p_noise"][pid]


def test_api_roundtrip(tmp_path):
    c = TestClient(app)
    assert c.get("/api/health").json()["ok"]
    ids = [l["layout_id"] for l in c.get("/api/layouts").json()]
    assert {"tu_mensa", "bht_mensa"} <= set(ids)
    assert not {"baseline_grid", "zoned_hub"} & set(ids)    # only TU and BHT layouts are offered in the app
    lay = load("baseline_grid").model_dump(mode="json")
    r = c.post("/api/simulate", json={"layout": lay, "params": {"n_seeds": 2, "telemetry": "none"}, "save_run": False})
    assert r.status_code == 200, r.text
    body = r.json()
    for key in ("balking_rate_pct", "noise_exit_rate_pct", "study_cocreation_hours",
                "peak_lunch_throughput_per_h", "circularity_pct"):
        assert body["kpis"][key]["mean"] is not None
    assert len(body["timeseries"]["minutes"]) == 390
    assert set(body["items"]) == {it["id"] for it in lay["items"]}


def test_bht_layout_valid_and_flow_runs():
    lay = load("bht_mensa")
    assert validate_layout(lay)["n_errors"] == 0
    prep = prepare(lay, 1.5, 390)
    assert prep.flow_enabled and len(prep.servers) == 6 + 3 + 1 + 10 + 6
    r = run_seed(prep, PERSONAS, 5, demand_scale=lay.demand_scale)
    assert r["meals_sold"] > 0 and r["s_served"].sum() > 0
    assert np.isfinite(r["wait_meal_mean"]) and r["wait_meal_mean"] >= 1
    kinds = [s["kind"] for s in prep.servers]
    food = sum(r["s_served"][i] for i, k in enumerate(kinds) if k == "food")
    assert food == pytest.approx(r["meals_sold"], abs=1e-9) or food >= r["meals_sold"]


def test_more_cashiers_shorten_waits():
    lay = load("bht_mensa")
    raw = lay.model_dump(mode="json")
    few = json.loads(json.dumps(raw))
    few["room"]["features"] = [f for f in few["room"]["features"] if f["id"] not in ("K2", "K3")]
    w3 = np.mean([run_seed(prepare(lay, 1.5, 390), PERSONAS, s, demand_scale=1.0)["wait_meal_mean"] for s in range(3)])
    w1 = np.mean([run_seed(prepare(Layout(**few), 1.5, 390), PERSONAS, s, demand_scale=1.0)["wait_meal_mean"] for s in range(3)])
    assert w1 > w3


def test_round_table_collision_uses_circle():
    a = table("a", 3, 3, w=1.2, d=1.2)
    a["shape"] = "circle"
    b = table("b", 4.05, 3.95, w=0.6, d=0.6)
    codes = [i["code"] for i in validate_layout(tiny_layout([a, b]))["issues"]]
    assert "COLLISION" not in codes


def test_tu_real_layout_valid_and_runs():
    lay = load("tu_mensa")
    v = validate_layout(lay)
    assert v["n_errors"] == 0, v["issues"]
    prep = prepare(lay, 1.5, 390)
    assert prep.flow_enabled
    r = run_seed(prep, PERSONAS, 2)
    # co-working: no food counters, people buy at the coffee and snack machines and pay there
    assert r["meals_sold"] == 0 and r["snacks_sold"] > 0 and r["revenue"] > 0
    assert all(n > 0 for n in r["s_served"])
    kinds = [f.type for f in lay.room.features]
    doors = [f for f in lay.room.features if f.type == "entry_door"]
    assert len(doors) == 5 and [f.id for f in doors if f.role != "internal"] == ["D1"] and kinds.count("stairs") == 1
    assert kinds.count("wall") >= 8
    assert kinds.count("cashier_lane") == 0 and kinds.count("food_line") == 0 and kinds.count("tray_station") == 0
    machines = {f.station_kind for f in lay.room.features if f.type == "station"}
    assert machines == {"water", "coffee", "vending"}
    assert any(f.type == "curtain" and "counter" in f.label for f in lay.room.features)  # the steel counter stays
    area = 0.5 * abs(sum(x0 * y1 - x1 * y0 for (x0, y0), (x1, y1) in
                         zip(lay.room.vertices_m, lay.room.vertices_m[1:] + lay.room.vertices_m[:1])))
    assert 148 < area < 160  # indoors ~114 m2 (as on the architect's plan) + the stair landing outside ~40 m2
    small = [it for it in lay.items if it.properties.joinable]
    assert len(small) == 24 and all(it.chairs_one_side and it.modes[0].seat_capacity == 2 for it in small)
    assert sum(m.seat_capacity for it in small for m in it.modes[:1]) == 48
    assert sum(it.label == "Lounge sofa" for it in lay.items) == 1  # lounge behind the old counter


def test_tu_follows_the_architects_empty_plan():
    from app.engine import nav_codes, nav_grid
    from app.geometry import points_in_polygon
    lay = load("tu_empty")
    poly = np.array(lay.room.vertices_m)
    inside = lambda xs, ys: points_in_polygon(np.array(xs, dtype=float), np.array(ys, dtype=float), poly)
    # store room, area behind the counter and the glass vestibule are inside the room; the stairs outside the door
    assert inside([8.0, 5.0, 12.2, 2.87, 2.0], [10.0, 7.0, 6.7, 8.4, 12.0]).all()
    assert not inside([5.5, 14.0], [10.0, 6.0]).any()
    f = {x.id: x for x in lay.room.features}
    assert f["D1"].role == "both" and abs(f["D1"].x - 12.66) < 0.01
    assert all(f[d].role == "internal" and f[d].swing for d in ("D2", "D3", "D4", "D5"))
    assert not any(x.type == "zone" and "errace" in (x.label or "") for x in lay.room.features)
    # the storage doors are staff only (closed for visitors): with them closed the storage room is cut off
    assert f["D4"].staff_only and f["D5"].staff_only
    closed = nav_codes(nav_grid(lay))
    cell_c = lambda x, y: closed[int((y - nav_grid(lay)["y0"]) / 0.2), int((x - nav_grid(lay)["x0"]) / 0.2)]
    assert cell_c(f["D5"].x, f["D5"].y) == 0 and cell_c(f["D4"].x, f["D4"].y) == 0
    # the plan itself has the openings: opened, both doors lead into the storage room
    for d in ("D4", "D5"):
        f[d].staff_only = False
    g = nav_grid(lay)
    code = nav_codes(g)
    cell = lambda x, y: code[int((y - g["y0"]) / g["cell"]), int((x - g["x0"]) / g["cell"])]
    st = f["ST1"]
    assert cell(st.x, st.y) == 3 and cell(st.landing_x, st.landing_y) == 1
    # walls block, door gaps let people through: store room reachable through both doors, not through a wall
    assert cell(10.5, 9.0) == 0, "a wall blocks like the outer wall"
    assert cell(f["D5"].x, f["D5"].y) in (1, 2) and cell(f["D4"].x, f["D4"].y) in (1, 2), "door gaps are walkable"
    from app.engine import NavRouter
    r = NavRouter(g)
    path = r.route((8.0, 10.5), (11.5, 9.8))
    cross = [p[1] + (q[1] - p[1]) * (10.5 - p[0]) / (q[0] - p[0]) for p, q in zip(path, path[1:]) if (p[0] - 10.5) * (q[0] - 10.5) < 0]
    assert cross and all(9.39 <= y <= 10.27 for y in cross), path
    assert not [it for it in load("tu_mensa").items if "errace" in (it.label or "")]


def test_tu_presets_empty_hackathon_mensa():
    from fastapi.testclient import TestClient
    from app.main import app
    c = TestClient(app)
    seats = {}
    presets = (("tu_empty", "empty"), ("tu_hackathon", "hackathon"), ("tu_mensa", "mensa"),
               ("tu_quiet_active", "quiet_active"), ("tu_live_music", "live_music"), ("tu_collab_work", "collab_work"),
               ("tu_games", "games"), ("tu_talks", "talks"))
    for lid, preset in presets:
        p = DATA / "layouts" / f"{lid}.json"
        raw = json.loads((p if p.exists() else FIXTURES / f"{lid}.json").read_text())
        assert raw["preset_group"] == "tu" and raw["preset"] == preset
        assert raw["room"]["vertices_m"] == json.loads((DATA / "layouts" / "tu_mensa.json").read_text())["room"]["vertices_m"]
        r = c.post("/api/simulate", json={"layout": raw, "params": {"n_seeds": 2}, "save_run": False})
        assert r.status_code == 200, r.text
        d = r.json()["dashboard"]
        seats[preset] = d["seats"]
        for key in ("capacity_peak_pct", "seat_availability_pct", "comfort_score", "space_utilization_pct",
                    "wait_min", "turned_away_pct"):
            assert d[key]["status"] in ("good", "ok", "poor")
        assert d["stairs"] is not None and len(d["hourly"]) == 7 and d["advice"]
    assert seats["empty"] == 0 and seats["hackathon"] > 0 and seats["mensa"] > seats["hackathon"]
    hk = json.loads((FIXTURES / "tu_hackathon.json").read_text())   # test fixture (no longer offered in the app)
    assert any(z["kind"] == "loud" for z in hk["zone_presets"]) and any(z["kind"] == "calm" for z in hk["zone_presets"])


def test_shared_stairs_queue_in_both_directions():
    lay = load("tu_mensa")
    prep = prepare(lay, 1.5, 390)
    assert prep.stairs and prep.stairs[0]["ent"] and prep.stairs[0]["ext"]
    calm = run_seed(prep, PERSONAS, 5, demand_scale=1.0)
    busy = run_seed(prep, PERSONAS, 5, demand_scale=3.0, record_playback=True)
    climb = prep.stairs[0]["climb"]
    for r in (calm, busy):
        n = r["stair_up_people"] + r["stair_down_people"]
        assert n > 0 and (r["stair_up_wait"] + r["stair_down_wait"]) / n >= climb - 1e-9
    assert busy["stair_wait_t"].max() > calm["stair_wait_t"].max()
    assert any(any(w[0][1] > 0 for w in [m]) for m in busy["playback"]["stair_wait"])


def test_calm_zone_blocks_calls_and_quietens_speech():
    from app.engine import TASK_IDX, item_zones, ZONE_CALM
    raw = json.loads((DATA / "layouts" / "tu_mensa.json").read_text())
    z = next(z for z in raw["zone_presets"] if z["id"] == "Z_CALM_WINDOW")
    raw["room"]["features"].append({"id": z["id"], "type": "zone", "zone_kind": "calm", "label": z["label"],
                                    "x": z["x"], "y": z["y"], "width_m": z["width_m"], "depth_m": z["depth_m"]})
    lay = Layout(**raw)
    zk = item_zones(lay)
    calm = np.where(zk == ZONE_CALM)[0]
    assert len(calm) == sum(1 for it in lay.items if it.y_m < 2.4)
    prep = prepare(lay, 1.5, 390)
    for task in ("call", "socialize", "group_work"):
        assert not prep.allowed[TASK_IDX[task], calm, :].any()
    assert prep.allowed[TASK_IDX["solo_study"], calm, :].any()


def test_parties_push_small_tables_together():
    from app.engine import join_neighbours, chair_spots
    lay = load("tu_mensa")
    adj = join_neighbours(lay.items)
    small = [i for i, it in enumerate(lay.items) if it.properties.joinable]
    assert all(adj[i] for i in small) and not any(adj[i] for i, it in enumerate(lay.items) if not it.properties.joinable)
    it = lay.items[small[0]]
    assert all(y < it.y_m for _, y in chair_spots(it, 2))
    prep = prepare(lay, 1.5, 390)
    r = run_seed(prep, PERSONAS, 3, demand_scale=lay.demand_scale, record_playback=True)
    assert r["join_groups"] > 5 and r["join_tables"] >= 2 * r["join_groups"]
    joins = r["playback"]["table_joins"]
    assert joins and all(t1 > t0 and len(its) >= 2 for t0, t1, _, *its in joins)
    busy = {}
    for t0, t1, _, *its in joins:
        for i in its:
            assert all(t1 <= a or b <= t0 for a, b in busy.get(i, [])), "a table was joined twice at once"
            busy.setdefault(i, []).append((t0, t1))


def test_persona_sets_roundtrip():
    c = TestClient(app)
    ps = c.get("/api/personas").json()
    assert c.put("/api/persona-sets/test_set_xyz", json=ps).status_code == 200
    assert any(s["name"] == "test_set_xyz" for s in c.get("/api/persona-sets").json())
    assert len(c.get("/api/persona-sets/test_set_xyz").json()) == len(ps)
    assert c.delete("/api/persona-sets/test_set_xyz").status_code == 200


def test_new_personas_cover_university_roles():
    cats = {p.category for p in PERSONAS}
    assert {"Bachelor student", "Master student", "PhD", "Staff", "Professor", "External"} <= cats


def test_croissants_before_eleven_hot_food_after():
    lay = load("bht_mensa")
    prep = prepare(lay, 1.5, 390)
    r = run_seed(prep, PERSONAS, 4, demand_scale=lay.demand_scale)
    assert r["breakfasts_sold"] > 0 and r["meals_sold"] > 0
    kinds = [(s["kind"], s.get("station_kind")) for s in prep.servers]
    bakery = [i for i, k in enumerate(kinds) if k == ("station", "bakery")]
    food = [i for i, k in enumerate(kinds) if k[0] == "food"]
    assert r["s_busy"][bakery][:, :180].sum() > 0 and r["s_busy"][bakery][:, 180:].sum() == 0
    assert r["s_busy"][food][:, :180].sum() == 0 and r["s_busy"][food][:, 180:].sum() > 0


def test_playback_frames_are_consistent():
    lay = load("bht_mensa")
    prep = prepare(lay, 1.5, 390)
    r = run_seed(prep, PERSONAS, 1, demand_scale=lay.demand_scale, record_playback=True)
    pb = r["playback"]
    assert len(pb["frames"]) == 390 and len(pb["item_db"]) == 390
    assert pb["entrances"] and pb["exits"]
    peak = max(len(f) // 6 for f in pb["frames"])
    assert peak > 10
    for f in pb["frames"][::30]:
        assert len(f) % 6 == 0
        for k in range(0, len(f), 6):
            gi, st, x, y, item, seat0 = f[k:k + 6]
            assert 0 <= gi < len(pb["groups"])
            assert item >= 0 or (0 <= x <= 360 and 0 <= y <= 254)


def test_flow_order_tray_food_cashier_cutlery():
    lay = load("bht_mensa")
    prep = prepare(lay, 1.5, 390)
    r = run_seed(prep, PERSONAS, 6, demand_scale=lay.demand_scale)
    served = {}
    for i, sv in enumerate(prep.servers):
        key = sv["station_kind"] if sv["kind"] == "station" else sv["kind"]
        served[key] = served.get(key, 0) + r["s_served"][i]
    full_trays = r["meals_sold"] + r["breakfasts_sold"]
    assert served["tray"] >= full_trays
    assert served["food"] >= r["meals_sold"]
    assert served["cutlery"] >= full_trays
    assert served["return"] > 0.8 * full_trays


def test_traffic_heatmap_and_live_noise_grid():
    lay = load("bht_mensa")
    prep = prepare(lay, 1.5, 390)
    a = run_seed(prep, PERSONAS, 2, demand_scale=lay.demand_scale, record_playback=True)
    b = run_seed(prep, PERSONAS, 2, demand_scale=lay.demand_scale, record_playback=False)
    assert np.array_equal(a["state_people"], b["state_people"])
    assert a["traffic"][1].sum() > a["traffic"][0].sum() > 0
    ng = a["playback"]["noise_grid"]
    assert len(ng["frames"]) == 390 // ng["every_min"]
    assert len(ng["frames"][0]) == sum(r.count("1") for r in ng["inside"])


def test_big_groups_pull_up_chairs_and_return_them():
    lay = load("bht_mensa")
    prep = prepare(lay, 1.5, 390)
    r = run_seed(prep, PERSONAS, 3, demand_scale=lay.demand_scale * 1.3, record_playback=True)
    assert r["chairs_moved"] > 0 and r["borrow_groups"] > 0
    net = {}
    for t, item, d in r["playback"]["chair_moves"]:
        net[item] = net.get(item, 0) + d
    assert sum(d for _, _, d in r["playback"]["chair_moves"]) == 0


def test_cashier_staff_speed_and_self_service_portions():
    lay = load("bht_mensa")
    prep = prepare(lay, 1.5, 390)
    fast = [{"staff_id": "F", "name": "fast", "time_factor": 0.6, "weight": 1}]
    slow = [{"staff_id": "S", "name": "slow", "time_factor": 1.6, "weight": 1}]
    wf = np.mean([run_seed(prep, PERSONAS, s, demand_scale=lay.demand_scale, staff=fast)["wait_meal_mean"] for s in range(3)])
    ws = np.mean([run_seed(prep, PERSONAS, s, demand_scale=lay.demand_scale, staff=slow)["wait_meal_mean"] for s in range(3)])
    assert wf < ws
    big = [p.model_copy(update={"portion_size": 1.6, "scoop_speed": 0.7}) for p in PERSONAS]
    food = [i for i, s in enumerate(prep.servers) if s["kind"] == "food"]
    b0 = run_seed(prep, PERSONAS, 1, demand_scale=lay.demand_scale)["s_busy"][food].sum()
    b1 = run_seed(prep, big, 1, demand_scale=lay.demand_scale)["s_busy"][food].sum()
    assert b1 > b0


def test_card_balance_top_up_machines():
    lay = load("bht_mensa")
    prep = prepare(lay, 1.5, 390)
    r = run_seed(prep, PERSONAS, 5, demand_scale=lay.demand_scale)
    kinds = [s.get("station_kind") for s in prep.servers]
    machines = [i for i, k in enumerate(kinds) if k == "topup"]
    assert len(machines) == 2
    assert r["topup_people"] > 0 and r["s_served"][machines].sum() > 0
    assert r["p_forgot"].sum() > 0
    rich = [p.model_copy(update={"balance_mean_eur": 500.0}) for p in PERSONAS]
    r2 = run_seed(prep, rich, 5, demand_scale=lay.demand_scale)
    assert r2["topup_people"] < 0.05 * r["topup_people"] + 1
    broke = [p.model_copy(update={"balance_mean_eur": 0.0, "has_cash_prob": 0.0}) for p in PERSONAS]
    r3 = run_seed(prep, broke, 5, demand_scale=lay.demand_scale)
    assert r3["p_nocash"].sum() > 0


def test_every_person_has_their_own_seat():
    lay = load("bht_mensa")
    prep = prepare(lay, 1.5, 390)
    r = run_seed(prep, PERSONAS, 2, demand_scale=lay.demand_scale * 1.2, record_playback=True)
    for fr in r["playback"]["frames"]:
        used = {}
        for k in range(0, len(fr), 6):
            gi, st, x, y, item, seats = fr[k:k + 6]
            if item < 0:
                continue
            size = r["playback"]["groups"][gi][1]
            assert bin(seats).count("1") == size
            assert used.get(item, 0) & seats == 0
            used[item] = used.get(item, 0) | seats


def test_seat_preferences_spread_people_out():
    lay = load("bht_mensa")
    prep = prepare(lay, 1.5, 390)
    r = run_seed(prep, PERSONAS, 3, demand_scale=lay.demand_scale * 0.5)
    ys = np.array([it.y_m for it in lay.items])
    used = r["item_groups"] > 0
    assert (ys[used] < 12).sum() > 5 and (ys[used] > 18).sum() > 5


def load_menu(mid):
    from app.schemas import Menu
    return Menu(**json.loads((DATA / "menus" / f"{mid}.json").read_text(encoding="utf-8")))


def menu_ctx(lid, mid, day):
    from app.engine import build_menu_ctx
    lay = load(lid)
    prep = prepare(lay, 1.5, 390)
    return prep, build_menu_ctx(load_menu(mid).days[day], prep.servers)


def test_menu_parser_reads_studierendenwerk_json_ld():
    from app import menu as M
    graph = {"@graph": [{"@type": "Menu", "name": "Speiseplan vom 08.12.2026", "hasMenuSection": [
        {"name": "Essen", "hasMenuItem": [
            {"name": "Boulette vom Schwein", "description": "an Senfsauce Enthält: Senf.",
             "offers": [{"price": "3.45"}, {"price": "6.90"}, {"price": "7.95"}]},
            {"name": "Seelachs", "offers": [{"price": "3.45"}, {"price": "6.90"}, {"price": "7.95"}]},
            {"name": "Milchreis mit Zimt, Zucker", "offers": [{"price": "1.75"}, {"price": "3.5"}, {"price": "4.05"}],
             "suitableForDiet": "https://schema.org/VegetarianDiet"},
            {"name": "1/2 Milchreis mit Zimt, Zucker", "offers": [{"price": "1.10"}, {"price": "2.2"}, {"price": "2.55"}]}]},
        {"name": "Desserts", "hasMenuItem": [{"name": "Pudding", "offers": [{"price": "0.75"}, {"price": "1.5"}, {"price": "1.75"}]}]}]}]}
    html = '<script type="application/ld+json">' + json.dumps(graph) + "</script>"
    day = M.parse_stw_html(html)[0]
    by = {d["name"]: d for d in day["dishes"]}
    assert day["weekday"] == "Tuesday" and len(by) == 4
    assert by["Boulette vom Schwein an Senfsauce"]["diet"] == "meat" and by["Boulette vom Schwein an Senfsauce"]["pork"]
    assert by["Seelachs"]["diet"] == "fish" and not by["Seelachs"]["pork"]
    half = by["1/2 Milchreis mit Zimt, Zucker"]
    assert half["half_of"] == by["Milchreis mit Zimt, Zucker"]["dish_id"] and half["diet"] == "vegetarian"
    assert half["portion"] == 0.5 and "sweet" in half["tags"]
    assert M.eligible("halal_kosher", by["Seelachs"]) and not M.eligible("halal_kosher", by["Boulette vom Schwein an Senfsauce"])
    assert not M.eligible("no_pork", by["Boulette vom Schwein an Senfsauce"]) and M.eligible("vegetarian", half)


def test_counter_assignment_pairs_middles_and_hints():
    prep, ctx = menu_ctx("bht_mensa", "bht_week_2026_12_07", 1)
    assert ctx["slots"] == {"A": 2, "B": 2, "C": 1, "D": 1}
    assert all(ctx["by_slot"][s] for s in "ABCD")
    soup = ctx["dishes"][ctx["soup"]]
    assert soup["category"] == "soup" and len(soup["counters"]) == 1
    _, tu = menu_ctx("tu_mensa", "tu_cafeteria_board", 0)
    assert tu is None  # the TU hub is a co-working space now: no food counters, so a menu has nothing to assign


def test_menu_choice_splits_groups_and_they_regroup_at_a_table():
    prep, ctx = menu_ctx("bht_mensa", "bht_week_2026_12_07", 1)
    r = run_seed(prep, PERSONAS, 7, demand_scale=prep.layout.demand_scale, record_playback=True, menu_ctx=ctx)
    assert r["split_groups"] > 20 and r["parties"] >= 2 * r["split_groups"]
    assert 0 < r["regroup_min"] < 15
    assert r["dish_sold"].sum() > 300 and (r["dish_sold"] > 0).sum() >= 4
    assert r["revenue"] > 500
    pb = r["playback"]
    parents = [g for g in pb["groups"] if g[5] >= 0]
    assert parents and all(pb["groups"][g[5]][5] == -1 for g in parents)
    for fr in pb["frames"]:
        for k in range(0, len(fr), 6):
            if fr[k + 4] >= 0:
                assert bin(fr[k + 5]).count("1") <= pb["groups"][fr[k]][1]
    assert pb["menu"]["by_slot"]["A"]


def test_vegans_without_a_vegan_dish_find_nothing():
    from app.schemas import MenuDay
    prep, _ = menu_ctx("bht_mensa", "bht_week_2026_12_07", 0)
    from app.engine import build_menu_ctx
    meat_only = MenuDay(date="01.01.2027", dishes=[
        {"dish_id": "d1", "name": "Schweinebraten", "category": "main", "diet": "meat", "pork": True,
         "prices": {"student": 2.5, "staff": 5, "guest": 6}},
        {"dish_id": "d2", "name": "Rindergulasch", "category": "main", "diet": "meat",
         "prices": {"student": 2.5, "staff": 5, "guest": 6}}])
    ctx = build_menu_ctx(meat_only, prep.servers)
    vegans = [p.model_copy(update={"diet_mix": {"vegan": 1.0}, "no_match_leave_prob": 1.0}) for p in PERSONAS]
    r = run_seed(prep, vegans, 3, demand_scale=prep.layout.demand_scale, menu_ctx=ctx)
    assert r["dish_sold"].sum() == 0
    assert r["nomatch_reason"][0] > 100 and r["nomatch_left"] > 50
    assert r["diet_left"][4] > 50


def test_budget_limits_what_people_buy():
    prep, ctx = menu_ctx("bht_mensa", "bht_week_2026_12_07", 0)
    poor = [p.model_copy(update={"max_spend_eur": 1.0, "no_match_leave_prob": 1.0}) for p in PERSONAS]
    r = run_seed(prep, poor, 5, demand_scale=prep.layout.demand_scale, menu_ctx=ctx)
    cheap = sum(n for i, n in enumerate(r["dish_sold"]) if ctx["price"][i, 0] <= 1.2)
    assert all(ctx["price"][i, 0] <= 2.0 for i, n in enumerate(r["dish_sold"]) if n > 0)
    assert cheap > 0.8 * r["dish_sold"].sum()
    assert r["nomatch_reason"][1] > 100


def test_menu_api_list_get_and_simulate(tmp_path):
    c = TestClient(app)
    menus = c.get("/api/menus").json()
    ids = {m["menu_id"] for m in menus}
    assert {"bht_week_2026_12_07", "tu_week_2026_12_07"} <= ids
    m = c.get("/api/menus/bht_week_2026_12_07").json()
    assert len(m["days"]) == 5
    lay = json.loads((DATA / "layouts" / "bht_mensa.json").read_text())
    res = c.post("/api/simulate", json={"layout": lay, "menu": m, "save_run": False,
                                        "params": {"n_seeds": 2, "menu_day": 3, "telemetry": "none", "playback": False}}).json()
    assert res["food"]["weekday"] == "Thursday"
    assert res["kpis"]["left_nothing_suitable"]["mean"] is not None
    assert sum(d["sold"] for d in res["food"]["dishes"]) > 0
    assert {d["diet"] for d in res["food"]["diets"]} == {"anything", "no_pork", "halal_kosher", "vegetarian", "vegan"}


def test_seating_style_tables_get_chairs_and_seats_are_sat_on():
    from app.engine import seating_style
    base = load("bht_mensa").items[0]

    def style(label, h=0.75, seating=None):
        it = base.model_copy(deep=True)
        it.label, it.seating = label, seating
        it.dimensions_m.height = h
        return seating_style(it)

    assert style("Round table (sofa corner)") == "chairs"
    assert style("Wooden table with benches") == "benches"
    assert style("Curved island bench") == "none"
    assert style("Chesterfield sofa") == "none"
    assert style("Lounge Armchair") == "none"
    assert style("Tall table", h=1.1) == "stools"
    assert style("Chesterfield sofa", seating="chairs") == "chairs"
    for lid in ("bht_mensa", "tu_mensa"):
        for it in load(lid).items:
            lab = it.label.lower()
            if "table" in lab and max((m.seat_capacity for m in it.modes), default=0) > 0:
                assert seating_style(it) in ("chairs", "benches", "stools"), it.label


def test_no_furniture_is_walkable_floor():
    from app import geometry as G
    from app.engine import nav_grid
    for lid in ("bht_mensa", "tu_mensa"):
        lay = load(lid)
        nav = nav_grid(lay)
        walk = np.array([[c == "1" for c in row] for row in nav["walk"]])
        x0, y0, cell = nav["x0"], nav["y0"], nav["cell"]
        for it in lay.items:
            poly = G.item_polygon(it)
            xs = np.linspace(poly[:, 0].min(), poly[:, 0].max(), 15)
            ys = np.linspace(poly[:, 1].min(), poly[:, 1].max(), 15)
            X, Y = np.meshgrid(xs, ys)
            m = G.points_in_polygon(X.ravel(), Y.ravel(), poly)
            for x, y in zip(X.ravel()[m], Y.ravel()[m]):
                i, j = int((x - x0) / cell), int((y - y0) / cell)
                if 0 <= j < walk.shape[0] and 0 <= i < walk.shape[1]:
                    assert not walk[j, i], (lid, it.label, x, y)


def test_walking_routes_stay_inside_the_walls():
    from app.engine import NavRouter, nav_grid
    for lid in ("tu_mensa", "tu_hackathon"):
        lay = load(lid)
        poly = np.array(lay.room.vertices_m)
        router = NavRouter(nav_grid(lay))
        ends = [(f.x, f.y) for f in lay.room.features if f.type == "entry_door"]
        ends += [(f.landing_x, f.landing_y) for f in lay.room.features if f.type == "stairs"]
        targets = [(it.x_m, it.y_m) for it in lay.items]
        for a in ends:
            for b in targets:
                pts = router.route(a, b)
                for p, q in zip(pts[1:-2], pts[2:-1]):
                    f = np.linspace(0, 1, 25)
                    xs, ys = p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f
                    assert G.points_in_polygon(xs, ys, poly).all(), (lid, a, b)


def test_stairs_main_door_and_every_seat_are_connected():
    from scipy import ndimage
    from app.engine import nav_codes, nav_grid
    for lid in ("tu_mensa", "tu_quiet_active", "tu_live_music", "tu_collab_work", "tu_games", "tu_talks"):
        lay = load(lid)
        g = nav_grid(lay)
        code = nav_codes(g)
        lab, _ = ndimage.label((code == 1) | (code == 2), structure=np.ones((3, 3)))
        cell = lambda x, y: lab[int((y - g["y0"]) / g["cell"]), int((x - g["x0"]) / g["cell"])]
        st = next(f for f in lay.room.features if f.type == "stairs")
        door = next(f for f in lay.room.features if f.id == "D1")
        home = cell(st.landing_x, st.landing_y)
        assert home > 0 and home == cell(door.x - 0.4, door.y), lid
        dist = ndimage.distance_transform_edt(lab != home) * g["cell"]
        for it in lay.items:
            d = dist[int((it.y_m - g["y0"]) / g["cell"]), int((it.x_m - g["x0"]) / g["cell"])]
            assert d <= 1.5, (lid, it.label, it.x_m, it.y_m, d)


def test_drawn_areas_polygon_zones_and_solid_areas():
    from app.engine import item_zones, nav_grid, nav_codes
    # an L-shaped calm area drawn with the polygon tool: the table in the notch is outside it
    calm = {"id": "Z1", "type": "zone", "zone_kind": "calm", "x": 3, "y": 3, "width_m": 4, "depth_m": 4,
            "vertices_m": [[1, 1], [5, 1], [5, 3], [3, 3], [3, 5], [1, 5]]}
    lay = tiny_layout([table("a", 2, 2), table("b", 4.2, 4.2)], [
        {"id": "D1", "type": "entry_door", "x": 0, "y": 3, "width_m": 2.0}, calm])
    z = item_zones(lay)
    assert z[0] != 0 and z[1] == 0

    # a solid planter blocks walking and collides with furniture placed on it
    planter = {"id": "Z2", "type": "zone", "solid": True, "x": 7, "y": 3, "width_m": 2, "depth_m": 2,
               "vertices_m": [[6, 2], [8, 2], [8, 4], [6, 4]]}
    lay = tiny_layout([table("c", 7, 3)], [{"id": "D1", "type": "entry_door", "x": 0, "y": 3, "width_m": 2.0}, planter])
    v = validate_layout(lay)
    assert any(i["code"] == "FEATURE_COLLISION" and "Z2" in i["feature_ids"] for i in v["issues"])
    lay = tiny_layout([], [{"id": "D1", "type": "entry_door", "x": 0, "y": 3, "width_m": 2.0}, planter])
    nav = nav_grid(lay)
    code = nav_codes(nav)
    j, i = int((3 - nav["y0"]) / nav["cell"]), int((7 - nav["x0"]) / nav["cell"])
    assert code[j, i] == 4
    # a floor-only area stays walkable
    floor = {**planter, "solid": False}
    nav = nav_grid(tiny_layout([], [{"id": "D1", "type": "entry_door", "x": 0, "y": 3, "width_m": 2.0}, floor]))
    assert nav_codes(nav)[j, i] == 1


def test_architect_scenarios_follow_the_plans():
    OURS = {"Lounge sofa", "Lounge armchair", "Coffee table", "Table soccer"}
    import sys
    sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
    from tu_hub_plans import PLANS
    want = {"tu_quiet_active": (33, 3), "tu_live_music": (27, 0), "tu_collab_work": (23, 5), "tu_games": (21, 3), "tu_talks": (23, 0)}
    mensa = json.loads((DATA / "layouts" / "tu_mensa.json").read_text())
    for lid, (seats, curtains) in want.items():
        raw = json.loads((DATA / "layouts" / f"{lid}.json").read_text())
        assert raw["preset_source"] == "architect" and raw["preset_tags"] and raw["zone_presets"]
        assert raw["room"]["vertices_m"] == mensa["room"]["vertices_m"]
        lay = Layout(**raw)
        hall = [it for it in lay.items if it.label not in OURS]  # the lounge furniture is ours, not the architect's
        assert sum(max([m.seat_capacity for m in it.modes] or [0]) for it in hall) == seats, lid
        assert sum(f.type == "curtain" and f.id != "CT0" for f in lay.room.features) == curtains, lid
        v = validate_layout(lay)
        assert not [i for i in v["issues"] if i["code"] in ("COLLISION", "OUTSIDE_ROOM", "FEATURE_COLLISION", "COLUMN_COLLISION")], lid
    games = Layout(**json.loads((DATA / "layouts" / "tu_games.json").read_text()))
    tt = next(it for it in games.items if it.label == "Table tennis table")
    assert (tt.dimensions_m.width, tt.dimensions_m.depth) == (1.525, 2.74)
    assert len(PLANS["quiet_active"]["event_chairs"]) == 24


def test_curtains_soften_sound_and_can_be_walked_through():
    from app.engine import nav_codes, nav_grid
    curtain = {"id": "CT1", "type": "curtain", "vertices_m": [[5, 0.5], [5, 5.5]]}
    near, far = table("a", 4, 3), table("b", 6.2, 3)
    with_c = tiny_layout([near, far], [{"id": "D1", "type": "entry_door", "x": 0, "y": 3, "width_m": 2.0}, curtain])
    without = tiny_layout([near, far], [{"id": "D1", "type": "entry_door", "x": 0, "y": 3, "width_m": 2.0}])
    a, b = AcousticField(with_c, 1.5), AcousticField(without, 1.5)
    assert np.isclose(10 * np.log10(b.coef[0, 1] / a.coef[0, 1]), 10.0), "an acoustic curtain by default"
    heavy = tiny_layout([near, far], [{"id": "D1", "type": "entry_door", "x": 0, "y": 3, "width_m": 2.0}, {**curtain, "acoustic_loss_db": 20}])
    assert np.isclose(10 * np.log10(b.coef[0, 1] / AcousticField(heavy, 1.5).coef[0, 1]), 20.0)
    g = nav_grid(with_c)
    code = nav_codes(g)
    assert code[int((3 - g["y0"]) / g["cell"]), int((5 - g["x0"]) / g["cell"])] == 2
    assert validate_layout(with_c)["n_errors"] == 0


def test_groups_sit_on_neighbouring_chairs():
    from app.engine import join_neighbours
    lay = load("tu_talks")
    adj = join_neighbours(lay.items)
    chairs = [i for i, it in enumerate(lay.items) if it.label == "Audience chair"]
    assert all(adj[i] for i in chairs)
    prep = prepare(lay, 1.5, 390)
    r = run_seed(prep, PERSONAS, 3, demand_scale=lay.demand_scale)
    assert r["join_groups"] > 0


def _broke_studier():
    p = next(p for p in PERSONAS if p.persona_id == "P_BACHELOR_LUNCH")
    return type(p)(**{**p.model_dump(), **{
        "persona_id": "P_TEST_BROKE", "daily_group_count_mean": 40, "group_size_probs": {"1": 1.0},
        "arrival_windows": [{"start_min": 200, "end_min": 260, "weight": 1.0}],
        "activity_sequence": [
            {"task": "solo_study", "dwell_mean_min": 15, "dwell_std_min": 2, "purchase": "none"},
            {"task": "eat", "dwell_mean_min": 20, "dwell_std_min": 2, "purchase": "meal"},
        ],
        "own_food_prob": 0.0, "balance_mean_eur": 0.0, "has_cash_prob": 0.0, "stress_patience_min": 999,
    }})


def test_seated_people_who_cannot_pay_for_the_next_step_leave():
    lay = load("bht_mensa")
    prep = prepare(lay, 1.5, 390)
    r = run_seed(prep, [_broke_studier()], 3, record_telemetry=True)
    tel = r["telemetry"]
    studied = {g for g, s in zip(tel["group_id"], tel["state"]) if s == "WORKING"}
    ate = {g for g, s in zip(tel["group_id"], tel["state"]) if s == "EATING"}
    assert len(studied) >= 10
    assert r["p_nocash"].sum() >= 10
    # nobody who failed to pay sits on and eats a meal they never bought
    assert not ate


def test_nobody_is_counted_twice_in_the_same_minute():
    from collections import Counter
    for lid in ("bht_mensa", "tu_mensa"):
        lay = load(lid)
        prep = prepare(lay, 1.5, 390)
        r = run_seed(prep, PERSONAS, 2, record_telemetry=True, demand_scale=lay.demand_scale)
        tel = r["telemetry"]
        rows = Counter(zip(tel["minute"], tel["group_id"]))
        assert max(rows.values()) == 1, (lid, [k for k, c in rows.items() if c > 1][:5])
        # the people counted each minute never exceed the people who have arrived so far
        arrived = r["p_arrived"].sum()
        assert r["state_people"].sum(axis=0).max() <= arrived


def test_routes_do_not_cut_through_walls_or_furniture():
    """Walls and the outside are never crossed. Furniture is only very expensive (people must be able to reach
    a seat that other furniture boxes in), so a route crosses it only now and then, where going round costs more."""
    from scipy import ndimage
    from app.engine import NavRouter, nav_codes, nav_grid
    # (Live Music is left out of the furniture count: its audience chairs by the counter end narrow
    # the way to the stairs door, so people squeeze past them there.)
    for lid in ("tu_mensa", "tu_quiet_active", "bht_mensa"):
        g = nav_grid(load(lid))
        code = nav_codes(g)
        r = NavRouter(g)
        lab, _ = ndimage.label(code == 1, structure=[[0, 1, 0], [1, 1, 1], [0, 1, 0]])
        free = np.argwhere(code == 1)
        rng = np.random.default_rng(3)
        centre = lambda c: (g["x0"] + (c[1] + 0.5) * g["cell"], g["y0"] + (c[0] + 0.5) * g["cell"])
        checked = through_furniture = 0
        for _ in range(150):
            a, b = free[rng.integers(len(free))], free[rng.integers(len(free))]
            if lab[tuple(a)] != lab[tuple(b)]:
                continue
            pts = r.route(centre(a), centre(b))
            kinds = set()
            for p, q in zip(pts, pts[1:]):
                for f in np.linspace(0, 1, 50):
                    x, y = p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f
                    kinds.add(int(code[int((y - g["y0"]) / g["cell"]), int((x - g["x0"]) / g["cell"])]))
            assert 0 not in kinds, (lid, "route crosses a wall or leaves the room", pts)
            through_furniture += 3 in kinds
            checked += 1
        assert checked > 100
        assert through_furniture <= 0.02 * checked, (lid, through_furniture, checked)
    g = nav_grid(load("tu_live_music"))
    lab, _ = ndimage.label(nav_codes(g) > 0, structure=[[0, 1, 0], [1, 1, 1], [0, 1, 0]])
    assert lab.max() == 2, "walls leave every part of the room reachable, except the staff-only storage room"


def test_tu_hub_uses_survey_visitors_and_is_open_until_20():
    from app.main import load_persona_set
    hub = [Persona(**p) for p in load_persona_set("tu_hub")]
    assert {p.persona_id for p in hub} == {"P_HUB_SOLO", "P_HUB_TEAM", "P_HUB_BREAK", "P_HUB_LOUNGE", "P_HUB_EVENING"}
    raw = json.loads((DATA / "layouts" / "tu_mensa.json").read_text())
    assert raw["persona_set"] == "tu_hub" and raw["close_minute"] == 720
    assert set(raw["persona_demand"]) <= {p.persona_id for p in hub}
    lay = Layout(**raw)
    assert all(m.active_min[1] == 720 for it in lay.items for m in it.modes)
    r = run_seed(prepare(lay, 1.5, 720), hub, 3)
    late = r["persona_people"][:, 600:].sum()          # people are still there after 18:00
    assert late > 0 and r["meals_sold"] == 0 and r["snacks_sold"] > 0


def test_modular_chairs_combine_and_storage_lends_chairs():
    from app.engine.furniture import join_neighbours
    lay = load("tu_mensa_modular")
    mods = [i for i, it in enumerate(lay.items) if it.label == "Modular high-back chair"]
    adj = join_neighbours(lay.items)
    assert all(it.properties.joinable for it in lay.items if it.label == "Modular high-back chair")
    assert all(adj[i] for i in mods)                      # every chair has neighbours a group can pull together
    assert json.loads((DATA / "layouts" / "tu_mensa.json").read_text())["storage_spare_chairs"] > 0
    hub = [Persona(**p) for p in json.loads((DATA / "personas_tu_hub.json").read_text())]
    used = sum(run_seed(prepare(lay, 1.5, 720), hub, s)["storage_chairs"] for s in range(4))
    assert used > 0                                        # some groups fetch stacking chairs from storage


def test_study_seats_want_a_surface_within_reach():
    lay = load("tu_quiet_active_desks")
    prep = prepare(lay, 1.5, 60)
    surf = {it.id: prep.has_surface[k] for k, it in enumerate(lay.items)}
    by_label = lambda lab: [surf[it.id] for it in lay.items if it.label == lab]
    assert all(v == 1.0 for v in by_label("Modular high-back chair") if v) and sum(by_label("Modular high-back chair")) == 7
    assert all(it.arrangement != "desk" or surf[it.id] == 1.0 for it in lay.items if getattr(it, "arrangement", None))
    assert not any(by_label("Event chair"))               # rows of event chairs have nothing to write on
    assert by_label("Lounge sofa") == [0.5]               # only a low coffee table


def test_varied_routes_stay_walkable_and_short():
    from app.engine.navigation import access_points, route_variant
    lay = load("tu_mensa_modular")
    prep = prepare(lay, 1.5, 30)
    R = prep.router
    ent, _ = access_points(lay)
    seats = [(it.x_m, it.y_m) for it in lay.items if any(m.seat_capacity for m in it.modes)]
    length = lambda p: sum(np.hypot(p[k][0] - p[k - 1][0], p[k][1] - p[k - 1][1]) for k in range(1, len(p)))
    varied = 0
    for b in seats:
        base = R.route(tuple(ent[0]), b)
        assert R.vary(base, 0) == base and R.vary(base, 1) == base          # 2 of 6 walk the shortest line
        for v in range(2, 6):
            r = R.vary(base, v)
            assert r[0] == tuple(map(float, base[0])) or r == base
            assert length(r) <= length(base) * 1.25 + 1e-9                 # small detours, not wandering
            orig = [tuple(map(float, p)) for p in base]
            assert all(R.walkable(q) for q in r[1:-1] if q not in orig)        # new turning points on the floor
            varied += r != base
    assert varied > len(seats)                                              # many routes do vary
    assert {route_variant(g) for g in range(60)} == set(range(6))


def test_seat_choice_is_not_always_the_single_best():
    lay = load("tu_mensa_modular")
    prep = prepare(lay, 1.5, 720)
    hub = [Persona(**p) for p in json.loads((DATA / "personas_tu_hub.json").read_text())]
    a = run_seed(prep, hub, 5)
    b = run_seed(prep, hub, 5)
    assert np.array_equal(a["item_groups"], b["item_groups"])               # still reproducible per seed
    assert (a["item_groups"] > 0).sum() >= 0.8 * (prep.cap.max(axis=1) > 0).sum()


def test_select_and_delete_several_runs(tmp_path, monkeypatch):
    import app.main as M
    monkeypatch.setattr(M, "RUNS_DIR", tmp_path)
    for r in ("r1", "r2", "r3"):
        (tmp_path / r).mkdir()
        (tmp_path / r / "result.json").write_text("{}")
    c = TestClient(app)
    out = c.post("/api/runs/delete", json={"run_ids": ["r1", "r3", "gone", "r1"]}).json()
    assert out == {"deleted": ["r1", "r3"], "missing": ["gone"]}
    assert sorted(p.name for p in tmp_path.iterdir()) == ["r2"]
    assert c.post("/api/runs/delete", json={"run_ids": ["../r2"]}).status_code == 400


def _items_at(lay_items, pb, m):
    """Python twin of frontend/src/furniturePlan.ts itemsAt: the furniture as it stands at minute m."""
    slots = pb.get("slots") or []
    k = max([i for i, s in enumerate(slots) if s["start"] <= m], default=-1)
    items = [dict(slots[k]["items"][str(i)]) if k >= 0 else dict(it) for i, it in enumerate(lay_items)]
    start = slots[k]["start"] if k >= 0 else 0
    for t, i, form, x, y, r in pb.get("module_forms", []):
        if start <= t <= m:
            items[i].update(pb["module_specs"]["table" if form else "chair"])
            items[i].update(x_m=x, y_m=y, rotation_deg=r)
    return items


def test_modular_chairs_change_form_only_where_they_fit():
    hub = [Persona(**p) for p in json.loads((DATA / "personas_tu_hub.json").read_text())]
    laid = stood = 0
    for lid in ("tu_games", "tu_quiet_active_desks"):
        lay = load(lid)
        prep = prepare(lay, 1.5, 720)
        base = [it.model_dump() for it in lay.items]
        for s in (1, 2):
            r = run_seed(prep, hub, s, demand_scale=lay.demand_scale, record_playback=True)
            pb = r["playback"]
            laid += r["modules_laid"]
            stood += r["modules_stood"]
            assert len(pb["module_forms"]) == r["modules_laid"] + r["modules_stood"]
            for t, i, form, *_ in pb["module_forms"]:
                if form != 1:
                    continue
                now = Layout(**{**lay.model_dump(), "items": _items_at(base, pb, t)})
                bad = [x for x in validate_layout(now)["issues"] if x["severity"] == "error" and lay.items[i].id in x["item_ids"]]
                assert not bad, bad                                   # a laid-down chair never overlaps anything
                # ... and someone sits at its open side: a module chair is right in front of it
                from app.engine.layout_prep import in_front_of
                x, y, rot = [e for e in pb["module_forms"] if e[0] == t and e[1] == i][-1][3:]
                assert any(in_front_of(lay.items[c].x_m, lay.items[c].y_m, x, y, rot) for c in prep.modules.idx if c != i)
            # whoever changes a modular chair puts it back when leaving: no piece stays changed for hours unused
            state = {}
            for t, i, form, *_ in pb["module_forms"]:
                state[i] = (t, form)
            for i, (t, form) in state.items():
                assert form == prep.modules.form0[i] or t > 600, (lay.items[i].id, t, form)
            assert (r["p_balked"] + r["p_seated"] <= r["p_arrived"] + 1e-9).all()
    assert laid > 0 and stood > 0


def test_a_desk_table_becomes_a_chair_for_a_group_of_three():
    from app.engine import DaySimulation, TASK_IDX
    lay = load("tu_quiet_active_desks")
    prep = prepare(lay, 1.5, 720)
    hub = [Persona(**p) for p in json.loads((DATA / "personas_tu_hub.json").read_text())]
    sim = DaySimulation(prep, hub, 1)
    ids = [it.id for it in lay.items]
    desk = [ids.index(k) for k in ("item_26", "item_27", "item_28")]   # table + its two chairs
    others = [j for j in range(sim.n) if j not in desk]
    sim.blocked[others] = True                                           # only the north-east desk is free
    g = sim.groups[0]
    g.size, g.joined = 3, []
    task = TASK_IDX["socialize"]
    cap = np.maximum(0, prep.cap[:, 100] + sim.extra)
    j = sim.try_join(g, 100, task, cap)
    assert j >= 0 and sorted(k for k, _ in g.joined) == sorted(desk)
    assert sim.form[desk[0]] == 0 and sim.mod_stood == 1               # the table was stood up as the third chair


def test_furniture_plan_by_time_of_day_moves_and_stores_furniture():
    lay = load("tu_day_plan")
    prep = prepare(lay, 1.5, 720)
    assert [s for s, *_ in prep.plan] == [0, 210, 420]
    seats = [int(p.cap[:, m].sum()) for m, p in ((60, prep.plan[0][2]), (300, prep.plan[1][2]), (500, prep.plan[2][2]))]
    assert seats[0] < seats[2] and seats[1] < seats[2]                  # event chairs are stored until 15:00
    morning = prep.plan[0][3]
    stored = [it for it in morning.items if getattr(it, "stored", False)]
    assert len(stored) == 12 and all(not any(m.seat_capacity for m in it.modes) for it in stored)
    floor = morning.model_dump()
    floor["items"] = [it for it in floor["items"] if not it.get("stored")]
    assert validate_layout(Layout(**floor))["ok"]
    # the storage room keeps an aisle between its two doors, in every slot
    for _, _, p, _ in prep.plan:
        r = p.router.route((10.4, 9.83), (6.52, 8.85))
        assert sum(np.hypot(r[k][0] - r[k - 1][0], r[k][1] - r[k - 1][1]) for k in range(1, len(r))) < 5.5
    # furniture about to be moved takes no new guests in the last minutes before the change
    ch = prep.plan[2][2].slot_changed
    assert ch and not prep.plan[1][2].cap[ch, 419].any()
    hub = [Persona(**p) for p in json.loads((DATA / "personas_tu_hub.json").read_text())]
    a = run_seed(prep, hub, 2, record_playback=True)
    b = run_seed(prep, hub, 2)
    assert np.array_equal(a["state_people"], b["state_people"])
    assert [s["start"] for s in a["playback"]["slots"]] == [0, 210, 420]
    assert (a["p_balked"] + a["p_seated"] <= a["p_arrived"] + 1e-9).all()


def test_run_reports_robustness_unservable_visitors_and_hours_of_use(tmp_path, monkeypatch):
    import app.main as M
    monkeypatch.setattr(M, "RUNS_DIR", tmp_path)
    c = TestClient(app)
    lay = c.get("/api/layouts/tu_quiet_active").json()
    r = c.post("/api/simulate", json={"layout": lay, "params": {"n_seeds": 3, "end_minute": 720}}).json()
    rb = r["robustness"]
    assert rb["delta_db"] == 5.0 and rb["n_seeds"] == 3
    noise = rb["kpis"]["noise_exit_rate_pct"]
    assert noise["more_tolerant"] < noise["base"]                       # more tolerant visitors leave less for noise
    # no seat in this scenario allows group work: the project teams are flagged with the reason
    w = [x for x in r["warnings"] if x["persona_id"] == "P_HUB_TEAM"]
    assert w and "group work" in w[0]["message"]
    assert r["kpis"]["hours_of_use"]["mean"] >= r["kpis"]["study_cocreation_hours"]["mean"]
    # the run list carries what the Compare tab needs for day-by-day comparison
    runs = c.get("/api/runs").json()
    assert runs[0]["per_seed_kpis"] and len(runs[0]["per_seed_kpis"]) == 3


HUB = [Persona(**p) for p in json.loads((DATA / "personas_tu_hub.json").read_text())]


def test_room_level_is_the_average_over_seats():
    lay = load("tu_quiet_active")
    prep = prepare(lay, 1.5, 200)
    assert abs(prep.seat_weight.sum() - 1) < 1e-9
    r = run_seed(prep, HUB, 1)
    # side tables in a quiet corner and the floor outside don't make a layout look quieter
    more = lay.model_dump()
    for k in range(4):
        more["items"].append({"id": f"extra_{k}", "label": "Plant stand", "x_m": 10.9 + 0.45 * k, "y_m": 11.1,
                              "dimensions_m": {"width": 0.3, "depth": 0.3, "height": 0.4}, "modes": []})
    p2 = prepare(Layout(**more), 1.5, 200)
    assert p2.seat_weight[-4:].sum() == 0 and np.allclose(p2.seat_weight[:-4], prep.seat_weight)
    # the level people hear in their seats and the level of the seats are of the same order
    assert abs(float(np.nanmean(r["exp_db"][120:])) - float(r["room_db"][120:].mean())) < 6


def test_people_look_for_a_quieter_seat_before_leaving(monkeypatch):
    import app.engine.seating as S
    prep = prepare(load("tu_quiet_active"), 1.5, 720)
    with_moves = [run_seed(prep, HUB, s) for s in range(4)]
    assert sum(r["noise_moves"] for r in with_moves) > 0
    for r in with_moves:                                   # nobody is lost or counted twice
        assert (r["p_balked"] + r["p_seated"] <= r["p_arrived"] + 1e-9).all()
        assert (r["quiet_t"] <= r["seated_t"] + 1e-9).all()
    monkeypatch.setattr(S, "MAX_NOISE_MOVES", 0)
    without = [run_seed(prep, HUB, s) for s in range(4)]
    assert sum(r["noise_moves"] for r in without) == 0
    use = lambda rs: sum(r["p_pmin"].sum() for r in rs)
    assert use(with_moves) > use(without)


def test_summary_follows_the_furniture_plan_and_does_not_call_a_loud_room_calm(tmp_path, monkeypatch):
    import app.main as M
    monkeypatch.setattr(M, "RUNS_DIR", tmp_path)
    c = TestClient(app)
    run = lambda lid: c.post("/api/simulate", json={"layout": c.get(f"/api/layouts/{lid}").json(),
                                                    "params": {"n_seeds": 3, "end_minute": 720, "robustness": False}}).json()
    d = run("tu_day_plan")["dashboard"]
    assert d["seats"] == 37 and d["seats_by_minute"][60] < 37      # half the event chairs are stored in the morning
    assert d["capacity_peak_pct"]["value"] <= 100 and all(h["capacity_pct"] <= 100 for h in d["hourly"])
    r = run("tu_quiet_active")
    left = r["kpis"]["noise_exit_rate_pct"]["mean"]
    assert left > 20 and r["dashboard"]["comfort_score"]["status"] != "good"
    assert r["dashboard"]["comfort_score"]["left_pct"] == round(left, 1)


def test_intervals_use_students_t():
    from app.runner import _stat
    s = _stat([1.0, 2.0, 3.0, 4.0])
    assert abs(s["ci95"] - 3.182 * 1.29099 / 2) < 0.01


def test_noise_map_follows_furniture_that_moves():
    """The averaged sound map must use where the furniture stood in each time slot, not only in the first one."""
    lay = load("tu_day_plan")
    prep = prepare(lay, 1.5, 720)
    r = run_seed(prep, HUB, 3)
    assert r["grid_E_mean"].shape == (3, prep.field.grid_coef.shape[1]) and (r["grid_E_mean"] >= 0).all()
    assert r["grid_E_mean"][2].max() > r["grid_E_mean"][0].max()     # the evening event is louder than the study morning


def test_queues_stand_in_the_room_people_can_reach():
    """Nobody queues behind a wall (the lounge coffee machine's line once ran through the storage room wall)."""
    for path in sorted((Path(__file__).resolve().parents[1] / "app" / "data" / "layouts").glob("*.json")):
        lay = Layout(**json.loads(path.read_text(encoding="utf-8")))
        walls = [f for f in lay.room.features if f.type == "wall"]
        for v in prepare(lay, 1.5, 720).servers:
            f = next(q for q in lay.room.features if q.id == v["fid"])
            if f.type != "station":
                continue
            a, b = (f.x, f.y), tuple(float(q) for q in v["front"])
            for w in walls:
                pts = w.vertices_m or w.outline["points"]
                for p, q in zip(pts, pts[1:]):
                    assert not _cross(a, b, p, q), f"{path.stem}: the line at {f.label} starts behind {w.label}"


def _cross(a, b, c, d):
    o = lambda p, q, r: (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])
    return o(a, b, c) * o(a, b, d) < 0 and o(c, d, a) * o(c, d, b) < 0


def test_routes_never_cross_a_wall():
    """Also not a thin partition: 7 cm of glass can fall between the test points of the walking grid."""
    from app.engine import NavRouter, nav_grid
    lay = load("tu_quiet_active")
    router = NavRouter(nav_grid(lay))
    walls = [(a, b) for f in lay.room.features if f.type == "wall" for a, b in zip(*G.line_segments(f, ("wall",)))]
    assert any((f.width_m or 1) < 0.1 for f in lay.room.features if f.type == "wall")
    pts = [(it.x_m, it.y_m) for it in lay.items] + [(f.x, f.y) for f in lay.room.features if f.type in ("station", "entry_door") and not getattr(f, "staff_only", None)]
    rng = np.random.default_rng(1)
    for _ in range(400):
        i, j = rng.choice(len(pts), 2, replace=False)
        path = np.array(router.vary(router.route(pts[i], pts[j]), int(rng.integers(6))), dtype=float)
        for a, b in walls:
            assert not G.segments_cross_segment(path[:-1], path[1:], a, b).any(), (pts[i], pts[j], a, b)


def test_playback_shows_everybody_every_minute():
    """From the door to the way out nobody is missing for a minute (they would be drawn leaving and coming back)."""
    from app.engine.day import DaySimulation
    from app.main import load_persona_set
    for name, personas, T in (("bht_mensa", "bht_mensa", 300), ("tu_quiet_active", "tu_hub", 400)):
        lay = load(name)
        ps = [Persona(**p) for p in load_persona_set(personas)]
        day = DaySimulation(prepare(lay, lay.room.absorption_gamma, T), ps, 42, record_playback=True, demand_scale=lay.demand_scale)
        pb = day.run()["playback"]
        seen = {}
        for m, fr in enumerate(pb["frames"]):
            ids = fr[::6]
            assert len(ids) == len(set(ids))
            for g in ids:
                seen.setdefault(g, []).append(m)
        assert len(seen) > 50
        gaps = [g for g, ms in seen.items() if ms[-1] - ms[0] + 1 != len(ms)]
        assert not gaps, (name, len(gaps))


def test_laid_down_modules_never_cut_the_room_in_two():
    from scipy import ndimage
    from app.engine import nav_codes, nav_grid
    from app.engine.layout_prep import table_polygon
    for name in ("tu_games", "tu_live_music_arrangements"):
        lay = load(name)
        first = prepare(lay, lay.room.absorption_gamma, 720)
        for p, l in ([(p, l) for _, _, p, l in first.plan] if first.plan else [(first, lay)]):
            nav = nav_grid(l)
            code, c = nav_codes(nav), nav["cell"]
            lab, _ = ndimage.label((code == 1) | (code == 2))
            room = lab == np.bincount(lab.ravel())[1:].argmax() + 1
            X, Y = np.meshgrid(nav["x0"] + (np.arange(nav["nx"]) + 0.5) * c, nav["y0"] + (np.arange(nav["ny"]) + 0.5) * c)
            for i in p.modules.idx:
                for pl in p.modules.places[i]:
                    on = G.points_in_polygon(X.ravel(), Y.ravel(), table_polygon(*pl[:3])).reshape(room.shape)
                    parts = np.bincount(ndimage.label(room & ~on)[0].ravel())[1:]
                    assert (parts.sum() - parts.max()) * c * c <= 1.0, (name, int(i), pl)


def test_people_looking_for_a_seat_walk_through_the_room():
    """They go from lookout to lookout instead of standing at the door, and never into the staff's storage room."""
    from app.engine import prepare
    from app.engine.constants import STATE_IDX
    from app.engine.day import DaySimulation
    from app.main import load_persona_set
    lay = load("tu_quiet_active_arrangements")
    prep = prepare(lay, lay.room.absorption_gamma, 400)
    assert len(prep.lookouts) >= 6
    assert not [p for p in prep.lookouts if 5.9 < p[0] < 10.4 and p[1] > 8.8], "lookout in the storage room"
    ps = [Persona(**p) for p in load_persona_set("tu_hub")]
    pb = DaySimulation(prep, ps, 42, record_playback=True, demand_scale=lay.demand_scale * 1.5).run()["playback"]
    look, spots = STATE_IDX["SEARCHING"], {}
    for fr in pb["frames"]:
        for q in range(0, len(fr), 6):
            if fr[q + 1] == look:
                spots.setdefault(fr[q], []).append((fr[q + 2], fr[q + 3]))
    waits = [s for s in spots.values() if len(s) >= 3]
    assert waits and all(len(set(s)) >= 2 for s in waits)


def test_modular_chairs_in_a_group_open_towards_each_other():
    """In Live music the two groups of four far from the stage once all had the same angle: half looked away."""
    lay = load("tu_live_music")
    mods = [it for it in lay.items if getattr(it, "decor", None) == "modular_chair"]
    assert len(mods) == 8
    for it in mods:
        near = [o for o in mods if o is not it and np.hypot(o.x_m - it.x_m, o.y_m - it.y_m) < 2.5]
        mx, my = np.mean([o.x_m for o in near]) - it.x_m, np.mean([o.y_m for o in near]) - it.y_m
        off = np.degrees(np.arctan2(my, mx)) - (it.rotation_deg + 45)       # the open corner is at local 45 degrees
        assert abs((off + 180) % 360 - 180) <= 46, it.id


def _tu_day(lay, seed=42):
    from app.engine.day import DaySimulation
    from app.main import load_persona_set
    return DaySimulation(prepare(lay, lay.room.absorption_gamma, 720), [Persona(**p) for p in load_persona_set("tu_hub")],
                         seed, record_playback=True, demand_scale=lay.demand_scale).run()


def _listeners(pb):
    from app.engine.constants import STATE_IDX
    out = []
    for fr in pb["frames"]:
        out.append([fr[q + 4] for q in range(0, len(fr), 6) if fr[q + 1] == STATE_IDX["LISTENING"]])
    return out


def test_people_listen_only_during_an_event_and_only_in_front_of_the_stage():
    lay = load("tu_quiet_active")
    ev = lay.stage_programme[0]
    r = _tu_day(lay)
    pb = r["playback"]
    seats = set(pb["stage"][0]["audience"])
    assert len(seats) == 24 and all(max(m.seat_capacity for m in lay.items[i].modes) == 1 for i in seats)
    who = _listeners(pb)
    assert not any(who[t] for t in range(len(who)) if not ev.start_min <= t < ev.end_min)
    during = who[ev.start_min + 5:ev.end_min]
    assert min(len(w) for w in during) >= 1 and {i for w in during for i in w} <= seats
    # the rest of the day these are ordinary seats
    noon = {fr[q + 4] for fr in pb["frames"][60:ev.start_min - 60] for q in range(0, len(fr), 6)}
    assert len(noon & seats) >= 12


def test_without_a_programme_nobody_listens():
    lay = load("tu_quiet_active")
    lay.stage_programme = []
    r = _tu_day(lay)
    assert not any(_listeners(r["playback"])) and not r["playback"].get("stage") and not np.sum(r["listen_t"])


def test_a_talk_is_heard_in_the_room():
    """The stage is a sound source like any other: louder during the event, and louder for music than for a talk."""
    lay = load("tu_quiet_active")
    level, quiet = {}, {}
    for kind in ("none", "talk", "music"):
        l2 = lay.model_copy(deep=True)
        if kind == "none":
            l2.stage_programme = []
        else:
            l2.stage_programme[0].kind = kind
        static = prepare(l2, l2.room.absorption_gamma, 720).static_E
        level[kind], quiet[kind] = static[:, 600].sum(), static[:, 300].sum()
    assert level["none"] < level["talk"] < level["music"]
    assert quiet["none"] == quiet["talk"] == quiet["music"]


# ---------------------------------------------------------------- people in a group are people of their own

def _hub_day(layout_id, seed, record=True):
    from app.engine.day import DaySimulation
    from app.engine.layout_prep import prepare
    people = [Persona(**p) for p in json.loads((DATA / "personas_tu_hub.json").read_text(encoding="utf-8"))]
    lay = Layout(**json.loads((DATA / "layouts" / f"{layout_id}.json").read_text(encoding="utf-8")))
    return DaySimulation(prepare(lay, 1.5, 720), people, seed, record_playback=record)


def _where_everybody_is(s):
    """(group, member) of everyone inside, with members on an errand counted as members of their group."""
    from app.engine.agents import crew
    out = []
    for g in s.seated + s.searching + s.in_flow + s.joiners:
        if g.member >= 0:
            out.append((g.parent.pb, g.member))
        else:
            out += [(g.pb, m) for m in (g.here if g.here is not None else crew(g))]
    return out


def test_members_go_alone_and_come_back_and_nobody_is_lost():
    from app.engine.agents import pres, present_bits
    for lid in ("tu_quiet_active_modular", "tu_live_music", "tu_collab_work"):
        s = _hub_day(lid, 7)
        for t in range(720):
            s.minute(t)
            ids = _where_everybody_is(s)
            assert len(ids) == len(set(ids)), (lid, t)
            occ = np.zeros(s.n, dtype=int)
            for g in s.seated + [g for g in s.in_flow if g.holding_seat]:      # alone at a machine, the seat is kept
                assert bin(g.seats).count("1") == g.size and bin(present_bits(g)).count("1") == pres(g)
                for k, n in (g.joined or [(g.item, g.size)]):
                    occ[k] += n
            assert (occ == s.occ).all(), (lid, t)
        errands = [g for g in s.ents if g.member >= 0 and g.buys]
        back = sum(1 for g in errands if g.state == "MERGED")
        assert len(errands) > 20 and back > 0.8 * len(errands)
        # a friend's order is bought too: what is sold is what everybody wanted
        assert s.snacks_sold >= sum(g.buys for g in errands if g.state == "MERGED")


def test_no_long_queue_while_the_same_machine_stands_free():
    for lid in ("tu_quiet_active_modular", "tu_games"):
        s = _hub_day(lid, 3, record=False)
        for t in range(720):
            s.minute(t)
            for kind in ("coffee", "vending"):
                q = [sv.people() for sv in s.stations_by_kind[kind]]
                assert not (max(q) >= 3 and min(q) == 0), (lid, t, kind, q)


def test_somebody_leaves_early_and_the_others_stay(monkeypatch):
    from app.engine import seating
    monkeypatch.setattr(seating, "EARLY_LEAVE_PROB", 1.0)
    s = _hub_day("tu_live_music", 5)
    stayed = 0
    for t in range(720):
        before = {g.pb: g.size for g in s.seated}
        s.minute(t)
        stayed += sum(1 for g in s.seated if g.pb in before and g.size == before[g.pb] - 1)
    assert s.early_leavers > 3 and stayed == s.early_leavers
    # on average people sit as long as without anybody leaving early
    base = []
    for p in (0.0, 1.0):
        monkeypatch.setattr(seating, "EARLY_LEAVE_PROB", p)
        h = 0.0
        for seed in range(6):
            d = _hub_day("tu_live_music", seed, record=False)
            d.run()
            h += d.exp_db_den.sum() / 60
        base.append(h)
    assert abs(base[1] / base[0] - 1) < 0.06


def test_friends_sit_together_without_leaving_single_gaps():
    s = _hub_day("tu_quiet_active", 2, record=False)
    chairs = [k for k in range(s.n) if s.prep.audience[k]]
    row = sorted((k for k in chairs if abs(s.item_xy[k][1] - s.item_xy[chairs[0]][1]) < 0.1), key=lambda k: s.item_xy[k][0])
    assert len(row) >= 5
    s.occ[row[0]] = 1
    assert s._gaps([row[2], row[3]]) == 1 and s._gaps([row[1], row[2]]) == 0
    s.occ[row[3]] = 1
    terms = s.gap_terms(np.minimum(1, s.occ))            # a full room as far as this function can tell
    assert terms[row[2]] <= 0 and terms[row[1]] <= 0     # one of the two free chairs would leave the other one stuck
    s.occ[row[2]] = 1
    assert s.gap_terms(np.minimum(1, s.occ))[row[1]] > 0


def test_whoever_waits_for_friends_does_not_talk_and_machines_are_not_what_makes_it_loud():
    from app.acoustics import emission_db
    assert emission_db("SOCIALIZING", 1, alone=True) < 45 < emission_db("SOCIALIZING", 3)
    s = _hub_day("tu_quiet_active_modular", 1)
    s.run()
    talk, queues, _ = s.src_E.sum(axis=1)
    assert queues < 0.05 * talk
    assert len(s.pb["item_src"]) == 720 and len(s.pb["item_src"][0]) == s.n


def test_people_wait_inside_with_seats_in_view_and_not_in_front_of_machines():
    from app import geometry as G
    for lid in ("tu_live_music", "tu_quiet_active_modular", "tu_games"):
        p = _hub_day(lid, 1, record=False).prep
        poly = G.indoor_polygon(p.layout.room)
        assert p.lookouts
        for x, y in p.lookouts:
            assert G.point_in_polygon(x, y, poly)
            assert min(math.hypot(x - q["front"][0], y - q["front"][1]) for q in p.servers) > 0.85

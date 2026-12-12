import json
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


def load(lid):
    return Layout(**json.loads((DATA / "layouts" / f"{lid}.json").read_text()))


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


def test_egress_blocked_by_wall_of_tables():
    items = [table(f"w{k}", 4, 0.5 + k, w=0.4, d=1.0, h=1.8) for k in range(6)]
    for it in items:
        it["modes"] = []
    items.append(table("far", 8, 3))
    v = validate_layout(tiny_layout(items))
    assert any(i["code"] == "EGRESS_UNREACHABLE" and i["item_ids"] == ["far"] for i in v["issues"])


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
    assert {"baseline_grid", "zoned_hub"} <= set(ids)
    lay = c.get("/api/layouts/baseline_grid").json()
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
    assert r["meals_sold"] > 0
    kinds = [f.type for f in lay.room.features]
    assert kinds.count("entry_door") == 1 and kinds.count("stairs") == 1
    assert kinds.count("cashier_lane") == 1 and kinds.count("food_line") == 2
    area = 0.5 * abs(sum(x0 * y1 - x1 * y0 for (x0, y0), (x1, y1) in
                         zip(lay.room.vertices_m, lay.room.vertices_m[1:] + lay.room.vertices_m[:1])))
    assert 125 < area < 140
    small = [it for it in lay.items if it.properties.joinable]
    assert len(small) == 24 and all(it.chairs_one_side and it.modes[0].seat_capacity == 2 for it in small)
    assert sum(m.seat_capacity for it in lay.items for m in it.modes[:1]) == 74


def test_tu_one_terrace_behind_the_gate_and_no_floor_in_the_stair_opening():
    from app.geometry import points_in_polygon
    lay = load("tu_mensa")
    poly = np.array(lay.room.vertices_m)
    stairs = next(f for f in lay.room.features if f.type == "stairs")
    inside = lambda xs, ys: points_in_polygon(np.array(xs, dtype=float), np.array(ys, dtype=float), poly)
    assert not inside([stairs.x], [stairs.y])[0]
    assert inside([stairs.landing_x], [stairs.landing_y])[0]
    ox = 1.96
    assert not inside([0.0 + ox, 4.0 + ox, 1.0 + ox], [10.0, 13.5, 14.5]).any()
    assert inside([5.08 + ox], [11.5])[0] and not inside([5.08 + ox], [13.5])[0]
    terrace = [it for it in lay.items if "errace" in (it.label or "")]
    assert len(terrace) == 5 and all(it.x_m > 5.23 + ox and it.y_m > 11.5 for it in terrace)
    benches = [it for it in terrace if it.modes[0].seat_capacity == 6]
    assert len(benches) == 4 and len({it.y_m for it in benches}) == 2 and len({it.x_m for it in benches}) == 2


def test_tu_presets_empty_hackathon_mensa():
    from fastapi.testclient import TestClient
    from app.main import app
    c = TestClient(app)
    seats = {}
    for lid, preset in (("tu_empty", "empty"), ("tu_hackathon", "hackathon"), ("tu_mensa", "mensa")):
        raw = json.loads((DATA / "layouts" / f"{lid}.json").read_text())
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
    hk = json.loads((DATA / "layouts" / "tu_hackathon.json").read_text())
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
    z = next(z for z in raw["zone_presets"] if z["id"] == "Z_CALM_TERRACE")
    raw["room"]["features"].append({"id": z["id"], "type": "zone", "zone_kind": "calm", "label": z["label"],
                                    "x": z["x"], "y": z["y"], "width_m": z["width_m"], "depth_m": z["depth_m"]})
    lay = Layout(**raw)
    zk = item_zones(lay)
    calm = np.where(zk == ZONE_CALM)[0]
    assert len(calm) == 5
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
    assert tu["slots"] == {"Warm": 1, "Kalt": 1}
    salad = next(d for d in tu["dishes"] if "Salate" in d["name"])
    assert salad["counters"] == ["Kalt"]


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
            if "table" in lab and max(m.seat_capacity for m in it.modes) > 0:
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


def test_seats_on_the_terrace_reach_the_stairs_through_aisles():
    from scipy import ndimage
    from app.engine import nav_codes, nav_grid
    lay = load("tu_mensa")
    g = nav_grid(lay)
    code = nav_codes(g)
    lab, _ = ndimage.label((code == 1) | (code == 2), structure=np.ones((3, 3)))
    cell = lambda x, y: lab[int((y - g["y0"]) / g["cell"]), int((x - g["x0"]) / g["cell"])]
    st = next(f for f in lay.room.features if f.type == "stairs")
    door = next(f for f in lay.room.features if f.type == "entry_door")
    home = cell(st.landing_x, st.landing_y)
    assert home > 0 and home == cell(door.x - 0.4, door.y)
    for it in lay.items:
        if "errace" in (it.label or "") and it.modes[0].seat_capacity == 6:
            assert cell(it.x_m, it.y_m - 0.9) == home or cell(it.x_m, it.y_m + 0.9) == home

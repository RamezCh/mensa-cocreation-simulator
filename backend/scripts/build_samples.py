"""Generates the furniture presets, room templates and the two sample layouts.

    python backend/scripts/build_samples.py

Re-run after editing; the JSON files in backend/app/data/ are the source the app loads.
"""
import copy
import json
from pathlib import Path

DATA = Path(__file__).resolve().parents[1] / "app" / "data"
ALL_TASKS = ["solo_study", "group_work", "eat", "call", "socialize"]


def mode(name, lo, hi, cap, tasks):
    return {"name": name, "active_min": [lo, hi], "seat_capacity": cap, "allowed_tasks": tasks}


def props(**kw):
    base = {"is_moveable": True, "has_power": False, "has_writable_surface": False, "is_call_pod": False,
            "acoustic_loss_db": 0.0, "circular_repo_item": False, "daisy_chain": False}
    base.update(kw)
    return base


# --------------------------------------------------------------------------- presets
PRESETS = [
    {"preset_id": "standard_table", "label": "Standard Table",
     "dimensions_m": {"width": 1.6, "depth": 0.8, "height": 0.75},
     "properties": props(),
     "modes": [mode("all_day", 0, 600, 4, ALL_TASKS)]},
    {"preset_id": "flip_top_whiteboard_table", "label": "Modular Flip-Top Whiteboard Table",
     "dimensions_m": {"width": 1.8, "depth": 0.9, "height": 0.75},
     "properties": props(has_power=True, has_writable_surface=True, circular_repo_item=True),
     "modes": [mode("co_creation", 0, 180, 2, ["group_work", "solo_study"]),
               mode("lunch_dining", 180, 390, 4, ["eat"]),
               mode("co_creation_ext", 390, 600, 2, ["group_work", "solo_study"])]},
    {"preset_id": "rolling_acoustic_divider", "label": "Rolling Acoustic Divider",
     "dimensions_m": {"width": 2.0, "depth": 0.4, "height": 1.85},
     "properties": props(acoustic_loss_db=10.0, circular_repo_item=True),
     "modes": []},
    {"preset_id": "acoustic_phone_pod", "label": "Acoustic Phone Pod",
     "dimensions_m": {"width": 1.2, "depth": 1.2, "height": 2.2},
     "properties": props(is_moveable=False, has_power=True, is_call_pod=True, acoustic_loss_db=25.0),
     "modes": [mode("all_day", 0, 600, 1, ["call"])]},
    {"preset_id": "modular_lounge_sofa", "label": "Modular Lounge Sofa",
     "dimensions_m": {"width": 2.0, "depth": 0.9, "height": 0.8},
     "properties": props(circular_repo_item=True),
     "modes": [mode("all_day", 0, 600, 3, ["socialize", "eat"])]},
]
PRESETS += [
    {"preset_id": "square_table_6", "label": "Square Table (6 seats)",
     "dimensions_m": {"width": 1.5, "depth": 1.5, "height": 0.75},
     "properties": props(), "modes": [mode("all_day", 0, 600, 6, ALL_TASKS)]},
    {"preset_id": "round_table_4", "label": "Round Table (4 seats)", "shape": "circle",
     "dimensions_m": {"width": 1.2, "depth": 1.2, "height": 0.75},
     "properties": props(), "modes": [mode("all_day", 0, 600, 4, ALL_TASKS)]},
    {"preset_id": "two_seat_table", "label": "Two-Seat Table",
     "dimensions_m": {"width": 0.8, "depth": 0.7, "height": 0.75},
     "properties": props(), "modes": [mode("all_day", 0, 600, 2, ["solo_study", "eat", "call", "socialize"])]},
    {"preset_id": "lounge_armchair", "label": "Lounge Armchair",
     "dimensions_m": {"width": 0.8, "depth": 0.8, "height": 0.85},
     "properties": props(), "modes": [mode("all_day", 0, 600, 1, ["socialize", "solo_study", "call"])]},
]
P = {p["preset_id"]: p for p in PRESETS}

# --------------------------------------------------------------------------- rooms
def conservatory_room():
    return {
        "shape": "rectangle",
        "vertices_m": [[0, 0], [30, 0], [30, 10], [0, 10]],
        "ceiling_height_m": 3.5, "ambient_db": 45.0, "absorption_gamma": 1.5, "ceiling_baffles": False,
        "features": [
            {"id": "W1", "type": "window_wall", "x1": 0, "y1": 0, "x2": 30, "y2": 0},
            {"id": "D1", "type": "entry_door", "x": 0, "y": 5, "width_m": 2.0},
            {"id": "F1", "type": "food_counter", "x": 29.0, "y": 5, "width_m": 4.0, "depth_m": 1.0,
             "noise_db": 70.0, "active_min": [180, 390]},
            {"id": "P1", "type": "power_outlet", "x": 5, "y": 0},
            {"id": "P2", "type": "power_outlet", "x": 15, "y": 0},
            {"id": "P3", "type": "power_outlet", "x": 25, "y": 0},
            {"id": "P4", "type": "power_outlet", "x": 10, "y": 10},
            {"id": "P5", "type": "power_outlet", "x": 20, "y": 10},
            {"id": "P6", "type": "power_outlet", "x": 2.5, "y": 10},
            {"id": "C1", "type": "column", "x": 10, "y": 3.5, "radius_m": 0.4},
            {"id": "C2", "type": "column", "x": 20, "y": 3.5, "radius_m": 0.4},
            {"id": "C3", "type": "column", "x": 10, "y": 6.5, "radius_m": 0.4},
            {"id": "C4", "type": "column", "x": 20, "y": 6.5, "radius_m": 0.4},
        ],
    }


def l_shape_room():
    return {
        "shape": "l_shape",
        "vertices_m": [[0, 0], [20, 0], [20, 7], [10, 7], [10, 15], [0, 15]],
        "ceiling_height_m": 3.5, "ambient_db": 45.0, "absorption_gamma": 1.5, "ceiling_baffles": False,
        "features": [
            {"id": "W1", "type": "window_wall", "x1": 0, "y1": 0, "x2": 20, "y2": 0},
            {"id": "D1", "type": "entry_door", "x": 5, "y": 15, "width_m": 2.0},
            {"id": "F1", "type": "food_counter", "x": 19.5, "y": 3.5, "width_m": 4.0, "depth_m": 1.0,
             "noise_db": 70.0, "active_min": [180, 390]},
            {"id": "P1", "type": "power_outlet", "x": 4, "y": 0},
            {"id": "P2", "type": "power_outlet", "x": 12, "y": 0},
            {"id": "P3", "type": "power_outlet", "x": 0, "y": 10},
            {"id": "C1", "type": "column", "x": 7, "y": 5, "radius_m": 0.4},
        ],
    }


def bht_room():
    """BHT Mensa (Haus Bauwesen) - Mensa level, traced from the CAD floor plan (rooms D M/101 + D M/102).

    Hall 36.0 x 25.4 m, 6 m column grid, two internal staircases (19 steps, 30 cm treads).
    Scale from the stair length and column spacing.
    Serving arrangement from a student's description: no doors (entrance stairs in, exit stairs out); lifts on the
    top wall in line with the entrance stairs; three tray stacks beside the top of the entrance stairs, where you arrive facing the food counters; a tray cart at the start
    of each cashier lane on its upper side; the long tray return line with Restmuell right before the exit stairs; the three cashier lanes with their tray carts sit between the
    two staircases; the food counters are in front of them on the right (east wall, kitchen side); yoghurt, cake,
    creme and water refill stand before the bottom lane; two cutlery & napkin spots left of the cashiers; a tall
    wooden table for ~20 people in the middle of the hall. Exact positions are ESTIMATES - correct them in the editor.
    """
    f = [
        # you arrive at the east end of the entrance stairs, facing the food counters; the exit stairs go down from their east end
        {"id": "ST_IN", "type": "stairs", "role": "entrance", "label": "Stairs up (entrance)",
         "x": 24.2, "y": 6.8, "width_m": 5.6, "depth_m": 2.6, "landing_x": 27.5, "landing_y": 6.8},
        {"id": "ST_OUT", "type": "stairs", "role": "exit", "label": "Stairs down (exit)",
         "x": 24.2, "y": 17.75, "width_m": 5.6, "depth_m": 1.6, "landing_x": 27.5, "landing_y": 17.75},
        # lifts on the top (north) wall, in line with the entrance stairs
        {"id": "EL1", "type": "elevator", "label": "Lift 1", "x": 22.8, "y": 0.8, "width_m": 1.3, "depth_m": 1.5},
        {"id": "EL2", "type": "elevator", "label": "Lift 2", "x": 24.2, "y": 0.8, "width_m": 1.3, "depth_m": 1.5},
        {"id": "EL3", "type": "elevator", "label": "Lift 3", "x": 25.6, "y": 0.8, "width_m": 1.3, "depth_m": 1.5},
        # no doors in this room: people come up the entrance stairs and leave down the exit stairs
        # three tray stacks beside the top of the entrance stairs (where you arrive)
        *[{"id": f"TS{k + 1}", "type": "tray_station", "label": "Tray stack", "x": x, "y": 4.95, "width_m": 0.5, "depth_m": 0.5}
          for k, x in enumerate([25.9, 26.6, 27.3])],
        # the long tray & dish return line (with general waste / Restmuell) right before the exit stairs
        {"id": "DR1", "type": "dish_return", "label": "Tray & dish return + Restmüll", "x": 24.2, "y": 19.5,
         "rotation_deg": 0, "width_m": 6.0, "depth_m": 0.8, "noise_db": 66.0, "service_s_per_person": 4},
        # croissants & coffee right under (south of) the entrance stairs
        {"id": "S1", "type": "station", "station_kind": "bakery", "label": "Croissants & pastries", "x": 22.5, "y": 8.45,
         "rotation_deg": 0, "width_m": 1.8, "depth_m": 0.5},
        {"id": "S2", "type": "station", "station_kind": "coffee", "label": "Coffee", "x": 24.6, "y": 8.45,
         "rotation_deg": 0, "width_m": 1.6, "depth_m": 0.5},
        # before the bottom cashier lane: yoghurt, cake, creme, water refill
        {"id": "S3", "type": "station", "station_kind": "yoghurt", "label": "Yoghurt", "x": 29.3, "y": 17.2,
         "rotation_deg": 0, "width_m": 1.2, "depth_m": 0.6},
        {"id": "S4", "type": "station", "station_kind": "cake", "label": "Cake", "x": 30.8, "y": 17.2,
         "rotation_deg": 0, "width_m": 1.2, "depth_m": 0.6},
        {"id": "S5", "type": "station", "station_kind": "dessert", "label": "Creme / dessert", "x": 32.3, "y": 17.2,
         "rotation_deg": 0, "width_m": 1.2, "depth_m": 0.6},
        {"id": "S6", "type": "station", "station_kind": "water", "label": "Water refill", "x": 33.75, "y": 17.2,
         "rotation_deg": 0, "width_m": 1.0, "depth_m": 0.5},
        # after the cashiers (west of the lanes, middle of the hall): cutlery & napkins
        {"id": "CU1", "type": "station", "station_kind": "cutlery", "label": "Cutlery & napkins", "x": 19.9, "y": 11.2,
         "rotation_deg": 90, "width_m": 1.2, "depth_m": 0.6},
        {"id": "CU2", "type": "station", "station_kind": "cutlery", "label": "Cutlery & napkins", "x": 19.9, "y": 14.0,
         "rotation_deg": 90, "width_m": 1.2, "depth_m": 0.6},
    ]
    # 6 food counters on the east (kitchen) wall, 4 identical
    offers = [("main", "Line 1"), ("main", "Line 2"), ("main", "Line 3"), ("main", "Line 4"),
              ("veg", "Line 5 (vegan)"), ("special", "Line 6 (special)")]
    for i, (off, lab) in enumerate(offers):
        f.append({"id": f"L{i + 1}", "type": "food_line", "label": lab, "offering": off,
                  "x": 35.5, "y": round(1.4 + 2.1 * i, 2), "width_m": 2.0, "depth_m": 1.0, "noise_db": 60.0,
                  "service_s_per_person": 21, "queue_capacity": 6, "active_min": [180, 390]})
    # 3 cashier lanes between the staircases: enter from the east (tray cart), cashier at the west end
    for i, y in enumerate([10.2, 12.7, 15.2]):
        f.append({"id": f"K{i + 1}", "type": "cashier_lane", "label": f"Cashier {i + 1}", "x": 24.6, "y": y,
                  "width_m": 1.2, "length_m": 6.4, "rotation_deg": 90, "side_station": i < 2,
                  "service_s_per_person": 20, "queue_capacity": 7})
        # tray cart at the start of each lane, on its upper (north) side (lanes run east -> west)
        f.append({"id": f"TR{i + 1}", "type": "tray_station", "label": "Tray cart", "x": 27.5, "y": round(y - 0.95, 2),
                  "width_m": 0.5, "depth_m": 0.5})
    for j, (x, y) in enumerate([(0, 3), (0, 9), (0, 13), (0, 22), (8, 25.4), (16, 25.4), (26, 25.4), (8, 0), (14, 0)]):
        f.append({"id": f"P{j + 1}", "type": "power_outlet", "x": x, "y": y})
    cols = [(x, 4.29) for x in (6.24, 12.2, 18.2, 24.17, 30.17)] + [(6.24, 12.27)] + \
           [(x, 16.13) for x in (6.24, 12.2, 18.2, 24.17, 30.17)]
    for j, (x, y) in enumerate(cols):
        f.append({"id": f"C{j + 1}", "type": "column", "x": x, "y": y, "radius_m": 0.3})
    return {
        "shape": "rectangle",
        "vertices_m": [[0, 0], [36, 0], [36, 25.4], [0, 25.4]],
        "ceiling_height_m": 3.6, "ambient_db": 45.0, "absorption_gamma": 1.5, "ceiling_baffles": False,
        "features": f,
    }


WOOD = "#dcc29a"
LEATHER = "#8a4b2d"
BENCH_TABLE = {"label": "Wooden table with benches", "seating": "benches", "color": WOOD,
               "dimensions_m": {"width": 2.4, "depth": 0.8, "height": 0.75},
               "properties": props(), "modes": [mode("all_day", 0, 600, 6, ALL_TASKS)]}
BANQUETTE = {"label": "Banquette (grey wall bench)", "seating": "none", "color": "#9aa1a9",
             "dimensions_m": {"width": 19.4, "depth": 0.6, "height": 0.9},
             "properties": props(is_moveable=False), "modes": []}
TALL_TABLE_20 = {"label": "Tall white table (~20 seats, white bar stools)", "seating": "stools", "color": "#f6f5f2",
                 "dimensions_m": {"width": 8.0, "depth": 1.2, "height": 1.1},
                 "properties": props(is_moveable=False), "modes": [mode("all_day", 0, 600, 20, ["eat", "socialize", "group_work", "solo_study"])]}


def bht_mensa():
    b = Builder()
    # lounge corner along the west wall: sofas, round tables, armchairs
    for y in (1.7, 4.4, 7.1, 9.8):
        b.add("modular_lounge_sofa", 0.55, y, rot=90, label="Chesterfield sofa", color=LEATHER)
        b.add("round_table_4", 2.1, y, label="Round table (sofa corner)", has_power=True, color=WOOD,
              modes=[mode("all_day", 0, 600, 2, ["eat", "socialize", "solo_study"])])
        b.add("lounge_armchair", 3.6, y)
    # north half: 6-seat squares and wooden tables with benches (photos)
    for y in (1.9, 8.7):
        for x in (7.7, 10.7, 13.7, 16.7):
            b.add("square_table_6", x, y, color=WOOD)
    for x in (7.7, 10.7, 13.7, 16.7):
        b.add(BENCH_TABLE, x, 5.3)
    # north-east, right of the lifts
    b.add("square_table_6", 28.4, 2.2, color=WOOD)
    # middle band: round tables on the west side, the tall 20-seat table in the centre
    for y in (12.0, 14.6):
        for x in (1.9, 4.3, 8.0):
            b.add("round_table_4", x, y, color=WOOD)
    b.add(TALL_TABLE_20, 13.6, 13.3)
    # normal tables with chairs (south band) - keep the side staircase door free
    for y in (19.2, 21.9):
        for x in (3.4, 5.9, 8.4, 10.9, 13.4, 15.9, 18.4):
            b.add("standard_table", x, y, label="Wooden table (chairs)", color=WOOD)
    # banquette along the south wall with small tables and wooden chairs opposite (photos)
    b.add(BANQUETTE, 9.95, 24.95)
    for x in [1.0 + 1.5 * k for k in range(13)]:
        b.add("two_seat_table", x, 23.95, has_power=True, daisy_chain=True, label="Table at the banquette", color=WOOD,
              modes=[mode("all_day", 0, 600, 3, ["solo_study", "eat", "call", "socialize"])])
    # south-east: 6-seat squares below the exit stairs
    for x, y in [(22.4, 23.6), (25.6, 23.6), (29.0, 23.6), (32.2, 23.6), (30.0, 20.4), (33.2, 20.4)]:
        b.add("square_table_6", x, y, color=WOOD)
    b.add("modular_lounge_sofa", 35.4, 23.4, rot=90, label="Chesterfield sofa", color=LEATHER)
    return {
        "layout_id": "bht_mensa",
        "name": "BHT Mensa (Mensa level, from floor plan)",
        "description": "Hall, columns and staircases traced from the BHT floor plan (36 x 25.4 m). No doors: in by the "
                       "entrance stairs (you arrive facing the food counters, 3 tray stacks beside the landing), out by the exit stairs right after the long tray "
                       "return line with Restmuell. Lifts on the top wall. Three cashier lanes with a tray cart at each start between the staircases, six food counters on the east wall (4 "
                       "identical), yoghurt / cake / creme / water refill before the bottom lane, two cutlery & napkin "
                       "spots after the cashiers, a tall wooden table for ~20 people in the centre, croissant & coffee "
                       "counter. Seating mix: 6-seat squares, round tables, "
                       "two-seat tables, sofas, normal tables. Counter and furniture positions are estimates.",
        "demand_scale": 3.6,
        "room": bht_room(),
        "items": b.items,
    }


# TU hall: serving block (top middle), entrance lobby with stairs + lifts (top right), dining hall below
TU_POLY = [[8.3, 0], [32.7, 0], [32.7, 4.0], [38.5, 4.0], [38.5, 11.8], [46.5, 11.8], [46.5, 29.8], [0, 29.8],
           [0, 11.8], [8.3, 11.8]]
TU_CIRCLES = [(10.8, 18.7, "up"), (21.5, 22.7, "down"), (32.0, 18.5, "up"), (41.0, 22.6, "down")]


def tu_room():
    """TU Mensa - traced from the ground-floor plan (EG): free-flow serving block with island counters and a row of
    cashiers, entrance lobby with stairs and lifts, dining hall with four round islands in a wave (tables inside,
    curved bench on one side), long tables between them and a table row along the facade. Scale estimated from the
    structural grid (~30 px/m on the plan); the hall's east end is cut off on the plan and estimated.
    """
    f = [
        {"id": "ST_IN", "type": "stairs", "role": "entrance", "label": "Stairs (entrance lobby)",
         "x": 35.0, "y": 7.4, "width_m": 3.3, "depth_m": 3.3},
        {"id": "ST_OUT", "type": "stairs", "role": "exit", "label": "Stairs down (exit)",
         "x": 35.8, "y": 13.6, "width_m": 4.4, "depth_m": 1.4},
        {"id": "EL1", "type": "elevator", "label": "Lifts", "x": 37.6, "y": 5.4, "width_m": 1.6, "depth_m": 2.2},
        {"id": "D1", "type": "entry_door", "label": "West lobby", "x": 6.3, "y": 11.8, "width_m": 3.0},
        {"id": "TR0", "type": "tray_station", "label": "Trays & cutlery", "x": 31.6, "y": 9.5},
        {"id": "DR1", "type": "dish_return", "label": "Dish return conveyor", "x": 42.5, "y": 12.2,
         "width_m": 4.0, "depth_m": 0.8, "noise_db": 66.0, "service_s_per_person": 3},
        {"id": "S1", "type": "station", "station_kind": "bakery", "label": "Croissants & pastries", "x": 32.3, "y": 1.2},
        {"id": "S2", "type": "station", "station_kind": "coffee", "label": "Coffee bar", "x": 30.6, "y": 0.4},
        {"id": "S3", "type": "station", "station_kind": "dessert", "label": "Desserts", "x": 8.7, "y": 1.5},
        {"id": "S4", "type": "station", "station_kind": "soup", "label": "Soups", "x": 8.7, "y": 3.5},
        {"id": "S5", "type": "station", "station_kind": "yoghurt", "label": "Yoghurt & fruit", "x": 8.7, "y": 5.5},
        {"id": "S6", "type": "station", "station_kind": "cake", "label": "Cake", "x": 32.3, "y": 3.0},
        {"id": "S7", "type": "station", "station_kind": "water", "label": "Water refill", "x": 46.1, "y": 18.0},
        {"id": "CU1", "type": "station", "station_kind": "cutlery", "label": "Cutlery & napkins", "x": 14.8, "y": 12.8,
         "rotation_deg": 0, "width_m": 1.4, "depth_m": 0.6},
        {"id": "CU2", "type": "station", "station_kind": "cutlery", "label": "Cutlery & napkins", "x": 21.8, "y": 12.8,
         "rotation_deg": 0, "width_m": 1.4, "depth_m": 0.6},
        {"id": "TR1", "type": "tray_station", "label": "Trays", "x": 31.6, "y": 6.0},
    ]
    # island counters (vertical); queues form on the west side (rotation 90) or east side (rotation -90)
    lines = [("L1", "Essen 1", "main", 12.0, 90), ("L2", "Essen 2", "main", 15.6, 90),
             ("L3", "Essen 3", "main", 17.6, -90), ("L4", "Aktionsstand", "special", 21.7, 90),
             ("L5", "Pastatheke", "pasta", 25.8, 90), ("L6", "Salatbar", "veg", 28.8, 90)]
    for fid, lab, off, x, rot in lines:
        f.append({"id": fid, "type": "food_line", "label": lab, "offering": off, "x": x, "y": 3.0,
                  "rotation_deg": rot, "width_m": 4.4, "depth_m": 1.0, "noise_db": 60.0,
                  "service_s_per_person": 24 if off in ("special", "pasta") else 20, "queue_capacity": 7,
                  "active_min": [180, 390]})
    for i, x in enumerate([11.2, 13.6, 16.0, 18.4, 20.8, 23.6]):
        f.append({"id": f"K{i + 1}", "type": "cashier_lane", "label": f"Kasse {i + 1}", "x": x, "y": 9.4,
                  "width_m": 1.2, "length_m": 3.6, "rotation_deg": 0, "side_station": False,
                  "service_s_per_person": 18, "queue_capacity": 5})
    for k, (cx, cy, _) in enumerate(TU_CIRCLES):
        f.append({"id": f"Z{k + 1}", "type": "zone", "label": "Round island", "x": cx, "y": cy, "radius_m": 5.0})
    for j, (x, y) in enumerate([(0, 16), (0, 24), (10, 29.8), (22, 29.8), (34, 29.8), (46.5, 26)]):
        f.append({"id": f"P{j + 1}", "type": "power_outlet", "x": x, "y": y})
    return {
        "shape": "custom_polygon",
        "vertices_m": TU_POLY,
        "ceiling_height_m": 5.0, "ambient_db": 45.0, "absorption_gamma": 1.5, "ceiling_baffles": False,
        "features": f,
    }


ISLAND_BENCH = {"label": "Curved island bench",
                "dimensions_m": {"width": 1.75, "depth": 0.6, "height": 0.8},
                "properties": props(), "modes": [mode("all_day", 0, 600, 3, ["eat", "socialize", "solo_study"])]}
TU_TABLE_4 = {"label": "Island table (4 seats)",
              "dimensions_m": {"width": 1.4, "depth": 0.8, "height": 0.75},
              "properties": props(), "modes": [mode("all_day", 0, 600, 4, ALL_TASKS)]}
TU_LONG_8 = {"label": "Long table (8 seats)",
             "dimensions_m": {"width": 3.2, "depth": 0.9, "height": 0.75},
             "properties": props(), "modes": [mode("all_day", 0, 600, 8, ALL_TASKS)]}


def _tu_island(b, cx, cy, side):
    import math
    s = 1 if side == "up" else -1  # "up": tables in the upper part, bench along the lower edge
    rows = [(-3.3, (-1.1, 1.1)), (-1.3, (-3.3, -1.1, 1.1, 3.3)), (0.8, (-3.3, -1.1, 1.1, 3.3))]
    for dy, xs in rows:
        for dx in xs:
            b.add(TU_TABLE_4, cx + dx, round(cy + s * dy, 2))
    for deg in (38, 64, 90, 116, 142):
        t = math.radians(deg)
        b.add(ISLAND_BENCH, round(cx + 4.4 * math.cos(t), 2), round(cy + s * 4.4 * math.sin(t), 2),
              rot=round(s * deg + 90, 1))


def tu_mensa():
    b = Builder()
    for cx, cy, side in TU_CIRCLES:
        _tu_island(b, cx, cy, side)
    for x in (19.3, 23.6):  # long tables between islands 1 and 3
        b.add(TU_LONG_8, x, 15.6)
    for x, y in [(1.8, 16.4), (4.4, 17.2), (38.3, 15.8), (28.6, 25.0), (32.0, 25.2), (35.4, 25.0)]:
        b.add("round_table_4", x, y)
    for x in (1.0, 2.4, 3.8):
        b.add("two_seat_table", x, 13.2, rot=90, has_power=True, daisy_chain=True)
    b.add("square_table_6", 2.4, 22.6)
    b.add("two_seat_table", 2.4, 25.4)
    # facade row: 4-seat tables set perpendicular to the window wall
    for x in [1.3, 3.5, 5.7, 7.9, 10.1, 16.9, 19.1, 21.3, 23.5, 25.7, 27.9, 30.1, 32.3, 34.5, 36.7, 38.9, 41.1, 43.3, 45.5]:
        b.add("standard_table", x, 28.6, rot=90, label="Facade table", has_power=True, daisy_chain=True)
    b.add(TU_LONG_8, 13.5, 28.8, label="Long table (8 seats)")
    return {
        "layout_id": "tu_mensa",
        "name": "TU Mensa (from floor plan, EG)",
        "description": "Traced from the TU Mensa ground-floor plan: island counters (Essen 1-3, Aktionsstand, Pastatheke, "
                       "Salatbar) and a row of six cashiers in the serving block, entrance stairs and lifts in the east "
                       "lobby, dining hall with four round islands in a wave (4-seat tables inside, curved bench on one "
                       "side), long tables between the islands, a table row along the facade, exit stairs and dish "
                       "return. Scale and the hall's east end are estimates.",
        "demand_scale": 4.2,
        "room": tu_room(),
        "items": b.items,
    }


TEMPLATES = [
    {"template_id": "conservatory_30x10", "label": "Conservatory Hall 30 x 10 m (glass north wall)", "room": conservatory_room()},
    {"template_id": "l_shape_20x15", "label": "L-Shape Hall 20 x 15 m", "room": l_shape_room()},
    {"template_id": "bht_mensa_real", "label": "BHT Mensa, Mensa level 36 x 25.4 m (from floor plan)",
     "room": bht_room()},
    {"template_id": "tu_mensa_real", "label": "TU Mensa, ground floor ~46.5 x 29.8 m (from floor plan)",
     "room": tu_room()},
]


# --------------------------------------------------------------------------- layout builder
class Builder:
    def __init__(self):
        self.items = []
        self.k = 0

    def add(self, preset, x, y, rot=0, label=None, modes=None, seating=None, color=None, **prop_over):
        self.k += 1
        src = P[preset] if isinstance(preset, str) else preset
        it = {
            "id": f"item_{self.k:02d}",
            "label": label or src["label"],
            "x_m": x, "y_m": y, "rotation_deg": rot,
            "dimensions_m": copy.deepcopy(src["dimensions_m"]),
            "properties": {**copy.deepcopy(src["properties"]), **prop_over},
            **({"shape": src["shape"]} if src.get("shape") else {}),
            "modes": copy.deepcopy(modes if modes is not None else src["modes"]),
        }
        if seating or src.get("seating"):
            it["seating"] = seating or src["seating"]
        if color or src.get("color"):
            it["color"] = color or src["color"]
        self.items.append(it)
        return it


LONG_TABLE = {"label": "Long Refectory Table (6 seats)",
              "dimensions_m": {"width": 2.4, "depth": 0.8, "height": 0.75},
              "properties": props(), "modes": [mode("all_day", 0, 600, 6, ALL_TASKS)]}
ISLAND = {"label": "Co-Creation Island (2 joined flip-tops)",
          "dimensions_m": {"width": 3.6, "depth": 0.9, "height": 0.75},
          "properties": props(has_power=True, has_writable_surface=True, circular_repo_item=True, daisy_chain=True),
          "modes": [mode("co_creation", 0, 180, 6, ["group_work", "solo_study"]),
                    mode("lunch_flex", 180, 330, 6, ["eat", "group_work"]),
                    mode("co_creation_pm", 330, 600, 6, ["group_work", "solo_study"])]}


def baseline():
    b = Builder()
    for x in (3, 8, 13, 18, 23):  # window row, powered from the north outlets
        b.add(LONG_TABLE, x, 1.0, has_power=True)
    for y in (3.5, 6.5):
        for x in (2.5, 5.0, 7.5, 12.5, 15.0, 17.5, 22.5, 25.0):
            b.add("standard_table", x, y)
    for x in (3, 8, 13, 18, 23):
        b.add(LONG_TABLE, x, 9.0)
    return {
        "layout_id": "baseline_grid",
        "name": "Concept: Baseline Cafeteria Grid",
        "description": "Today's Mensa: uniform rows of fixed dining tables, one all-day mode, no acoustic zoning.",
        "room": conservatory_room(),
        "items": b.items,
    }


def zoned_hub():
    b = Builder()
    quiet_all_day = [mode("quiet_study", 0, 600, 2, ["solo_study"])]
    quiet_switch = [mode("quiet_study", 0, 180, 2, ["solo_study"]),
                    mode("lunch_dining", 180, 390, 4, ["eat", "solo_study"]),
                    mode("quiet_study_ext", 390, 600, 2, ["solo_study"])]
    # --- West quiet zone (far from the food counter) ----------------------------
    for x in (2.5, 5.0, 7.5):
        b.add("standard_table", x, 1.0, label="Quiet Window Desk", modes=quiet_all_day,
              has_power=True, circular_repo_item=True)
    for x in (2.5, 5.0, 7.5):
        b.add("standard_table", x, 3.5, label="Quiet Desk", modes=quiet_all_day,
              has_power=True, daisy_chain=True, circular_repo_item=True)
    # acoustic spine shielding the quiet desks from the main aisle / lunch tables
    for x in (2.5, 4.5, 6.5):
        b.add("rolling_acoustic_divider", x, 4.5)
    for x in (2.5, 5.0, 7.5):
        b.add("standard_table", x, 6.5, label="Study Desk / Lunch Table", modes=quiet_switch,
              has_power=True, daisy_chain=True, circular_repo_item=True)
    b.add("standard_table", 7.0, 9.0, label="Quiet Desk", modes=quiet_all_day, has_power=True,
          circular_repo_item=True)
    for x in (1.0, 2.5, 4.0):
        b.add("acoustic_phone_pod", x, 9.0)
    # acoustic dividers between quiet and co-creation zones (main aisle left open)
    for y in (1.0, 3.0, 7.0, 9.0):
        b.add("rolling_acoustic_divider", 9.0, y, rot=90)
    # --- Central co-creation zone -------------------------------------------------
    b.add(ISLAND, 14.5, 1.0, daisy_chain=False)
    for y in (3.5, 6.5):
        for x in (12.5, 16.5):
            b.add("flip_top_whiteboard_table", x, y, daisy_chain=True)
    b.add(ISLAND, 14.5, 9.0)
    for y in (1.0, 3.0, 7.0, 9.0):
        b.add("rolling_acoustic_divider", 19.0, y, rot=90)
    # --- East dining zone next to the counter --------------------------------------
    for x in (21.5, 24.0, 26.5):
        b.add("modular_lounge_sofa", x, 1.0)
    dining = [mode("dining_social", 0, 600, 4, ["eat", "socialize"])]
    for y in (3.5, 6.5):
        for x in (21.5, 24.0, 26.5):
            b.add("standard_table", x, y, label="Dining Table", modes=dining, circular_repo_item=True)
    for x in (22.0, 25.5):
        b.add(LONG_TABLE, x, 9.0, modes=[mode("dining_social", 0, 600, 6, ["eat", "socialize"])],
              circular_repo_item=True)
    return {
        "layout_id": "zoned_hub",
        "name": "Concept: Zoned Modular Co-Creation Hub",
        "description": "Quiet study zone + phone pods (west), divider-shielded co-creation islands (centre), "
                       "dining & social zone by the counter (east). Flip-top tables switch to dining at 11:00.",
        "room": conservatory_room(),
        "items": b.items,
    }


def main():
    DATA.mkdir(parents=True, exist_ok=True)
    (DATA / "layouts").mkdir(exist_ok=True)
    (DATA / "furniture_presets.json").write_text(json.dumps(PRESETS, indent=2))
    (DATA / "room_templates.json").write_text(json.dumps(TEMPLATES, indent=2))
    for lay in (baseline(), zoned_hub(), bht_mensa(), tu_mensa()):
        (DATA / "layouts" / f"{lay['layout_id']}.json").write_text(json.dumps(lay, indent=2))
        print("wrote", lay["layout_id"], len(lay["items"]), "items")


if __name__ == "__main__":
    main()

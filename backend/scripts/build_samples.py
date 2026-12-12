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
    f = [
        {"id": "ST_IN", "type": "stairs", "role": "entrance", "label": "Stairs up (entrance)",
         "x": 24.2, "y": 6.8, "width_m": 5.6, "depth_m": 2.6, "landing_x": 27.5, "landing_y": 6.8},
        {"id": "ST_OUT", "type": "stairs", "role": "exit", "label": "Stairs down (exit)",
         "x": 24.2, "y": 17.75, "width_m": 5.6, "depth_m": 1.6, "landing_x": 27.5, "landing_y": 17.75},
        {"id": "EL1", "type": "elevator", "label": "Lift 1", "x": 22.8, "y": 0.8, "width_m": 1.3, "depth_m": 1.5},
        {"id": "EL2", "type": "elevator", "label": "Lift 2", "x": 24.2, "y": 0.8, "width_m": 1.3, "depth_m": 1.5},
        {"id": "EL3", "type": "elevator", "label": "Lift 3", "x": 25.6, "y": 0.8, "width_m": 1.3, "depth_m": 1.5},
        *[{"id": f"TS{k + 1}", "type": "tray_station", "label": "Tray stack", "x": x, "y": 4.95, "width_m": 0.5, "depth_m": 0.5}
          for k, x in enumerate([27.7, 28.4, 29.1])],
        {"id": "DR1", "type": "dish_return", "label": "Tray & dish return + Restmüll", "x": 24.2, "y": 20.2,
         "rotation_deg": 0, "width_m": 6.0, "depth_m": 0.8, "noise_db": 66.0, "service_s_per_person": 4,
         "queue_side_deg": 270, "queue_dir_deg": 180},
        {"id": "TU1", "type": "station", "station_kind": "topup", "label": "Top-up", "x": 19.9, "y": 8.3,
         "rotation_deg": 0, "width_m": 0.7, "depth_m": 0.5, "queue_dir_deg": 90, "queue_row_people": 3, "queue_turn_deg": 180},
        {"id": "TU2", "type": "station", "station_kind": "topup", "label": "Top-up", "x": 19.9, "y": 16.9,
         "rotation_deg": 0, "width_m": 0.7, "depth_m": 0.5, "queue_dir_deg": 270, "queue_row_people": 3, "queue_turn_deg": 180},
        {"id": "S1", "type": "station", "station_kind": "bakery", "label": "Croissants & pastries", "x": 22.5, "y": 8.45,
         "rotation_deg": 0, "width_m": 1.8, "depth_m": 0.5},
        {"id": "S2", "type": "station", "station_kind": "coffee", "label": "Coffee", "x": 24.6, "y": 8.45,
         "rotation_deg": 0, "width_m": 1.6, "depth_m": 0.5},
        {"id": "S3", "type": "station", "station_kind": "yoghurt", "label": "Yoghurt", "x": 29.3, "y": 17.2,
         "rotation_deg": 0, "width_m": 1.2, "depth_m": 0.6},
        {"id": "S4", "type": "station", "station_kind": "cake", "label": "Cake", "x": 30.8, "y": 17.2,
         "rotation_deg": 0, "width_m": 1.2, "depth_m": 0.6},
        {"id": "S5", "type": "station", "station_kind": "dessert", "label": "Creme / dessert", "x": 32.3, "y": 17.2,
         "rotation_deg": 0, "width_m": 1.2, "depth_m": 0.6},
        {"id": "S6", "type": "station", "station_kind": "water", "label": "Water refill", "x": 33.75, "y": 17.2,
         "rotation_deg": 0, "width_m": 1.0, "depth_m": 0.5},
        {"id": "CU1", "type": "station", "station_kind": "cutlery", "label": "Cutlery & napkins", "x": 19.9, "y": 11.2,
         "rotation_deg": 90, "width_m": 1.2, "depth_m": 0.6, "queue_dir_deg": 0},
        {"id": "CU2", "type": "station", "station_kind": "cutlery", "label": "Cutlery & napkins", "x": 19.9, "y": 14.0,
         "rotation_deg": 90, "width_m": 1.2, "depth_m": 0.6, "queue_dir_deg": 0},
    ]
    offers = [("main", "Menu 1", 35.5, "A"), ("main", "Menu 1", 35.5, "A"), ("special", "Special", 34.9, "C"),
              ("pasta", "Pasta", 34.9, "D"), ("veg", "Menu 2 veg", 35.5, "B"), ("veg", "Menu 2 veg", 35.5, "B")]
    for i, (off, lab, x, slot) in enumerate(offers):
        f.append({"id": f"L{i + 1}", "type": "food_line", "label": lab, "offering": off, "counter_slot": slot,
                  "x": x, "y": round(3.6 + 2.1 * i, 2), "width_m": 2.0, "depth_m": 1.0, "noise_db": 60.0,
                  "service_s_per_person": 24 if off in ("special", "pasta") else 21, "queue_capacity": 6,
                  "active_min": [180, 390]})
    for i, y in enumerate([10.2, 12.7, 15.2]):
        f.append({"id": f"K{i + 1}", "type": "cashier_lane", "label": f"Cashier {i + 1}", "x": 24.6, "y": y,
                  "width_m": 1.2, "length_m": 6.4, "rotation_deg": 90, "side_station": i < 2,
                  "service_s_per_person": 20, "queue_capacity": 7, "queue_side_deg": 270})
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
    for y in (1.7, 4.4, 7.1, 9.8):
        b.add("modular_lounge_sofa", 0.55, y, rot=90, label="Chesterfield sofa", color=LEATHER)
        b.add("round_table_4", 2.1, y, label="Round lounge table (2 chairs)", has_power=True, color=WOOD, seating="chairs",
              modes=[mode("all_day", 0, 600, 2, ["eat", "socialize", "solo_study"])])
        b.add("lounge_armchair", 3.6, y)
    for y in (1.9, 8.7):
        for x in (7.7, 10.7, 13.7, 16.7):
            b.add("square_table_6", x, y, color=WOOD)
    for x in (7.7, 10.7, 13.7, 16.7):
        b.add(BENCH_TABLE, x, 5.3)
    for y in (12.0, 14.6):
        for x in (1.9, 4.3, 8.0):
            b.add("round_table_4", x, y, color=WOOD)
    b.add(TALL_TABLE_20, 13.6, 13.3)
    for y in (19.2, 21.9):
        for x in (3.4, 5.9, 8.4, 10.9, 13.4, 15.9, 18.4):
            b.add("standard_table", x, y, label="Wooden table (chairs)", color=WOOD)
    b.add(BANQUETTE, 9.95, 24.95)
    for x in [1.0 + 1.5 * k for k in range(13)]:
        b.add("two_seat_table", x, 23.95, has_power=True, daisy_chain=True, label="Small wall table", seating="chairs", color=WOOD,
              modes=[mode("all_day", 0, 600, 3, ["solo_study", "eat", "call", "socialize"])])
    for x, y in [(22.4, 23.6), (25.6, 23.6), (29.0, 23.6), (32.2, 23.6), (30.0, 20.4), (33.2, 20.4)]:
        b.add("square_table_6", x, y, color=WOOD)
    b.add("modular_lounge_sofa", 35.4, 23.4, rot=90, label="Chesterfield sofa", color=LEATHER)
    return {
        "layout_id": "bht_mensa",
        "name": "BHT Mensa (Mensa level, from floor plan)",
        "description": "Hall, columns and staircases traced from the BHT floor plan (36 x 25.4 m). No doors: in by the "
                       "entrance stairs (you arrive facing the food counters, 3 tray stacks beside the landing), out by "
                       "the exit stairs right after the long tray return line with Restmuell (one straight line in the gap). "
                       "Lifts on the top wall. Two card top-up machines (notes only) after the cashiers, one above and one "
                       "below the cutlery spots, with room for three people in between. Croissants & coffee under the entrance stairs. Three "
                       "cashier lanes between the staircases with a tray cart at each start, six food counters on the "
                       "east wall (Menu 1 twice, Menu 2 twice, Special and Pasta in the middle), yoghurt / cake / creme / water refill before the bottom lane, two "
                       "cutlery & napkin spots after the cashiers, a tall white table for ~20 people in the centre. "
                       "Seating: wooden tables with chairs or benches, 6-seat squares, round tables, Chesterfield sofas, "
                       "a wall banquette. Counter and furniture positions are estimates.",
        "demand_scale": 3.6,
        "room": bht_room(),
        "items": b.items,
    }


def _arc(cx, cy, r, a0, a1, n=4):
    import math
    return [[round(cx + r * math.cos(math.radians(a0 + (a1 - a0) * k / n)), 2),
             round(cy + r * math.sin(math.radians(a0 + (a1 - a0) * k / n)), 2)] for k in range(n + 1)]


TU_R = 1.17
TU_OX = 1.96
TU_DOOR_X0, TU_DOOR_X1 = 2.37, 3.4
TU_OUT_TOP = 8.26
TU_EDGE_S, TU_EDGE_E = 17.4, 12.74
TU_PATH_X0, TU_PATH_X1, TU_PATH_Y1 = 2.14, 3.54, 11.85
TU_FENCE_X0, TU_FENCE_X1 = 4.93, 5.23
TU_GATE_Y0, TU_GATE_Y1 = 10.85, 12.25
TU_STAIR = (2.25, 12.61, 1.43)
TU_TERRACE = (TU_FENCE_X1, TU_GATE_Y0, TU_EDGE_E, TU_EDGE_S)
TU_POLY = (_arc(TU_R, TU_R, TU_R, 180, 270) + _arc(10.5 - TU_R, TU_R, TU_R, 270, 360)
           + [[10.5, 3.59], [11.54, 3.59], [11.79, 3.85], [11.79, 5.97], [12.89, 5.97], [12.89, 8.11],
              [10.04, 8.11], [10.04, 6.4], [3.44, 6.4], [3.44, 8.09], [TU_DOOR_X1, 8.09],
              [TU_DOOR_X1, TU_OUT_TOP], [TU_PATH_X1, TU_OUT_TOP], [TU_PATH_X1, TU_GATE_Y0]]
           + _arc(7.2, 10.52, 1.34, 165.7, 90, 5)
           + _arc(11.72, 10.52, 1.34, 90, 40.4, 3)
           + [[TU_EDGE_E, TU_EDGE_S], [TU_FENCE_X1, TU_EDGE_S], [TU_FENCE_X1, TU_GATE_Y1], [TU_PATH_X1, TU_GATE_Y1],
              [TU_PATH_X1, TU_PATH_Y1], [TU_PATH_X0, TU_PATH_Y1], [TU_PATH_X0, TU_OUT_TOP], [TU_DOOR_X0, TU_OUT_TOP],
              [TU_DOOR_X0, 8.09]]
           + _arc(TU_R, 8.09 - TU_R, TU_R, 90, 180))
TU_COUNTER_Y = 6.0
TU_SEATING = (0.0, 0.0, 10.5, 4.6)


def _shift_x(obj, dx):
    for k in ("x", "x1", "x2", "landing_x", "x_m"):
        if obj.get(k) is not None:
            obj[k] = round(obj[k] + dx, 2)
    return obj


def tu_room():
    y = TU_COUNTER_Y
    f = [
        {"id": "D1", "type": "entry_door", "label": "Main door (glass vestibule, from the building)", "x": 12.89,
         "y": 7.04, "width_m": 2.1, "role": "both"},
        {"id": "ST1", "type": "stairs", "label": "Spiral stairs (to street)", "x": TU_STAIR[0], "y": TU_STAIR[1],
         "radius_m": TU_STAIR[2], "width_m": 2 * TU_STAIR[2], "depth_m": 2 * TU_STAIR[2], "role": "both",
         "landing_x": round((TU_PATH_X0 + TU_PATH_X1) / 2, 2), "landing_y": round(TU_PATH_Y1 - 0.3, 2),
         "capacity_ppm": 18.0, "rise_m": 3.0},
        {"id": "TR1", "type": "tray_station", "label": "Trays & plates", "x": 9.78, "y": y,
         "width_m": 0.5, "depth_m": 0.5},
        {"id": "L1", "type": "food_line", "label": "Warme Theke (chalkboard dishes)", "offering": "main",
         "counter_slot": "Warm", "x": 8.45, "y": y, "rotation_deg": 0, "width_m": 2.1, "depth_m": 0.8,
         "noise_db": 58.0, "service_s_per_person": 26, "queue_capacity": 8, "queue_dir_deg": 0,
         "queue_side_deg": 270, "active_min": [180, 390]},
        {"id": "L2", "type": "food_line", "label": "Kalte Theke (display: salads & snacks)", "offering": "veg",
         "counter_slot": "Kalt", "x": 6.3, "y": y, "rotation_deg": 0, "width_m": 2.0, "depth_m": 0.8,
         "noise_db": 56.0, "service_s_per_person": 20, "queue_capacity": 5, "queue_dir_deg": 0,
         "queue_side_deg": 270, "active_min": [180, 390]},
        {"id": "S1", "type": "station", "station_kind": "coffee", "label": "Coffee machine (self-service)",
         "x": 4.95, "y": y, "rotation_deg": 0, "width_m": 0.6, "depth_m": 0.6, "queue_dir_deg": 270},
        {"id": "K1", "type": "cashier_lane", "label": "Kasse (plexiglass, end of counter)", "x": 4.02, "y": y,
         "width_m": 0.8, "length_m": 1.15, "rotation_deg": 90, "side_station": False,
         "service_s_per_person": 18, "queue_capacity": 7, "queue_side_deg": 270,
         "queue_row_people": 3, "queue_turn_deg": 270},
        {"id": "CU1", "type": "station", "station_kind": "cutlery", "label": "Cutlery & napkins", "x": 3.22,
         "y": 7.0, "rotation_deg": 90, "width_m": 0.8, "depth_m": 0.4, "queue_dir_deg": 180},
        {"id": "DR1", "type": "dish_return", "label": "Tray trolleys", "x": 1.35, "y": 7.75,
         "rotation_deg": 0, "width_m": 1.6, "depth_m": 0.6, "noise_db": 64.0, "service_s_per_person": 4,
         "queue_capacity": 4, "queue_dir_deg": 0, "queue_side_deg": 270},
        {"id": "C1", "type": "column", "label": "Concrete column", "x": 5.25, "y": 0.44, "radius_m": 0.3},
        {"id": "C5", "type": "column", "label": "Column", "x": 5.5, "y": round(TU_EDGE_S - 0.3, 2), "radius_m": 0.28},
        {"id": "W1", "type": "window_wall", "label": "Glass facade (north)", "x1": 1.17, "y1": 0.0, "x2": 9.33, "y2": 0.0},
        {"id": "W2", "type": "window_wall", "label": "Glass facade (west)", "x1": 0.0, "y1": 1.17, "x2": 0.0, "y2": 6.92},
        {"id": "W3", "type": "window_wall", "label": "Glass facade (east)", "x1": 10.5, "y1": 1.17, "x2": 10.5, "y2": 3.59},
        {"id": "P1", "type": "power_outlet", "x": 0.0, "y": 3.0},
        {"id": "P2", "type": "power_outlet", "x": 10.5, "y": 2.4},
    ]
    return {
        "shape": "custom_polygon",
        "vertices_m": [[round(x + TU_OX, 2), yy] for x, yy in TU_POLY],
        "ceiling_height_m": 3.0, "ambient_db": 45.0, "absorption_gamma": 1.5, "ceiling_baffles": False,
        "features": [_shift_x(ft, TU_OX) for ft in f],
    }


BLUE = "#6f93b8"
TERRACE_WOOD = "#b07a4a"
TU_TABLE = {"label": "Cafeteria table, 2 chairs (blue frame)", "color": BLUE, "seating": "chairs",
            "chairs_one_side": True, "dimensions_m": {"width": 1.2, "depth": 0.6, "height": 0.75},
            "properties": props(joinable=True), "modes": [mode("all_day", 0, 600, 2, ALL_TASKS)]}
TERRACE_TABLE = {"label": "Terrace table with benches", "seating": "benches", "color": TERRACE_WOOD,
                 "dimensions_m": {"width": 2.0, "depth": 0.8, "height": 0.75},
                 "properties": props(), "modes": [mode("all_day", 0, 600, 6, ["eat", "socialize", "group_work", "call"])]}
TERRACE_HIGH = {"label": "Red standing table (terrace)", "seating": "stools", "color": "#c8102e", "shape": "circle",
                "dimensions_m": {"width": 0.7, "depth": 0.7, "height": 1.1},
                "properties": props(), "modes": [mode("all_day", 0, 600, 2, ["eat", "socialize", "call"])]}


def _tu_blocks(b, y, x0, n):
    for k in range(n):
        x = round(x0 + 0.6 + 1.2 * k, 2)
        b.add(TU_TABLE, x, round(y - 0.3, 2))
        b.add(TU_TABLE, x, round(y + 0.3, 2), rot=180)


TU_TEAM = {"label": "Team table (whiteboard top, power)", "color": "#5b8def", "seating": "chairs",
           "dimensions_m": {"width": 1.8, "depth": 0.9, "height": 0.75},
           "properties": props(has_power=True, has_writable_surface=True, joinable=True),
           "modes": [mode("all_day", 0, 600, 4, ["group_work", "solo_study", "eat", "socialize", "call"])]}
TU_SCREEN = {"label": "Presentation screen", "color": "#30343b",
             "dimensions_m": {"width": 2.0, "depth": 0.2, "height": 1.8},
             "properties": props(is_moveable=True), "modes": []}
TU_DIVIDER = {"label": "Acoustic divider", "color": "#8a9199",
              "dimensions_m": {"width": 2.0, "depth": 0.4, "height": 1.85},
              "properties": props(acoustic_loss_db=10.0), "modes": []}


def _tu_terrace(b, label="Terrace table with benches"):
    for y in (13.96, 16.16):
        for x in (6.85, 10.15):
            b.add(TERRACE_TABLE, x, y, label=label)
    b.add(TERRACE_HIGH, 11.95, 15.06)


def _zone(zid, kind, label, x0, y0, x1, y1, on=False):
    return {"id": zid, "kind": kind, "label": label, "x": round((x0 + x1) / 2 + TU_OX, 2), "y": round((y0 + y1) / 2, 2),
            "width_m": round(x1 - x0, 2), "depth_m": round(y1 - y0, 2), "default_on": on}


TU_BASE_DESC = ("Room 070 traced from the 1:100 floor plan (102 m2, glass facade with rounded corners, one concrete column at "
                "the north glass), on a platform about one storey above the street. You arrive either through the glass "
                "vestibule from the building (east) or up the spiral staircase from the street; the stairs are narrow and "
                "used in both directions, so people coming up and going down slow each other down. From the top of the "
                "stairs the cafeteria's south door is straight ahead; the terrace is to the right, through the gate in the "
                "wooden fence (the dotted line on the plan), along the south side of store room 070A. The dotted box "
                "around the stairs is the stair opening to the street, not floor: only the short path from the stairs "
                "to the door and to the gate is walkable there. The kitchen, back corridor and 070A are left out. "
                "The counter (trays, warm counter, cold display, coffee machine, cashier) is part of the building and "
                "stays in every setup. Counter, kitchen depth and furniture positions are estimated from photos.")


def tu_layout(preset):
    b = Builder()
    zones = []
    extra = {}
    if preset == "mensa":
        for x0, n in ((0.4, 2), (3.4, 1), (5.9, 2), (8.85, 1)):
            _tu_blocks(b, 1.25, x0, n)
        for x0, n in ((0.4, 2), (3.0, 1), (5.25, 2), (8.25, 1)):
            _tu_blocks(b, 3.6, x0, n)
        _tu_terrace(b)
        zones = [_zone("Z_CALM_WINDOW", "calm", "Calm window row", 0.0, 0.0, 10.5, 2.4),
                 _zone("Z_LOUD_COUNTER", "loud", "Loud row by the counter", 0.0, 2.4, 10.5, 4.75),
                 _zone("Z_CALM_TERRACE", "calm", "Calm terrace", *TU_TERRACE)]
        name, label = "TU Mensa Cafeteria – Mensa", "Mensa"
        desc = (" Mensa setup: 24 small tables with two chairs on one side, set face to face in pairs and pushed into "
                "rows (48 seats); a party that does not fit one table takes the free touching tables next to it. "
                "Terrace: four wooden tables with benches in two rows of two and a red standing table (26 places).")
        extra = {"default_menu": "tu_cafeteria_board", "demand_scale": 1.0}
    elif preset == "hackathon":
        for y, xs in ((1.25, (1.3, 3.1, 6.75)), (3.6, (1.2, 3.0, 6.4))):
            for x in xs:
                b.add(TU_TEAM, x, y)
        b.add(TU_SCREEN, 10.3, 2.4, rot=90)
        b.add(TU_DIVIDER, 7.95, 3.4, rot=90)
        _tu_terrace(b, label="Focus table with benches (terrace)")
        zones = [_zone("Z_LOUD_TEAMS", "loud", "Loud team area", 0.0, 0.0, 7.75, 4.75, on=True),
                 _zone("Z_CALM_TERRACE", "calm", "Calm focus terrace", *TU_TERRACE, on=True)]
        name, label = "TU Mensa Cafeteria – Hackathon", "Hackathon"
        desc = (" Hackathon setup: six team tables with whiteboard tops and power (24 seats, touching tables can be "
                "joined for bigger teams), a presentation corner with a screen on the east glass behind an acoustic "
                "divider, and the terrace as a quiet focus area (26 places). More project teams and study sessions, "
                "fewer lunch guests; the counter stays open for coffee and lunch.")
        extra = {"default_menu": "tu_cafeteria_board", "demand_scale": 1.0,
                 "persona_demand": {"P_BACHELOR_TEAM": 3.0, "P_MASTER_STUDY": 1.5, "P_COFFEE_BREAK": 1.2,
                                    "P_BACHELOR_LUNCH": 0.4, "P_MASTER_LUNCH": 0.4, "P_BACHELOR_BREAKFAST": 0.5,
                                    "P_PHD": 0.3, "P_STAFF": 0.3, "P_PROFESSOR": 0.3, "P_EXTERNAL": 0.5}}
    else:
        name, label = "TU Mensa Cafeteria – Empty room", "Empty room"
        desc = " Empty setup: only the building (counter, doors, stairs, terrace fence), no furniture. Start from scratch."
        extra = {"default_menu": "tu_cafeteria_board", "demand_scale": 1.0}
    for it in b.items:
        _shift_x(it, TU_OX)
    lay = {
        "layout_id": "tu_mensa" if preset == "mensa" else f"tu_{preset}",
        "name": name,
        "description": TU_BASE_DESC + desc,
        "preset_group": "tu",
        "preset": preset,
        "preset_label": label,
        "zone_presets": zones,
        "room": tu_room(),
        "items": b.items,
    }
    lay.update(extra)
    if preset == "hackathon":
        lay["room"]["features"].append({"id": "P3", "type": "power_outlet", "label": "Power strip (extension cable)",
                                        "x": round(4.6 + TU_OX, 2), "y": 2.42})
    return lay


TEMPLATES = [
    {"template_id": "conservatory_30x10", "label": "Conservatory Hall 30 x 10 m (glass north wall)", "room": conservatory_room()},
    {"template_id": "l_shape_20x15", "label": "L-Shape Hall 20 x 15 m", "room": l_shape_room()},
    {"template_id": "bht_mensa_real", "label": "BHT Mensa, Mensa level 36 x 25.4 m (from floor plan)",
     "room": bht_room()},
    {"template_id": "tu_mensa_real", "label": "TU Mensa Cafeteria, room 070 + terrace (from floor plan)",
     "room": tu_room()},
]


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
        if src.get("chairs_one_side"):
            it["chairs_one_side"] = True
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
    for x in (3, 8, 13, 18, 23):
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
    for x in (2.5, 5.0, 7.5):
        b.add("standard_table", x, 1.0, label="Quiet Window Desk", modes=quiet_all_day,
              has_power=True, circular_repo_item=True)
    for x in (2.5, 5.0, 7.5):
        b.add("standard_table", x, 3.5, label="Quiet Desk", modes=quiet_all_day,
              has_power=True, daisy_chain=True, circular_repo_item=True)
    for x in (2.5, 4.5, 6.5):
        b.add("rolling_acoustic_divider", x, 4.5)
    for x in (2.5, 5.0, 7.5):
        b.add("standard_table", x, 6.5, label="Study Desk / Lunch Table", modes=quiet_switch,
              has_power=True, daisy_chain=True, circular_repo_item=True)
    b.add("standard_table", 7.0, 9.0, label="Quiet Desk", modes=quiet_all_day, has_power=True,
          circular_repo_item=True)
    for x in (1.0, 2.5, 4.0):
        b.add("acoustic_phone_pod", x, 9.0)
    for y in (1.0, 3.0, 7.0, 9.0):
        b.add("rolling_acoustic_divider", 9.0, y, rot=90)
    b.add(ISLAND, 14.5, 1.0, daisy_chain=False)
    for y in (3.5, 6.5):
        for x in (12.5, 16.5):
            b.add("flip_top_whiteboard_table", x, y, daisy_chain=True)
    b.add(ISLAND, 14.5, 9.0)
    for y in (1.0, 3.0, 7.0, 9.0):
        b.add("rolling_acoustic_divider", 19.0, y, rot=90)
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
    for lay in (baseline(), zoned_hub(), bht_mensa(), tu_layout("empty"), tu_layout("hackathon"), tu_layout("mensa")):
        (DATA / "layouts" / f"{lay['layout_id']}.json").write_text(json.dumps(lay, indent=2))
        print("wrote", lay["layout_id"], len(lay["items"]), "items")


if __name__ == "__main__":
    main()

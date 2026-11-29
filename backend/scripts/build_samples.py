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
    """BHT Mensa (Haus Bauwesen, Luxemburger Str. 9) - Mensa level.

    Arrangement from a student's description (6 food lines of which 4 identical, 3 vertical cashier lanes with a
    salad / pasta / fruit / yoghurt / cake stop, tray carts, entrance stairs left, exit stairs + dish return right,
    seating on the left and along the front) and the studierendenWERK photos (back-wall counters plus free-standing
    island counters, cashier area, backshop / coffee corner). Room size (36 x 29 m), kitchen strip and all
    positions are ESTIMATES - correct them in the editor.
    """
    f = [
        {"id": "W1", "type": "window_wall", "x1": 0, "y1": 29, "x2": 36, "y2": 29},
        {"id": "W2", "type": "window_wall", "x1": 0, "y1": 4, "x2": 0, "y2": 29},
        {"id": "D1", "type": "entry_door", "x": 12.5, "y": 29, "width_m": 2.0},
        {"id": "ST_IN", "type": "stairs", "role": "entrance", "label": "Entrance stairs",
         "x": 2.0, "y": 9.6, "width_m": 3.0, "depth_m": 4.5},
        {"id": "ST_OUT", "type": "stairs", "role": "exit", "label": "Exit stairs",
         "x": 33.6, "y": 24.5, "width_m": 3.0, "depth_m": 4.5},
        {"id": "TR0", "type": "tray_station", "label": "Trays & cutlery", "x": 2.0, "y": 6.6},
        {"id": "BS", "type": "food_counter", "label": "Backshop / Coffeebar", "x": 4.25, "y": 5.6,
         "width_m": 6.0, "depth_m": 0.8, "noise_db": 58.0, "active_min": [120, 450]},
        {"id": "DR1", "type": "dish_return", "label": "Dish return", "x": 35.6, "y": 18.5,
         "width_m": 3.0, "depth_m": 0.8, "noise_db": 66.0, "active_min": [180, 390]},
        {"id": "EL1", "type": "elevator", "label": "Elevator", "x": 6.0, "y": 8.0, "width_m": 2.0, "depth_m": 2.2},
        # self-service stations (positions estimated)
        {"id": "S1", "type": "station", "station_kind": "coffee", "label": "Coffee", "x": 29.4, "y": 4.4},
        {"id": "S2", "type": "station", "station_kind": "cake", "label": "Cake", "x": 31.2, "y": 4.4},
        {"id": "S3", "type": "station", "station_kind": "dessert", "label": "Dessert", "x": 33.0, "y": 4.4},
        {"id": "S4", "type": "station", "station_kind": "fruit", "label": "Fruit", "x": 18.2, "y": 8.3,
         "rotation_deg": 0, "width_m": 1.2},
        {"id": "S5", "type": "station", "station_kind": "yoghurt", "label": "Yoghurt", "x": 19.8, "y": 8.3,
         "rotation_deg": 0, "width_m": 1.2},
        {"id": "S6", "type": "station", "station_kind": "water", "label": "Water refill", "x": 35.6, "y": 10.5},
    ]
    # 6 serving lines: 4 identical main-dish counters along the back wall + 2 island counters (different offers)
    for i, x in enumerate([12.0, 16.5, 21.0, 25.5]):
        f.append({"id": f"L{i + 1}", "type": "food_line", "label": f"Line {i + 1}", "offering": "main",
                  "x": x, "y": 4.5, "width_m": 4.0, "depth_m": 1.0, "noise_db": 60.0,
                  "service_s_per_person": 21, "queue_capacity": 6, "active_min": [180, 390]})
    f.append({"id": "L5", "type": "food_line", "label": "Line 5 (island)", "offering": "veg", "x": 14.5, "y": 8.3,
              "rotation_deg": 0, "width_m": 3.6, "depth_m": 1.2, "noise_db": 58.0,
              "service_s_per_person": 21, "queue_capacity": 6, "active_min": [180, 390]})
    f.append({"id": "L6", "type": "food_line", "label": "Line 6 (island)", "offering": "special", "x": 23.5, "y": 8.3,
              "rotation_deg": 0, "width_m": 3.6, "depth_m": 1.2, "noise_db": 58.0,
              "service_s_per_person": 21, "queue_capacity": 6, "active_min": [180, 390]})
    for i, x in enumerate([14.0, 20.0, 26.0]):
        f.append({"id": f"K{i + 1}", "type": "cashier_lane", "label": f"Cashier {i + 1}", "x": x, "y": 14.75,
                  "width_m": 1.2, "length_m": 6.5, "rotation_deg": 0, "side_station": True,
                  "service_s_per_person": 20, "queue_capacity": 7})
        f.append({"id": f"TR{i + 1}", "type": "tray_station", "label": "Trays", "x": x - 1.3, "y": 11.9})
    for j, (x, y) in enumerate([(0, 16), (0, 24), (8, 29), (20, 29), (28, 29), (36, 12), (36, 8)]):
        f.append({"id": f"P{j + 1}", "type": "power_outlet", "x": x, "y": y})
    for j, x in enumerate([10.5, 17.25, 24.0, 30.75]):
        f.append({"id": f"C{j + 1}", "type": "column", "x": x, "y": 20.8, "radius_m": 0.35})
    return {
        "shape": "custom_polygon",
        "vertices_m": [[0, 4.0], [36, 4.0], [36, 29], [0, 29]],  # estimated; kitchen strip above y = 4 not shown
        "ceiling_height_m": 3.6, "ambient_db": 45.0, "absorption_gamma": 1.5, "ceiling_baffles": False,
        "base_lux": 300.0, "north_deg": 0.0,  # set the real orientation in the editor (Light & sun)
        "features": f,
    }


# estimated hall: entry/serving zone top-left, kitchen block (not shown) top-right, dining hall below
TU_POLY = [[0, 4], [22, 4], [22, 12], [52, 12], [52, 54], [0, 54]]


def tu_room():
    """TU Mensa Hardenbergstrasse 34 - main canteen on the 1st floor.

    Room size (~52 x 54 m) and shape are ESTIMATES, with the glass facade at the bottom and the kitchen block
    (top right) left out. TU accessibility page: a staircase from the campus entrance leads up into the serving area,
    another staircase leads from the seating hall back down. Counters (Aktionsstand, Pastatheke, Salatbar, main
    dishes) and the dining hall with round wood-floor islands, curved green benches, wooden table rows and the
    window wall come from the studierendenWERK photos. Cashier count and kitchen depth are estimates.
    """
    f = [
        {"id": "W1", "type": "window_wall", "x1": 0, "y1": 54, "x2": 52, "y2": 54},
        {"id": "W2", "type": "window_wall", "x1": 0, "y1": 22, "x2": 0, "y2": 54},
        {"id": "ST_IN", "type": "stairs", "role": "entrance", "label": "Stairs up from campus entrance",
         "x": 11.0, "y": 8.5, "width_m": 3.0, "depth_m": 5.0},
        {"id": "ST_OUT", "type": "stairs", "role": "exit", "label": "Stairs down from dining hall",
         "x": 4.0, "y": 44.0, "width_m": 3.0, "depth_m": 6.0},
        {"id": "TR0", "type": "tray_station", "label": "Trays & cutlery", "x": 15.0, "y": 6.0},
        {"id": "TR1", "type": "tray_station", "label": "Trays & cutlery", "x": 21.0, "y": 14.0},
        {"id": "DR1", "type": "dish_return", "label": "Dish return conveyor", "x": 0.4, "y": 37.5,
         "width_m": 3.0, "depth_m": 0.8, "noise_db": 66.0, "active_min": [180, 390], "service_s_per_person": 4},
        {"id": "Z1", "type": "zone", "label": "Island (wood floor)", "x": 16.0, "y": 40.5, "radius_m": 6.5},
        {"id": "Z2", "type": "zone", "label": "Island (wood floor)", "x": 33.0, "y": 44.0, "radius_m": 6.5},
        {"id": "EL1", "type": "elevator", "label": "Elevator (behind rear entrance)", "x": 3.0, "y": 7.0,
         "width_m": 2.0, "depth_m": 2.2},
        {"id": "S1", "type": "station", "station_kind": "dessert", "label": "Desserts", "x": 0.4, "y": 13.0},
        {"id": "S2", "type": "station", "station_kind": "cake", "label": "Cakes", "x": 0.4, "y": 15.0},
        {"id": "S3", "type": "station", "station_kind": "soup", "label": "Soups / starters", "x": 0.4, "y": 17.0},
        {"id": "S4", "type": "station", "station_kind": "fruit", "label": "Fruit", "x": 27.0, "y": 17.5,
         "rotation_deg": 0, "width_m": 1.4},
        {"id": "S5", "type": "station", "station_kind": "yoghurt", "label": "Yoghurt", "x": 39.5, "y": 17.5,
         "rotation_deg": 0, "width_m": 1.4},
        {"id": "S6", "type": "station", "station_kind": "coffee", "label": "Coffee", "x": 51.6, "y": 16.0},
        {"id": "S7", "type": "station", "station_kind": "water", "label": "Water refill", "x": 51.6, "y": 30.0},
        # pendant lamps over the islands and table rows (photos)
        *[{"id": f"LI{k + 1}", "type": "light", "label": "Pendant lamp", "x": x, "y": y, "lux_at_1m": 500.0}
          for k, (x, y) in enumerate([(16, 40.5), (33, 44), (14, 31), (28, 31), (42, 31)])],
    ]
    lines = [("L1", "Essen 1", "main", 25.5, 4.0), ("L2", "Essen 2", "main", 30.0, 4.0),
             ("L3", "Aktionsstand", "special", 35.5, 5.0), ("L4", "Pastatheke", "pasta", 41.5, 5.0)]
    for fid, lab, off, x, w in lines:
        f.append({"id": fid, "type": "food_line", "label": lab, "offering": off, "x": x, "y": 12.5,
                  "width_m": w, "depth_m": 1.0, "noise_db": 62.0 if off == "special" else 60.0,
                  "service_s_per_person": 24 if off in ("special", "pasta") else 20, "queue_capacity": 8,
                  "active_min": [180, 390]})
    f.append({"id": "L5", "type": "food_line", "label": "Salatbar (island)", "offering": "veg", "x": 33.0, "y": 17.5,
              "rotation_deg": 0, "width_m": 5.0, "depth_m": 1.4, "noise_db": 56.0,
              "service_s_per_person": 25, "queue_capacity": 8, "active_min": [180, 390]})
    for i, x in enumerate([24.0, 29.0, 34.0, 39.0]):
        f.append({"id": f"K{i + 1}", "type": "cashier_lane", "label": f"Kasse {i + 1}", "x": x, "y": 24.5,
                  "width_m": 1.2, "length_m": 4.5, "rotation_deg": 0, "side_station": True,
                  "service_s_per_person": 18, "queue_capacity": 6})
    for j, (x, y) in enumerate([(0, 36), (0, 50), (10, 54), (25, 54), (40, 54), (52, 40)]):
        f.append({"id": f"P{j + 1}", "type": "power_outlet", "x": x, "y": y})
    for j, (x, y) in enumerate([(24.5, 33.9), (41.0, 33.9), (8.0, 28.0)]):
        f.append({"id": f"C{j + 1}", "type": "column", "x": x, "y": y, "radius_m": 0.35})
    return {
        "shape": "custom_polygon",
        "vertices_m": TU_POLY,
        "ceiling_height_m": 5.0, "ambient_db": 45.0, "absorption_gamma": 1.5, "ceiling_baffles": False,
        "base_lux": 250.0, "north_deg": 0.0,  # set the real orientation in the editor (Light & sun)
        "features": f,
    }


TEMPLATES = [
    {"template_id": "conservatory_30x10", "label": "Conservatory Hall 30 x 10 m (glass north wall)", "room": conservatory_room()},
    {"template_id": "l_shape_20x15", "label": "L-Shape Hall 20 x 15 m", "room": l_shape_room()},
    {"template_id": "bht_mensa_real", "label": "BHT Mensa, Mensa level ~36 x 29 m (estimated)",
     "room": bht_room()},
    {"template_id": "tu_mensa_real", "label": "TU Mensa Hardenbergstr., 1st floor ~52 x 54 m (estimated)",
     "room": tu_room()},
]


# --------------------------------------------------------------------------- layout builder
class Builder:
    def __init__(self):
        self.items = []
        self.k = 0

    def add(self, preset, x, y, rot=0, label=None, modes=None, **prop_over):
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


def bht_mensa():
    b = Builder()
    # --- left seating block next to the left window wall (seating on the left side, per student description) ---
    for y in (14.2, 15.8, 17.4, 19.0):
        b.add("two_seat_table", 1.2, y, rot=90)
    b.add("modular_lounge_sofa", 5.0, 14.4)
    b.add("round_table_4", 5.0, 16.6)
    b.add("modular_lounge_sofa", 5.0, 18.8)
    for y in (14.6, 18.4):
        b.add("round_table_4", 8.6, y)
    # --- bottom seating band along the main-entrance facade (door corridor x 11.3-13.7 kept free) ---
    xs = [1.5, 4.5, 7.5, 10.2, 15.0, 18.0, 21.0, 24.0, 27.0, 30.0]
    for x in xs:
        b.add("square_table_6", x, 22.5)
    for x in xs:
        b.add("round_table_4", x, 25.2)
    for x in [0.9, 2.4, 3.9, 5.4, 6.9, 8.4, 9.9, 15.0, 16.5, 18.0, 19.5, 21.0, 22.5, 24.0, 25.5, 27.0, 28.5, 30.0]:
        b.add("two_seat_table", x, 27.7)
    # --- right block between cashier 3 and the dish return / exit stairs ---
    for x, y in [(29.5, 12.5), (32.8, 12.5), (29.5, 15.5), (32.8, 15.5)]:
        b.add("square_table_6", x, y)
    # --- normal tables & chairs at the end of the serving area ---
    for x, y in [(30.8, 6.8), (33.6, 6.8), (30.8, 9.3), (33.6, 9.3)]:
        b.add("standard_table", x, y, rot=90)
    return {
        "layout_id": "bht_mensa",
        "name": "BHT Mensa (Mensa level, approximation)",
        "description": "Arrangement from a student's description and studierendenWERK photos; room size estimated. Free-flow "
                       "serving (4 identical back-wall lines + 2 island lines), cashier lanes with dessert/salad side "
                       "stations, tray carts, entrance stairs left, exit stairs + dish return right from photos and "
                       "student description. Upper gallery seating is not modelled. Furniture counts are estimates.",
        "demand_scale": 1.0,
        "persona_demand": {"P_MASTER_LUNCH_1130": 2.5, "P_PHD_LUNCH_1230": 2.5, "P_EARLY_STUDIER": 1.5,
                           "P_PROJECT_TEAM": 1.0, "P_CALL_SEEKER": 1.0, "P_COFFEE_SOCIAL": 1.2},
        "room": bht_room(),
        "items": b.items,
    }


ISLAND_BENCH = {"label": "Curved island bench (green)",
                "dimensions_m": {"width": 2.2, "depth": 0.6, "height": 0.8},
                "properties": props(), "modes": [mode("all_day", 0, 600, 3, ["eat", "socialize", "solo_study"])]}
WOOD_TABLE_6 = {"label": "Wooden table (6 seats, green chairs)",
                "dimensions_m": {"width": 2.4, "depth": 0.8, "height": 0.75},
                "properties": props(), "modes": [mode("all_day", 0, 600, 6, ALL_TASKS)]}


def _island(b, cx, cy, r):
    import math
    for deg in (25, 52, 79, 106, 133, 160):  # curved bench along the lower half of the island
        t = math.radians(deg)
        b.add(ISLAND_BENCH, round(cx + (r - 0.5) * math.cos(t), 2), round(cy + (r - 0.5) * math.sin(t), 2),
              rot=round(deg + 90, 1))
    for dx in (-2.0, 2.0):
        for dy in (-3.2, -0.6, 2.0):
            b.add("standard_table", cx + dx, cy + dy, label="Island table")


def tu_mensa():
    b = Builder()
    xs = [10.0, 13.5, 17.0, 20.5, 24.0, 27.5, 31.0, 34.5, 38.0, 41.5, 45.0]
    for y in (29.6, 32.2):
        for x in xs:
            if y == 32.2 and abs(x - 24.0) < 1.5 or y == 32.2 and abs(x - 41.5) < 1.5:
                continue  # columns
            b.add(WOOD_TABLE_6, x, y)
    for x in [24.0, 27.5, 31.0, 34.5, 38.0, 41.5, 45.0]:
        b.add(WOOD_TABLE_6, x, 35.6)
    _island(b, 16.0, 40.5, 6.5)
    _island(b, 33.0, 44.0, 6.5)
    for y in (39.0, 42.5, 46.0, 49.5):
        for x in (42.5, 45.5):
            b.add("standard_table", x, y, rot=90)
    for x in [9.0 + 2.8 * k for k in range(11)]:
        b.add("standard_table", x, 52.6, label="Window table")
    for x in (10.0, 13.0, 16.0, 19.0, 22.0):
        b.add("round_table_4", x, 49.2)
    for y in (35.5, 50.5):
        b.add("round_table_4", 4.0, y)
    for x in (10.5, 13.5, 16.5):
        b.add("round_table_4", x, 23.5)
    return {
        "layout_id": "tu_mensa",
        "name": "TU Mensa Hardenbergstraße (1st floor, approximation)",
        "description": "Estimated 1st-floor hall based on photos and the TU accessibility page; entry stairs from the campus side into "
                       "the free-flow serving area (Essen 1/2, Aktionsstand, Pastatheke, Salatbar island), 4 cashiers "
                       "(estimated), dining hall with two round wood-floor islands with curved benches, wooden table "
                       "rows, window tables along the Hardenbergstrasse glass facade, exit stairs + dish return. "
                       "Gallery rooms (82 + 56 seats per TU room database) are not modelled.",
        "demand_scale": 1.0,
        "persona_demand": {"P_MASTER_LUNCH_1130": 3.0, "P_PHD_LUNCH_1230": 3.0, "P_EARLY_STUDIER": 2.0,
                           "P_PROJECT_TEAM": 1.5, "P_CALL_SEEKER": 1.5, "P_COFFEE_SOCIAL": 1.5},
        "room": tu_room(),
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

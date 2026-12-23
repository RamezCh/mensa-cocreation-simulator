import copy
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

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
    # One seat (60 x 60 cm, seat height 40 cm) with a 1.8 m high back that wraps two sides; the same module is set up
    # alone, in pairs across a small table, or four back to back as a cross. A power socket in the armrest; the high
    # back shields some sound (assumed 6 dB, less than a closed pod or a 10 dB curtain, since two sides stay open).
    {"preset_id": "modular_high_back_chair", "label": "Modular high-back chair", "decor": "modular_chair", "color": "#c65a3a",
     "dimensions_m": {"width": 0.6, "depth": 0.6, "height": 1.8},
     # joinable: a group turns and pulls neighbouring modular chairs together (pairs, a cross of four, a circle)
     "properties": props(has_power=True, acoustic_loss_db=6.0, circular_repo_item=True, daisy_chain=True, joinable=True),
     "modes": [mode("all_day", 0, 600, 1, ["solo_study", "call", "socialize", "eat"])]},
    # The same module laid down: the small L side rests on the floor and the big L side (the 1.8 m back) becomes the
    # desk top, 1.8 x 0.6 m at 0.6 m high. The standing panel closes one long side; the other is open for the legs, so
    # chairs go on that side only. Pieces join into bigger tables (closed sides back to back, or end to end).
    # Set out for one person or for two side by side. Lying down it no longer
    # shields sound; the socket in the armrest still works.
    {"preset_id": "modular_chair_table_single", "label": "Modular chair as table (1 person)", "decor": "modular_table",
     "color": "#c65a3a", "chairs_one_side": True, "dimensions_m": {"width": 1.8, "depth": 0.6, "height": 0.6},
     "properties": props(has_power=True, circular_repo_item=True, daisy_chain=True),
     "modes": [mode("all_day", 0, 600, 1, ["solo_study", "call", "eat"])]},
    {"preset_id": "modular_chair_table_double", "label": "Modular chair as table (2 people)", "decor": "modular_table",
     "color": "#c65a3a", "chairs_one_side": True, "dimensions_m": {"width": 1.8, "depth": 0.6, "height": 0.6},
     "properties": props(has_power=True, circular_repo_item=True, daisy_chain=True),
     "modes": [mode("all_day", 0, 600, 2, ["solo_study", "group_work", "socialize", "eat"])]},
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


def _bht_acoustics():
    cal = DATA / "calibration_bht_mensa.json"
    c = json.loads(cal.read_text()) if cal.exists() else {}
    return {"ambient_db": c.get("ambient_db", 45.0), "absorption_gamma": c.get("absorption_gamma", 1.5)}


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
        "ceiling_height_m": 3.6, "ceiling_baffles": False, "features": f,
        # background level and how quickly sound fades: from a sound measurement once there is one
        # (scripts/calibrate_bht_noise.py), else the defaults
        **_bht_acoustics(),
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
        "persona_set": "bht_mensa",   # visitors from the BHT Mensa survey (scripts/build_bht_personas.py)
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


import math as _m
from tu_hub_plans import PLANS as HUB


def outline_polygon(points, radii):
    """Same flattening as the editor (frontend/src/shapes.ts): corners with a radius become 15-degree arcs."""
    n = len(points)

    def fillet(i, r):
        P, A, B = points[i], points[(i - 1) % n], points[(i + 1) % n]
        la, lb = _m.dist(A, P), _m.dist(B, P)
        if r <= 0 or la < 1e-6 or lb < 1e-6:
            return [P]
        u = ((A[0] - P[0]) / la, (A[1] - P[1]) / la)
        v = ((B[0] - P[0]) / lb, (B[1] - P[1]) / lb)
        th = _m.acos(max(-1, min(1, u[0] * v[0] + u[1] * v[1])))
        if th > _m.pi - 1e-3 or th < 1e-3:
            return [P]
        rr = min(r, min(la, lb) / 2 * _m.tan(th / 2))
        t = rr / _m.tan(th / 2)
        T1 = (P[0] + u[0] * t, P[1] + u[1] * t)
        T2 = (P[0] + v[0] * t, P[1] + v[1] * t)
        bl = _m.hypot(u[0] + v[0], u[1] + v[1]) or 1
        h = rr / _m.sin(th / 2)
        C = (P[0] + (u[0] + v[0]) / bl * h, P[1] + (u[1] + v[1]) / bl * h)
        a1 = _m.atan2(T1[1] - C[1], T1[0] - C[0])
        d = _m.atan2(T2[1] - C[1], T2[0] - C[0]) - a1
        while d > _m.pi:
            d -= 2 * _m.pi
        while d <= -_m.pi:
            d += 2 * _m.pi
        steps = max(2, _m.ceil(abs(d) / (_m.pi / 12)))
        return [(C[0] + rr * _m.cos(a1 + d * k / steps), C[1] + rr * _m.sin(a1 + d * k / steps)) for k in range(steps + 1)]

    out = []
    for i in range(n):
        for p in fillet(i, radii[i]):
            q = [round(p[0], 3), round(p[1], 3)]
            if not out or _m.dist(out[-1], q) > 2e-3:
                out.append(q)
    if len(out) > 3 and _m.dist(out[0], out[-1]) <= 2e-3:
        out.pop()
    return out


# TU Mensa hub (room 070) from the architect's plans: 1 grid cell = 0.625 m. x = 0 is the inside of the west
# glass, y = 0 the inside of the north glass. Everything inside the outer walls is floor (hall, glass vestibule,
# the area behind the counter, the store room); interior walls are wall features with door gaps. The dotted box
# south-west of the room is the outside landing of the spiral stairs to the street, reached through the door.
TU_W, TU_NOTCH_Y, TU_E = 10.31, 3.575, 12.66            # hall east glass, notch, east wing glass
TU_S = 11.46                                             # south walls (east wing glass and store room)
TU_STORE_X = 5.942                                       # store room west wall (inside face)
TU_COUNTER = (2.567, 9.3, 5.483, 6.067)                  # counter x0, x1, front, back
TU_DOOR = (2.5, 3.25, 7.942)                             # door to the stairs x0, x1 and the south wall
TU_OUT = (-1.917, 8.875, 4.867, 14.675)                  # dotted box around the stairs: x0, y0, x1, y1
TU_STAIR = (2.23, 12.32, 1.42)
TU_VEST = (11.58, 5.54, 7.81)                            # vestibule inner door line x, north and south wall centres
TU_R, TU_R2, TU_R3 = 1.1, 1.05, 0.97
TU_OUTLINE = [
    ([0, 0], TU_R), ([TU_W, 0], TU_R), ([TU_W, TU_NOTCH_Y], 0), ([TU_E, TU_NOTCH_Y], TU_R2),
    ([TU_E, TU_S], TU_R2), ([TU_STORE_X, TU_S], TU_R3), ([TU_STORE_X, TU_DOOR[2]], 0),
    ([TU_DOOR[1], TU_DOOR[2]], 0), ([TU_DOOR[1], TU_OUT[1]], 0), ([TU_OUT[2], TU_OUT[1]], 0),
    ([TU_OUT[2], TU_OUT[3]], 0), ([TU_OUT[0], TU_OUT[3]], 0), ([TU_OUT[0], TU_OUT[1]], 0),
    ([TU_DOOR[0], TU_OUT[1]], 0), ([TU_DOOR[0], TU_DOOR[2]], 0), ([0, TU_DOOR[2]], TU_R),
]
TU_CY = round((TU_COUNTER[2] + TU_COUNTER[3]) / 2, 3)
# Room edges that are not walls: the path from the door and the dotted line around the stairs. Drawn dashed.
TU_OPEN_EDGES = [
    [TU_DOOR[1], TU_DOOR[2], TU_DOOR[1], TU_OUT[1]], [TU_DOOR[0], TU_OUT[1], TU_DOOR[0], TU_DOOR[2]],
    [TU_DOOR[1], TU_OUT[1], TU_OUT[2], TU_OUT[1]], [TU_OUT[2], TU_OUT[1], TU_OUT[2], TU_OUT[3]],
    [TU_OUT[2], TU_OUT[3], TU_OUT[0], TU_OUT[3]], [TU_OUT[0], TU_OUT[3], TU_OUT[0], TU_OUT[1]],
    [TU_OUT[0], TU_OUT[1], TU_DOOR[0], TU_OUT[1]],
]
# Interior walls as drawn: (label, thickness, points). Gaps are the doors.
# The hub has no food service any more: the counter line is a light partition that closes the lounge (the box the
# architect draws behind it); the lounge's only entrance is the gap at its south-west corner, and a door leads on
# into the storage room, which has its own door to the east wing.
TU_LOUNGE = (2.6, 9.25, TU_COUNTER[2] + 0.05, TU_DOOR[2] - 0.05)              # lounge interior x0, x1, y0, y1
TU_COUNTER_CURTAIN = [[2.62, round(TU_COUNTER[2] + 0.12, 3)], [9.27, round(TU_COUNTER[2] + 0.12, 3)]]
TU_WALLS = [
    ("Steel serving counter (low, stays in place)", 0.08, [[2.529, TU_COUNTER[2]], [9.34, TU_COUNTER[2]]]),
    ("Lounge partition (west)", 0.075, [[2.529, TU_COUNTER[2]], [2.529, 6.958]]),
    ("Lounge partition (east)", 0.07, [[9.34, TU_COUNTER[2]], [9.34, TU_DOOR[2]]]),
    ("Wall", 0.16, [[9.296, TU_DOOR[2]], [9.296, 8.742]]),
    ("Wall", 0.135, [[7.175, TU_DOOR[2]], [7.175, 8.742]]),
    ("Storage room wall (north)", 0.15, [[TU_STORE_X, 8.742], [6.142, 8.742]]),
    ("Storage room wall (north)", 0.15, [[6.892, 8.742], [10.575, 8.742]]),
    ("Storage room wall (east)", 0.15, [[10.5, 8.742], [10.5, 9.39]]),
    ("Storage room wall (east)", 0.15, [[10.5, 10.27], [10.5, TU_S]]),
    ("Vestibule wall (north)", 0.19, [[TU_VEST[0], TU_VEST[1]], [TU_E, TU_VEST[1]]]),
    ("Vestibule wall (south)", 0.2, [[TU_VEST[0], TU_VEST[2]], [TU_E, TU_VEST[2]]]),
]
CURTAIN_LOSS_DB = 10.0   # acoustic curtain: about half as loud behind it


def tu_room():
    y = TU_CY
    pts = [p for p, _ in TU_OUTLINE]
    radii = [r for _, r in TU_OUTLINE]
    vy = round((TU_VEST[1] + TU_VEST[2]) / 2, 3)
    f = [
        {"id": "D1", "type": "entry_door", "label": "Main entrance (outer vestibule doors, from the building)", "x": TU_E,
         "y": vy, "width_m": 2.07, "role": "both", "rotation_deg": 90, "swing": -1, "hinge": "both"},
        {"id": "D2", "type": "entry_door", "label": "Door to the spiral stairs", "x": round((TU_DOOR[0] + TU_DOOR[1]) / 2, 3),
         "y": TU_DOOR[2], "width_m": round(TU_DOOR[1] - TU_DOOR[0], 2), "role": "internal", "rotation_deg": 0,
         "swing": -1, "hinge": "start"},
        {"id": "D3", "type": "entry_door", "label": "Inner vestibule doors", "x": 11.65, "y": vy, "width_m": 2.07,
         "role": "internal", "rotation_deg": 90, "swing": -1, "hinge": "both"},
        {"id": "D4", "type": "entry_door", "staff_only": True, "label": "Door from the lounge to the storage room (staff only)", "x": 6.517, "y": 8.742, "width_m": 0.75,
         "role": "internal", "rotation_deg": 0, "swing": -1, "hinge": "start"},
        {"id": "D5", "type": "entry_door", "staff_only": True, "label": "Storage room door (east, staff only)", "x": 10.5, "y": 9.83, "width_m": 0.88,
         "role": "internal", "rotation_deg": 90, "swing": 1, "hinge": "start"},
        {"id": "ST1", "type": "stairs", "label": "Spiral stairs (to the street)", "x": TU_STAIR[0], "y": TU_STAIR[1],
         "radius_m": TU_STAIR[2], "width_m": 2 * TU_STAIR[2], "depth_m": 2 * TU_STAIR[2], "role": "both",
         "landing_x": 2.87, "landing_y": 10.45, "capacity_ppm": 18.0, "rise_m": 3.0},
        # No food service: the hub is a co-creation and co-working space. The old steel counter stays (it can't be
        # removed) with a curtain on the lounge side against the noise of the hall. Inside the lounge: two snack
        # machines against the counter, a water fountain by the entrance and a coffee machine at the south wall.
        # Snack and coffee machines take cash, coins or card; the water fountain is free. The storage room stays empty.
        {"id": "CT0", "type": "curtain", "label": "Curtain along the counter (lounge side)", "acoustic_loss_db": CURTAIN_LOSS_DB,
         "outline": {"kind": "polygon", "open": True, "points": TU_COUNTER_CURTAIN, "radii": []}, "vertices_m": TU_COUNTER_CURTAIN},
        {"id": "M1", "type": "station", "station_kind": "vending", "label": "Snack machine",
         "x": 3.75, "y": 5.95, "rotation_deg": 0, "width_m": 0.9, "depth_m": 0.8, "queue_dir_deg": 90, "queue_capacity": 4},
        {"id": "M2", "type": "station", "station_kind": "vending", "label": "Snack and drinks machine",
         "x": 4.75, "y": 5.95, "rotation_deg": 0, "width_m": 0.9, "depth_m": 0.8, "queue_dir_deg": 90, "queue_capacity": 4},
        {"id": "M3", "type": "station", "station_kind": "water", "label": "Water fountain (free)",
         "x": 4.4, "y": 7.68, "rotation_deg": 0, "width_m": 0.8, "depth_m": 0.4, "queue_dir_deg": 270, "queue_capacity": 3},
        # A second machine corner in the hall, against the outside of the lounge's east wall, facing the main entrance:
        # coffee is what people buy most (about twice the snacks), so it has two coffee machines and a snack
        # machine; one water fountain (in the lounge) is enough, it is never busy. Storage doors are staff only.
        {"id": "M5", "type": "station", "station_kind": "coffee", "label": "Coffee machine (entrance)",
         "x": 9.72, "y": 5.9, "rotation_deg": 90, "width_m": 0.65, "depth_m": 0.6, "queue_dir_deg": 0,
         "service_s_per_person": 40, "queue_capacity": 5},
        {"id": "M6", "type": "station", "station_kind": "coffee", "label": "Coffee machine 2 (entrance)",
         "x": 9.72, "y": 6.65, "rotation_deg": 90, "width_m": 0.65, "depth_m": 0.6, "queue_dir_deg": 0,
         "service_s_per_person": 40, "queue_capacity": 5},
        {"id": "M7", "type": "station", "station_kind": "vending", "label": "Snack machine (entrance)",
         "x": 9.82, "y": 7.45, "rotation_deg": 90, "width_m": 0.9, "depth_m": 0.8, "queue_dir_deg": 0, "queue_capacity": 4},  # the line still leaves over 1 m free in front of the main door
        {"id": "M4", "type": "station", "station_kind": "coffee", "label": "Coffee machine",
         "x": 8.4, "y": 8.37, "rotation_deg": 0, "width_m": 0.65, "depth_m": 0.6, "queue_dir_deg": 270,   # back against the storage wall, people stand in the lounge
         "service_s_per_person": 40, "queue_capacity": 5},
        {"id": "C1", "type": "column", "label": "Concrete column", "x": 5.17, "y": 0.42, "radius_m": 0.31, "width_m": 0.625},
        {"id": "W1", "type": "window_wall", "label": "Glass facade (north)", "x1": TU_R, "y1": 0.0, "x2": round(TU_W - TU_R, 2), "y2": 0.0},
        {"id": "W2", "type": "window_wall", "label": "Glass facade (west)", "x1": 0.0, "y1": TU_R, "x2": 0.0, "y2": round(TU_DOOR[2] - TU_R, 2)},
        {"id": "W3", "type": "window_wall", "label": "Glass facade (east)", "x1": TU_W, "y1": TU_R, "x2": TU_W, "y2": TU_NOTCH_Y},
        {"id": "W4", "type": "window_wall", "label": "Glass facade (east wing)", "x1": TU_E, "y1": 7.92,
         "x2": TU_E, "y2": round(TU_S - TU_R2, 2)},
        {"id": "ZO", "type": "zone", "label": "Outside (stairs from the street)", "color": "#ebe8e2", "label_at": [1.45, 14.25],
         "outline": {"kind": "polygon", "points": [[TU_OUT[0], TU_OUT[1]], [TU_OUT[2], TU_OUT[1]],
                                                    [TU_OUT[2], TU_OUT[3]], [TU_OUT[0], TU_OUT[3]]], "radii": []},
         "vertices_m": [[TU_OUT[0], TU_OUT[1]], [TU_OUT[2], TU_OUT[1]], [TU_OUT[2], TU_OUT[3]], [TU_OUT[0], TU_OUT[3]]],
         "x": round((TU_OUT[0] + TU_OUT[2]) / 2, 3), "y": round((TU_OUT[1] + TU_OUT[3]) / 2, 3),
         "width_m": round(TU_OUT[2] - TU_OUT[0], 3), "depth_m": round(TU_OUT[3] - TU_OUT[1], 3)},
        {"id": "P1", "type": "power_outlet", "x": 0.0, "y": 3.0},
        {"id": "P2", "type": "power_outlet", "x": TU_W, "y": 2.4},
    ]
    for k, (label, t, wpts) in enumerate(TU_WALLS):
        f.append({"id": f"WL{k + 1}", "type": "wall", "label": label, "width_m": t,
                  "outline": {"kind": "polygon", "open": True, "points": wpts, "radii": []}, "vertices_m": wpts})
    return {
        "shape": "custom_polygon",
        "outline": {"kind": "polygon", "points": pts, "radii": radii},
        "vertices_m": outline_polygon(pts, radii),
        "open_edges": TU_OPEN_EDGES,
        "ceiling_height_m": 3.0, "ambient_db": 45.0, "absorption_gamma": 1.5, "ceiling_baffles": False,
        "features": f,
    }


BLUE = "#6f93b8"
TERRACE_WOOD = "#b07a4a"
TU_TABLE = {"label": "Cafeteria table, 2 chairs (blue frame)", "color": BLUE, "seating": "chairs",
            "chairs_one_side": True, "dimensions_m": {"width": 1.2, "depth": 0.6, "height": 0.75},
            "properties": props(joinable=True), "modes": [mode("all_day", 0, 600, 2, ALL_TASKS)]}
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

MOD = 0.445
CHAIR_COLOR = "#ffffff"


def _chair(label, tasks):
    return {"label": label, "seating": "none", "color": CHAIR_COLOR,
            "dimensions_m": {"width": 0.45, "depth": 0.45, "height": 0.85},
            "properties": props(joinable=True), "modes": [mode("all_day", 0, 600, 1, tasks)]}


EVENT_CHAIR = _chair("Event chair", ["socialize", "solo_study", "eat"])
INFORMAL_CHAIR = _chair("Informal chair", ["socialize", "eat", "call", "solo_study"])
LOUNGE_CHAIR = _chair("Lounge chair", ["socialize", "solo_study", "call", "eat"])
GAME_CHAIR = _chair("Games chair", ["socialize", "group_work", "eat"])
SPECTATOR_CHAIR = _chair("Spectator chair", ["socialize", "eat"])
AUDIENCE_CHAIR = _chair("Audience chair", ["socialize", "eat", "solo_study"])
TALK_CHAIR = _chair("Audience chair", ["solo_study", "socialize", "eat"])
NOOK_DESK = {"label": "Study desk (curtained nook)", "seating": "chairs", "chairs_one_side": True, "color": CHAIR_COLOR,
             "dimensions_m": {"width": 1.2, "depth": 0.62, "height": 0.75},
             "properties": props(has_writable_surface=True), "modes": [mode("all_day", 0, 600, 1, ["solo_study", "call"])]}
GROUP_TABLE = {"label": "Group work table", "seating": "chairs", "color": CHAIR_COLOR,
               "dimensions_m": {"width": 1.9, "depth": 1.0, "height": 0.75},
               "properties": props(has_writable_surface=True, joinable=True),
               "modes": [mode("all_day", 0, 600, 6, ["group_work", "solo_study", "eat", "socialize"])]}
TABLE_TENNIS = {"label": "Table tennis table", "seating": "none", "color": "#f4f6f3",
                "dimensions_m": {"width": 1.525, "depth": 2.74, "height": 0.76},
                "properties": props(), "modes": [mode("all_day", 0, 600, 2, ["socialize"])]}


def _stage(b, spec, label):
    x, y, nx, ny = spec
    it = b.add({"label": label, "color": "#ece8e1", "dimensions_m": {"width": round(nx * MOD, 3), "depth": round(ny * MOD, 3), "height": 0.4},
                "properties": props(), "modes": []}, x, y)
    it["decor"] = "stage"
    it["modules"] = [nx, ny]
    return it


def _chairs(b, preset, rows):
    for x, y, r in rows:
        b.add(preset, x, y, rot=r)


def _modular_chairs(b, rows, power=True, step=5):
    """Seats the architect draws as single chairs, set as modular high-back chairs instead. Chairs drawn as a group
    turn their open corner (the seat; the back is the L on the other two sides) towards the middle of the group, in
    steps of `step` degrees."""
    rot_of = {}
    for g in _groups([tuple(r) for r in rows]):
        if len(g) < 2:
            continue
        gx, gy = sum(c[0] for c in g) / len(g), sum(c[1] for c in g) / len(g)
        for c in g:
            rot_of[c] = round((_m.degrees(_m.atan2(gy - c[1], gx - c[0])) - 45) / step) * step % 360
    for x, y, r in rows:
        r = rot_of.get((x, y, r), r)
        mc = b.add("modular_high_back_chair", x, y, rot=r, **({} if power else {"has_power": False}))
        mc["decor"] = "modular_chair"


def _arrangement(b, cx, cy, parts, kind, gid, power=True):
    """A ready-made arrangement of modular chairs (as the library places it): the pieces share a group_id."""
    for dx, dy, rot in parts:
        mc = b.add("modular_high_back_chair", round(cx + dx, 2), round(cy + dy, 2), rot=rot,
                   **({"joinable": False} if kind == "cross" else {}),   # a cross is four separate seats
                   **({} if power else {"has_power": False}))            # no outlet within cable reach
        mc.update(decor="modular_chair", arrangement=kind, group_id=gid,
                  label="Modular chair (sofa)" if kind == "sofa" else "Modular chair (cross)")


def _sofa(b, cx, cy, facing, gid, power=True):
    """Two modular chairs with their L sides together: one long back, closed ends, two seats side by side.
    facing: where the seats look; the back is on the other side (put it against a wall)."""
    parts = {"south": [(-0.3, 0, 0), (0.3, 0, 90)],      # back to the north
             "north": [(-0.3, 0, 270), (0.3, 0, 180)],   # back to the south
             "east": [(0, -0.3, 0), (0, 0.3, 270)],      # back to the west
             "west": [(0, -0.3, 90), (0, 0.3, 180)]}[facing]   # back to the east
    _arrangement(b, cx, cy, parts, "sofa", gid, power)


def _cross(b, cx, cy, gid):
    """Four modular chairs with all backs in the middle and the seats facing out: four separate seats."""
    _arrangement(b, cx, cy, [(-0.3, -0.3, 180), (0.3, -0.3, 270), (0.3, 0.3, 0), (-0.3, 0.3, 90)], "cross", gid)


def _groups(pts, r=1.6):
    """Chairs within r metres of each other, as groups (the architect draws them in small clusters)."""
    out = []
    for c in pts:
        for g in out:
            if any(_m.hypot(c[0] - o[0], c[1] - o[1]) < r for o in g):
                g.append(c)
                break
        else:
            out.append([c])
    return out


def _curtains(rows, start=1):
    out = []
    for k, pts in enumerate(rows):
        out.append({"id": f"CT{start + k}", "type": "curtain", "label": "Curtain", "acoustic_loss_db": CURTAIN_LOSS_DB,
                    "outline": {"kind": "polygon", "open": True, "points": pts, "radii": []}, "vertices_m": pts})
    return out


def _area(zid, label, cx, cy, r):
    o = {"kind": "ellipse", "cx": cx, "cy": cy, "rx": r, "ry": r}
    pts = [[round(cx + r * _m.cos(2 * _m.pi * k / 40), 3), round(cy + r * _m.sin(2 * _m.pi * k / 40), 3)] for k in range(40)]
    return {"id": zid, "type": "zone", "label": label, "outline": o, "vertices_m": pts,
            "x": cx, "y": cy, "width_m": round(2 * r, 2), "depth_m": round(2 * r, 2)}


def _zone(zid, kind, label, x0, y0, x1, y1, on=False):
    return {"id": zid, "kind": kind, "label": label, "x": round((x0 + x1) / 2, 2), "y": round((y0 + y1) / 2, 2),
            "width_m": round(x1 - x0, 2), "depth_m": round(y1 - y0, 2), "default_on": on}


TU_BASE_DESC = ("Room 070 (the former TU Mensa hub), now a co-creation and co-working space without food service, as drawn "
                "by the architect: glass facade with rounded corners, one concrete column at the north glass, a lounge where "
                "the counter used to be (closed by light partitions, entered at its south-west corner), the storage room behind "
                "it with its two doors, and the glass vestibule with inner and outer double doors (the main entrance, from the "
                "building). The spiral stairs outside the south-west door are the way up from the street. In the lounge behind the old "
                "counter, which stays as a low steel wall with a curtain on the lounge side: two snack machines, a free water "
                "fountain and a coffee machine (snack and coffee machines take cash, coins or card). The storage room is empty. "
                "Wavy lines on the plans are curtains: people can push through them but prefer not to, and they take about "
                "10 dB off sound passing through.")

TU_CLOSE = 720                  # the hub is open 08:00-20:00


SOFA = {**P["modular_lounge_sofa"], "label": "Lounge sofa", "color": "#b8866b",
        "modes": [mode("all_day", 0, 600, 3, ["socialize", "eat", "solo_study"])]}
ARMCHAIR = {**P["lounge_armchair"], "label": "Lounge armchair", "color": "#b8866b"}
COFFEE_TABLE = {"label": "Coffee table", "color": WOOD, "dimensions_m": {"width": 1.0, "depth": 0.5, "height": 0.4},
                "properties": props(), "modes": []}
TABLE_SOCCER = {"label": "Table soccer", "seating": "none", "color": "#6f9a5a",
                "dimensions_m": {"width": 1.4, "depth": 0.75, "height": 0.9},
                "properties": props(), "modes": [mode("all_day", 0, 600, 4, ["socialize"])]}


def _tu_lounge(b, kind):
    """Furniture for the lounge (the box behind the old counter). The machines are part of the room; the strip along
    the south side stays free as the way from the entrance to the storage room door."""
    if kind == "sofas":
        b.add(SOFA, 7.9, 6.0)
        b.add(ARMCHAIR, 6.35, 6.0)
        b.add(COFFEE_TABLE, 7.9, 6.8)
    elif kind == "table_soccer":
        ts = b.add(TABLE_SOCCER, 6.5, 6.55)
        ts["decor"] = "table_soccer"
        b.add(ARMCHAIR, 8.6, 6.0)
    elif kind == "table_tennis":
        tt = b.add(TABLE_TENNIS, 7.25, 6.35, rot=90)
        tt["decor"] = "table_tennis"


HUB = {k: v for k, v in HUB.items()}
SCENARIOS = {
    "quiet_active": ("Quiet and active", "1",
                     "A small group event and quiet individual activities take place side by side.",
                     "Event Seating · Quiet Study · Informal Seating"),
    "live_music": ("Live music", "2",
                   "The hub opens up for a live music event, with a central performance area and informal seating around it.",
                   "Performance Area · Audience Seating · Social Area"),
    "collab_work": ("Group and focused work", "3",
                    "Shared tables support group work, while separate study nooks offer privacy for focused work.",
                    "Group Work Tables · Individual Study Nooks"),
    "games": ("Games and recreation", "4",
              "Separate areas let students play table tennis, gather for small-group games, or relax at the same time.",
              "Table Tennis · Small-Group Games · Lounge Seating"),
    "talks": ("Talks and presentations", "5",
              "The hub becomes one shared gathering space, with audience seating arranged around a single stage.",
              "Stage · Audience Seating"),
}


MODULAR_SIDE_TABLE = {"label": "Side table (modular chair)", "color": WOOD,
                      "dimensions_m": {"width": 0.5, "depth": 0.5, "height": 0.72}, "properties": props(), "modes": []}


def _modular_nook(b, x, y, rot, power=True):
    """Where the architect draws a study desk in a curtained nook, the comparison puts one modular high-back chair
    with its small side table (as in the photos): same spot, same direction, one seat."""
    a = _m.radians(rot)
    ux, uy = _m.cos(a), _m.sin(a)                    # along the desk's long side
    mc = b.add("modular_high_back_chair", round(x - 0.28 * ux, 2), round(y - 0.28 * uy, 2), rot=rot,
               **({} if power else {"has_power": False}))   # no outlet within cable reach: socket stays unused
    mc["decor"] = "modular_chair"
    b.add(MODULAR_SIDE_TABLE, round(x + 0.33 * ux, 2), round(y + 0.33 * uy, 2), rot=rot)


# ---------------------------------------------------------------------------------------------------------------
# Visitors of the TU Co-Creation Hub, from the Sustain.ALL Hub student survey (20 answers, 12 Dec 2026).
# The hub opens 08:00-20:00 (minute 0 = 08:00, 720 = 20:00). What the survey says and how it is used:
#  - main use (multiple answers, 46 picks): individual study / calls 17, group work 12, meeting people / breaks 9,
#    chilling and eating own food 6, events 2  -> the share of visitors of each persona below
#  - arrival (24 picks): 10-12 9, 12-14 6, 14-16 6, 16-18 3; 08-10 and 18-20 were not offered as answers, so they
#    get a small share (assumption); events and meetups in the evening come from the "evening meetups" persona
#  - group size: 1 x4, 2 x4, 3-4 x10, over 4 x2
#  - time per visit: study alone mostly 40 min-2 h, group work 40-60 min, eating under 20 min, coffee/socialising
#    under 40 min, calls under 20 min (6 of 20 make none)
#  - seat search before giving up: under 5 min 11, 5-10 min 5, leave at once 4  -> patience 2-4 min
#  - where to sit (38 picks): wall/window 13, quiet area 12, couch 6, chairs 3, no preference 2, near entrance 2
#  - needed: sofas 15, small desks 14, power outlets 13 (-> solo studiers and teams need a socket)
#  - quiet space for individual work and calls is what is missing most (12 of 20) -> low noise limit for solo
# Visitor numbers are not in the survey: TU is a big campus, so at least 500 visitors a day (assumption).
# Noise tolerance is not asked either: limits follow the Mensa personas (quiet study 62 dB, teams 70 dB), and
# long stays recover from loud moments (stress falls 0.5 per quiet minute), so a 2-hour visit is not ended by
# a few loud minutes (assumption).
def _win(*w):
    return [{"start_min": a, "end_min": b, "weight": x} for a, b, x in w]


def _hub(pid, name, colour, groups, wins, sizes, variants, noise, seat, **kw):
    base = {"persona_id": pid, "name": name, "category": "TU hub visitor", "color": colour,
            "daily_group_count_mean": groups, "arrival_windows": wins, "group_size_probs": sizes,
            "activity_sequence": variants[0]["sequence"], "activity_variants": variants,
            "noise_limit_db": noise, "seat_preferences": seat, "price_group": "student",
            "station_probs": {"coffee": kw.pop("coffee", 0.35), "water": kw.pop("water", 0.25)},
            "own_food_prob": kw.pop("own_food", 0.5), "has_cash_prob": 1.0, "forget_topup_prob": 0.0,
            "balance_mean_eur": 20.0, "max_spend_eur": 5.0}
    base.update(kw)
    return base


def _step(task, mean, std, prob=1.0, purchase=None):
    st = {"task": task, "dwell_mean_min": mean, "dwell_std_min": std, "probability": prob}
    if purchase:
        st["purchase"] = purchase
    return st


HUB_DAY = (0, 120, 0.06), (120, 240, 0.36), (240, 360, 0.24), (360, 480, 0.24), (480, 600, 0.08), (600, 690, 0.02)
TU_HUB_PERSONAS = [
    _hub("P_HUB_SOLO", "Solo studier (quiet work, calls)", "#4C78A8", 133, _win(*HUB_DAY),
         {"1": 0.75, "2": 0.25},
         [{"weight": 0.6, "sequence": [_step("solo_study", 75, 30, purchase="none"), _step("call", 12, 5, 0.45, "none"),
                                       _step("eat", 15, 5, 0.35, "meal")]},
          {"weight": 0.4, "sequence": [_step("solo_study", 130, 35, purchase="none"), _step("call", 15, 6, 0.4, "none"),
                                       _step("eat", 15, 5, 0.5, "meal")]}],
         62.0, {"quiet_back": 0.42, "by_the_wall": 0.4, "lounge": 0.08, "anywhere": 0.07, "near_entrance": 0.03},
         needs_power=True, balk_patience_min=3, stress_patience_min=15, stress_recovery_per_min=0.5, coffee=0.45, own_food=0.6),
    _hub("P_HUB_TEAM", "Project team (group work)", "#F58518", 35,
         _win((0, 120, 0.04), (120, 240, 0.34), (240, 360, 0.26), (360, 480, 0.26), (480, 600, 0.08), (600, 690, 0.02)),
         {"2": 0.15, "3": 0.35, "4": 0.35, "5": 0.15},
         [{"weight": 1.0, "sequence": [_step("group_work", 60, 20, purchase="none"), _step("socialize", 15, 8, 0.4, "snack"),
                                       _step("group_work", 40, 15, 0.45, "none")]}],
         70.0, {"anywhere": 0.35, "by_the_wall": 0.35, "quiet_back": 0.15, "lounge": 0.1, "near_entrance": 0.05},
         needs_power=True, balk_patience_min=4, stress_patience_min=15, stress_recovery_per_min=0.5, coffee=0.35, own_food=0.4),
    _hub("P_HUB_BREAK", "Break between classes (eat, coffee, talk)", "#54A24B", 35,
         _win((0, 120, 0.04), (120, 240, 0.25), (240, 360, 0.36), (360, 480, 0.25), (480, 600, 0.08), (600, 690, 0.02)),
         {"2": 0.3, "3": 0.4, "4": 0.3},
         [{"weight": 1.0, "sequence": [_step("eat", 15, 5, 0.7, "meal"), _step("socialize", 25, 10, purchase="snack")]}],
         75.0, {"lounge": 0.4, "by_the_wall": 0.25, "anywhere": 0.25, "near_entrance": 0.1},
         balk_patience_min=2, stress_patience_min=15, coffee=0.5, own_food=0.45),
    _hub("P_HUB_LOUNGE", "Lounge time (own food, reading, chilling)", "#B279A2", 41, _win(*HUB_DAY),
         {"1": 0.55, "2": 0.45},
         [{"weight": 1.0, "sequence": [_step("eat", 18, 6, 0.75, "meal"), _step("solo_study", 35, 15, purchase="none"),
                                       _step("socialize", 15, 8, 0.4, "none")]}],
         66.0, {"lounge": 0.5, "by_the_wall": 0.25, "quiet_back": 0.15, "anywhere": 0.1},
         balk_patience_min=3, stress_patience_min=15, stress_recovery_per_min=0.5, coffee=0.3, own_food=0.75),
    # Evening meetups (language café, game or film night, peer study session): 15 of 20 want to join at least one
    # kind of event; the hub is open until 20:00, so they come after the last classes (assumption).
    _hub("P_HUB_EVENING", "Evening meetup (language café, game night)", "#E45756", 13,
         _win((450, 540, 0.45), (540, 630, 0.55)),
         {"3": 0.3, "4": 0.35, "5": 0.2, "6": 0.15},
         [{"weight": 1.0, "sequence": [_step("socialize", 70, 25, purchase="snack"), _step("group_work", 30, 10, 0.3, "none")]}],
         78.0, {"lounge": 0.35, "anywhere": 0.45, "near_entrance": 0.2},
         balk_patience_min=4, stress_patience_min=20, coffee=0.3, own_food=0.3),
]


def _tu_blocks_modular(b, y, x0, n):
    """The same footprint as _tu_blocks (two small tables face to face, 4 seats), set with modular high-back chairs:
    two pairs side by side, each pair facing across a small side table. The L-shaped backs close the outer sides."""
    for k in range(n):
        x = round(x0 + 0.6 + 1.2 * k, 2)
        for dx, rot_n, rot_s in ((-0.3, 0, 270), (0.3, 90, 180)):   # back to the north/south and the outer side
            for dy, rot in ((-0.56, rot_n), (0.56, rot_s)):
                mc = b.add("modular_high_back_chair", round(x + dx, 2), round(y + dy, 2), rot=rot)
                mc["decor"] = "modular_chair"
            b.add(MODULAR_SIDE_TABLE, round(x + dx, 2), y)


# What happens on the stages (minutes after 08:00). Assumption: the survey asks for events but not for times. Without an
# event the seats in front of a stage are used like all others.
STAGE_PROGRAMME = {
    "quiet_active": [{"start_min": 570, "end_min": 630, "kind": "talk", "title": "Evening talk"}],
    "talks": [{"start_min": 240, "end_min": 285, "kind": "talk", "title": "Lunch talk"},
              {"start_min": 390, "end_min": 435, "kind": "talk", "title": "Project presentations"},
              {"start_min": 570, "end_min": 660, "kind": "talk", "title": "Evening lecture"}],
    "live_music": [{"start_min": 600, "end_min": 690, "kind": "music", "title": "Live music"}],
}


def tu_layout(preset, modular=False):
    b = Builder()
    zones, feats = [], []
    extra = {"demand_scale": 1.0}
    lounge = "sofas"
    if preset == "mensa":
        for x0, n in ((0.4, 2), (3.4, 1), (5.9, 2), (8.85, 1)):
            if modular:   # the square chair corners need 10 cm more room at the rounded north-east corner
                _tu_blocks_modular(b, 1.25, x0 - 0.1 if x0 > 8 else x0, n)
            else:
                _tu_blocks(b, 1.25, x0, n)
        for x0, n in ((0.4, 2), (3.0, 1), (5.25, 2), (8.15, 1)):
            _tu_blocks(b, 3.6, x0, n)
        zones = [_zone("Z_CALM_WINDOW", "calm", "Calm window row", 0.0, 0.0, TU_W, 2.4),
                 _zone("Z_LOUD_COUNTER", "loud", "Loud row by the machines", 0.0, 2.4, TU_W, 4.0)]
        name, label = "TU Co-Creation Hub – Co-working", "Co-working"
        desc = (" Everyday co-working: the hall keeps its 24 small tables with two chairs on one side, set face to face "
                "in pairs and pushed into rows (48 seats); a party that does not fit one table takes the free touching "
                "tables next to it. Sofas in the lounge.")
    elif preset == "hackathon":
        for y, xs in ((1.25, (1.3, 3.1, 6.75)), (3.6, (1.2, 3.0, 6.4))):
            for x in xs:
                b.add(TU_TEAM, x, y)
        b.add(TU_SCREEN, 10.05, 2.4, rot=90)
        b.add(TU_DIVIDER, 7.95, 3.4, rot=90)
        zones = [_zone("Z_LOUD_TEAMS", "loud", "Loud team area", 0.0, 0.0, 7.75, 4.75, on=True),
                 _zone("Z_CALM_CORNER", "calm", "Calm corner by the screen", 7.9, 0.05, TU_W, 4.75)]
        name, label = "TU Co-Creation Hub – Hackathon", "Hackathon"
        desc = (" Hackathon setup: six team tables with whiteboard tops and power (24 seats, touching tables can be "
                "joined for bigger teams), a presentation corner with a screen on the east glass behind an acoustic "
                "divider, and a table tennis table in the lounge for breaks. More project teams and study sessions, "
                "fewer lunch guests.")
        lounge = "table_tennis"
        extra["persona_demand"] = {"P_HUB_TEAM": 3.0, "P_HUB_SOLO": 0.8, "P_HUB_BREAK": 0.6, "P_HUB_LOUNGE": 0.5}
    elif preset in SCENARIOS:
        p = HUB[preset]
        title, num, text, tags = SCENARIOS[preset]
        name, label = f"TU Co-Creation Hub – {title}", title
        desc = f" Architect's scenario {num}: {text} ({tags})."
        if preset in ("collab_work", "games", "live_music"):
            desc += (" The single seats for quiet work and calls (study nooks, informal and lounge chairs) are modular "
                     "high-back chairs: 60 x 60 cm, 1.8 m high L-shaped back, seat height 40 cm.")
        extra["preset_text"] = text
        extra["preset_tags"] = tags
        extra["preset_source"] = "architect"
        if preset == "quiet_active":
            _stage(b, p["stage"], "Small stage (7 modules)")
            _chairs(b, EVENT_CHAIR, p["event_chairs"])
            if modular == "arrangements":
                # the two groups of informal chairs become sofas with their backs to a wall: by the entrance against
                # the north glass, in the south-east corner against the east wall. (A cross needs open floor on all
                # four sides; this setup has no spot with even 60 cm in front of every seat.)
                _sofa(b, 11.39, 4.0, "south", "qa_sofa_n", power=False)
                _sofa(b, 12.23, 10.15, "west", "qa_sofa_se", power=False)
                for x, y, r in p["nook_desks"]:
                    _modular_nook(b, x, y, r)
            elif modular:
                _modular_chairs(b, p["informal_chairs"], power=False)   # no outlet within cable reach of this corner
                for x, y, r in p["nook_desks"]:
                    _modular_nook(b, x, y, r)
            else:    # as the architect drew it
                _chairs(b, INFORMAL_CHAIR, p["informal_chairs"])
                for x, y, r in p["nook_desks"]:
                    b.add(NOOK_DESK, x, y, rot=r)
            feats = _curtains(p["curtains"])
            zones = [_zone("Z_CALM_NOOKS", "calm", "Quiet study nooks", 5.1, 0.35, 10.0, 4.75, on=True),
                     _zone("Z_LOUD_EVENT", "loud", "Event area", 0.3, 0.05, 4.35, 4.8)]
            extra["persona_demand"] = {"P_HUB_SOLO": 1.4, "P_HUB_EVENING": 1.5, "P_HUB_TEAM": 0.2}
        elif preset == "live_music":
            _stage(b, p["stage"], "Performance stage (6 × 5 modules)")
            # chairs near the stage stay low so people behind can see; the two groups of four far from it (5 m or
            # more, by the entrance and in the south-west corner) are for talking: modular chairs shield the music
            sx, sy = p["stage"][0], p["stage"][1]
            far = [c for c in p["chairs"] if _m.hypot(c[0] - sx, c[1] - sy) >= 5.0]
            _chairs(b, AUDIENCE_CHAIR, [c for c in p["chairs"] if c not in far])
            if modular == "arrangements":
                # each group of four far from the stage: two sofas facing each other, the first with its back to a
                # wall, 1.1 m of floor between the seats. South-west: back to the south wall (the lounge entrance
                # stays free); by the entrance: back to the east glass (clear of the coffee machine queues).
                # positions fitted to the walls (back within 5 cm of the wall or the curved glass)
                _sofa(b, 1.3, 7.51, "north", "lm_sofa_sw_a")
                _sofa(b, 1.3, 5.81, "south", "lm_sofa_sw_b")
                _sofa(b, 11.71, 4.3, "west", "lm_sofa_e_a")
                _sofa(b, 10.01, 4.3, "east", "lm_sofa_e_b")
                far = []
            # square to the walls: a 60 cm module turned 42 degrees reaches into the curved corner (it turns to face
            # its group when people sit down anyway)
            pts = [[x, y] for x, y, _ in far]
            for _ in range(5):        # push modules that sit closer than their 60 cm width apart (2 cm gap)
                for i in range(len(pts)):
                    for j in range(i + 1, len(pts)):
                        dx, dy = pts[j][0] - pts[i][0], pts[j][1] - pts[i][1]
                        if abs(dx) < 0.62 and abs(dy) < 0.62:
                            k = 0 if abs(dx) >= abs(dy) else 1
                            gap = (0.62 - abs(dx if k == 0 else dy)) / 2 * (1 if (dx if k == 0 else dy) >= 0 else -1)
                            pts[i][k] -= gap
                            pts[j][k] += gap
            # square to the walls (at an angle they would reach into the curved corner), each with its open corner to
            # the middle of the group
            _modular_chairs(b, [(round(x, 2), round(y, 2), 0) for x, y in pts], step=90)
            feats = [_area(f"Z{k + 1}", "Social circle", x, y, r) for k, (x, y, r) in enumerate(p["circles"])]
            zones = [_zone("Z_LOUD_MUSIC", "loud", "Music and social area", 0.3, 0.05, 10.0, 4.6, on=True)]
        elif preset == "collab_work":
            for x, y in p["tables"]:
                b.add(GROUP_TABLE, x, y, rot=90)
            for x, y, r in p["nook_desks"]:
                _modular_nook(b, x, y, r)
            feats = _curtains(p["curtains"])
            zones = [_zone("Z_LOUD_GROUPS", "loud", "Group work tables", 0.3, 0.3, 6.4, 4.6, on=True),
                     _zone("Z_CALM_NOOKS", "calm", "Study nooks", 6.45, 0.05, 10.25, 4.6, on=True)]
            extra["persona_demand"] = {"P_HUB_TEAM": 2.0, "P_HUB_SOLO": 1.3, "P_HUB_BREAK": 0.7}
        elif preset == "games":
            tt = b.add(TABLE_TENNIS, p["table_tennis"][0], p["table_tennis"][1])
            tt["decor"] = "table_tennis"
            _chairs(b, SPECTATOR_CHAIR, p["spectator_chairs"])
            _modular_chairs(b, p["lounge_chairs"])
            _chairs(b, GAME_CHAIR, p["group_chairs"])
            feats = _curtains(p["curtains"])
            zones = [_zone("Z_LOUD_GAMES", "loud", "Table tennis", 0.2, 0.3, 5.05, 4.4, on=True),
                     _zone("Z_CALM_LOUNGE", "calm", "Lounge", 5.4, 0.05, 10.2, 4.3)]
            lounge = "table_soccer"
        elif preset == "talks":
            _stage(b, p["stage"], "Stage (5 × 6 modules)")
            _chairs(b, TALK_CHAIR, p["chairs"])
            zones = [_zone("Z_CALM_AUDIENCE", "calm", "Quiet audience", 2.8, 0.35, 8.0, 4.75, on=True)]
    else:
        name, label = "TU Co-Creation Hub – Empty room", "Empty room"
        desc = " Empty setup: only the building (walls, partitions, doors, stairs, machines), no furniture. Start from scratch."
        lounge = None
    if lounge:
        _tu_lounge(b, lounge)
    if modular == "arrangements":
        name, label = (name + " (modular sofas)", label + " · modular sofas") if preset == "live_music" else \
            (name + " (modular sofas)", label + " · modular sofas")
        desc += (" Comparison version: the two groups of four chairs far from the stage are two modular sofas facing "
                 "each other (each sofa is two modular chairs with their L sides together)." if preset == "live_music" else
                 " Comparison version: like the modular-chair version, but the two groups of informal chairs are two "
                 "modular sofas (two chairs with their L sides together) with their backs to the wall.")
    elif modular and preset == "mensa":
        name, label = name + " (modular chairs)", label + " · modular chairs"
        desc += (" Comparison version: identical, except that the calm window row (12 small tables, 24 seats) is set "
                 "with 24 modular high-back chairs (60 × 60 cm, 1.8 m high L-shaped back, seat height 40 cm, power "
                 "socket), in pairs facing across a small side table. Same seats, same visitors.")
    elif modular and preset == "quiet_active":
        name, label = name + " (modular chairs)", label + " · modular chairs"
        desc += (" Comparison version: identical to the architect's plan, except that the 3 study desks in the "
                 "curtained nooks and the 6 informal chairs are modular high-back chairs (60 x 60 cm, 1.8 m high "
                 "L-shaped back, seat height 40 cm; the nooks keep a small side table). Same seats, same visitors.")
    elif modular:
        name, label = name + " (modular chairs)", label + " · modular chairs"
        desc += (" Comparison version: identical to the architect's plan, except that each study desk in a curtained "
                 "nook is replaced by one modular high-back chair (60 × 60 cm, 1.8 m high back on two sides, seat "
                 "height 40 cm, power socket) with a small side table. Same seats, same curtains, same visitors.")
    lay = {
        "layout_id": ("tu_mensa" if preset == "mensa" else f"tu_{preset}")
                     + ({"arrangements": "_arrangements"}.get(modular, "_modular") if modular else ""),
        "name": name,
        "description": TU_BASE_DESC + desc,
        "preset_group": "tu",
        "preset": preset,
        "preset_label": label,
        "zone_presets": zones,
        "room": tu_room(),
        "items": b.items,
    }
    lay["room"]["features"] += feats
    # areas marked "on" are part of the setup; the others can be switched on in the layout panel
    lay["room"]["features"] += [{"id": z["id"], "type": "zone", "zone_kind": z["kind"], "label": z["label"], "x": z["x"], "y": z["y"],
                                 "width_m": z["width_m"], "depth_m": z["depth_m"]} for z in zones if z.get("default_on")]
    lay.update(extra)
    # event setups draw more people in the evening and fewer quiet studiers (assumption, not from the survey)
    # setups without group tables (events, single chairs only) draw few project teams
    event_demand = {"live_music": {"P_HUB_EVENING": 3.0, "P_HUB_BREAK": 1.3, "P_HUB_SOLO": 0.6, "P_HUB_TEAM": 0.2},
                    "talks": {"P_HUB_EVENING": 2.5, "P_HUB_SOLO": 0.7, "P_HUB_TEAM": 0.2},
                    "games": {"P_HUB_EVENING": 1.5, "P_HUB_BREAK": 1.5, "P_HUB_SOLO": 0.7}}
    if preset in STAGE_PROGRAMME:
        lay["stage_programme"] = STAGE_PROGRAMME[preset]
    lay["persona_demand"] = {**event_demand.get(preset, {}), **extra.get("persona_demand", {})}
    lay["persona_set"] = "tu_hub"      # visitors from the student survey, not the Mensa personas
    # stacking chairs kept in the storage room: visitors may fetch them when no chair nearby is free (16 is an
    # assumption); the room itself stays closed for walking through
    lay["storage_spare_chairs"] = 16
    lay["close_minute"] = TU_CLOSE     # open 08:00-20:00
    for it in lay["items"]:
        for m in it["modes"]:
            if m["active_min"][1] >= 600:
                m["active_min"][1] = TU_CLOSE
    if preset == "hackathon":
        lay["room"]["features"].append({"id": "P3", "type": "power_outlet", "label": "Power strip (extension cable)",
                                        "x": 4.6, "y": 2.42})
    return lay


TEMPLATES = [
    {"template_id": "conservatory_30x10", "label": "Conservatory Hall 30 x 10 m (glass north wall)", "room": conservatory_room()},
    {"template_id": "l_shape_20x15", "label": "L-Shape Hall 20 x 15 m", "room": l_shape_room()},
    {"template_id": "bht_mensa_real", "label": "BHT Mensa, Mensa level 36 x 25.4 m (from floor plan)",
     "room": bht_room()},
    {"template_id": "tu_mensa_real", "label": "TU Mensa hub, room 070 (architect's plan)",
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
    (DATA / "personas_tu_hub.json").write_text(json.dumps(TU_HUB_PERSONAS, indent=2))
    # samples offered in the app: the empty room, everyday co-working and its modular-chair comparison, the
    # architect's five scenarios and the comparison of scenario 1 with modular chairs (the hackathon sample was dropped)
    tu = [tu_layout(p) for p in ("empty", "mensa", *SCENARIOS)]
    tu.insert(2, tu_layout("mensa", modular=True))
    tu.append(tu_layout("quiet_active", modular=True))
    # comparisons with the ready-made modular arrangements (sofa: two chairs; cross: four single seats)
    tu.append(tu_layout("quiet_active", modular="arrangements"))
    tu.append(tu_layout("live_music", modular="arrangements"))
    for lay in (bht_mensa(), *tu):
        (DATA / "layouts" / f"{lay['layout_id']}.json").write_text(json.dumps(lay, indent=2))
        print("wrote", lay["layout_id"], len(lay["items"]), "items")
    # the two concept halls are not offered in the app any more; the engine tests still use them
    fixtures = Path(__file__).resolve().parents[1] / "tests" / "fixtures"
    fixtures.mkdir(exist_ok=True)
    for lay in (baseline(), zoned_hub(), tu_layout("hackathon")):
        (fixtures / f"{lay['layout_id']}.json").write_text(json.dumps(lay, indent=2))


if __name__ == "__main__":
    main()

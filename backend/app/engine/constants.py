"""Tuning constants and lookup tables shared by the simulation."""
from __future__ import annotations

from .. import menu as menu_lib
from ..schemas import ALL_STATES, TASKS


UTILITY_WEIGHTS = {
    "fit": 1.0,
    "power": 1.5,
    "write": 1.5,
    "pod": 3.0,
    "noise": 0.15,
    "share": 0.6,
    "jitter": 0.3,
    "pref": 1.6,
}
MAX_EXPECTED_EXCESS_DB = 8.0
# Someone for whom it has been too loud for too long first looks for a quieter free seat, and only leaves if there is
# none: at most this many moves per visit, to a seat at least this far below their limit.
MAX_NOISE_MOVES = 1
NOISE_MOVE_MARGIN_DB = 1.0
LOMBARD_THRESHOLD_DB = 65.0
LOMBARD_SLOPE = 0.5
LOMBARD_CAP_DB = 10.0
MIN_DWELL = 5
BORROW_MIN_GROUP = 3
BORROW_PROB = 0.8
MAX_EXTRA_CHAIRS = 2
BORROW_RADIUS_M = 6.0
JOIN_GAP_M = 0.3
ZONE_NONE, ZONE_CALM, ZONE_LOUD = 0, 1, 2
CALM_BLOCKED_TASKS = ("call", "socialize", "group_work")
CALM_SPEECH_DROP_DB = 4.0
ZONE_BONUS = {"calm_study": 1.2, "loud_social": 0.8, "loud_study": -1.0}
# Studying and group work want something to put a laptop or papers on: the seat is at a table, or a side table,
# desk or modular chair laid down as a table stands within reach. Eating, talking and calls work without one
# (the TU hub has no food service, snacks and coffee are eaten on the lap).
SURFACE_BONUS = {"group_work": 1.0, "solo_study": 0.6}
SURFACE_REACH_M = 0.5        # gap between a seat and a surface that still counts as within reach
SURFACE_LOW_M = 0.5          # coffee tables lower than this count half
TABLE_WORDS = ("table", "desk", "tisch")
# Modular high-back chairs change form during the day, in every layout: a group that needs more seats stands up a
# module that lies as a table, a group that studies or works without a surface lays a free neighbouring chair down as
# a table (only where its 1.8 x 0.6 m top fits). A module is a modular chair, or a laid-down one without seats of its
# own (tables with ordinary chairs around them are not modules).
MODULE_CHAIR_W = 0.6                 # chair: 0.6 x 0.6 m
MODULE_CHAIR_H = 1.8                 # height of its back; laid down this is the length of the table
MODULE_TABLE_W, MODULE_TABLE_D = MODULE_CHAIR_H, 0.6
MODULE_CHAIR_TASKS = ("solo_study", "call", "socialize", "eat")
MODULE_REACH_M = 1.5                 # modules this close (centre to centre) can be combined by one group
MODULE_CLEAR_M = 0.45                # a laid-down module keeps this much floor free to other furniture and features
MODULE_DOOR_CLEAR_M = 1.0            # and keeps doors free
MODULE_STAND_PENALTY = 0.3           # utility cost of standing a table up as one's chair (people prefer a ready chair)
MODULE_POTENTIAL = 0.8               # a chair next to a free chair that could be laid down counts as almost a surface
# An event on the stage: from EVENT_LEAD_MIN before it starts the seats facing the stage are only given to people who
# came to spend time together (they come for it), and those people prefer them; whoever sits there when it starts stays
# and listens. After it people may talk about it for a few minutes even where that is not wanted otherwise.
EVENT_LEAD_MIN = 10
EVENT_PULL = 1.5
EVENT_AFTER_MIN = 5
AUDIENCE_MAX_M = 9.0                 # farther from the stage nobody counts as audience
SLOT_CLEAR_MIN = 15                  # before a planned rearrangement, furniture that staff will move takes no new guests
STAIR_COUNTERFLOW_FACTOR = 0.45
STAIR_CLIMB_MIN_PER_M = 0.11
STAIR_COUNTERFLOW_SLOWDOWN = 1.7
STAIR_SLOT_M = 0.55
FINAL_STATES = ("BALKED", "LEFT_EARLY_NOISE", "COMPLETED")
JOIN_OVERLAP_M = 0.4
JOIN_MAX_TABLES = 6
SELF_SCOOP_STATIONS = {"bakery", "salad", "soup", "yoghurt", "fruit", "dessert"}
DEFAULT_STAFF = [{"staff_id": "AVERAGE", "name": "Average speed", "time_factor": 1.0, "weight": 1.0}]
SELF_SERVICE_SPEED_KINDS = SELF_SCOOP_STATIONS | {"cutlery", "topup"}
PRICES = {"student": {"meal": 2.5, "breakfast": 1.6, "snack": 1.3},
          "staff": {"meal": 4.6, "breakfast": 2.0, "snack": 1.6},
          "guest": {"meal": 5.3, "breakfast": 2.3, "snack": 1.8}}
PG_IDX = {"student": 0, "staff": 1, "guest": 2}
DIET_IDX = {d: i for i, d in enumerate(menu_lib.DIET_TYPES)}
NOMATCH_REASONS = ["diet", "budget", "queue", "taste"]
CHOICE_QUEUE_WEIGHT = 0.12
NOTHING_UTILITY = -1.5
SPEND_SPREAD = 0.25
WANDER_PROB = 0.35
SEAT_PREFS = ("anywhere", "near_exit", "near_entrance", "near_food", "quiet_back", "by_the_wall", "lounge")
LOUNGE_WORDS = ("sofa", "armchair", "lounge", "couch")
NO_CHAIR_WORDS = ("sofa", "armchair", "pod", "divider", "banquette", "bench seat", "couch")
PERIODS = [("morning", 0, 180), ("lunch", 180, 390), ("extended", 390, 720)]  # extended: 14:30 until closing
STATE_IDX = {s: i for i, s in enumerate(ALL_STATES)}
TASK_IDX = {t: i for i, t in enumerate(TASKS)}
CHAIR_JOIN_M = 1.3
SERVER_DEFAULTS = {
    "food": (21.0, 6, (180, 390)),
    "cashier": (20.0, 8, (0, 600)),
    "return": (6.0, 6, (0, 600)),
    "station": (12.0, 4, (180, 390)),
    "tray": (4.0, 4, (0, 600)),
}
STATION_HOURS = {"bakery": (0, 180), "coffee": (0, 720), "water": (0, 720), "vending": (0, 720), "cake": (0, 600), "cutlery": (0, 600),
                 "topup": (0, 600)}
STATION_SERVICE_S = {"cutlery": 5.0, "water": 10.0, "topup": 30.0, "vending": 25.0}
SNACK_STATIONS = {"bakery", "coffee", "cake", "dessert", "yoghurt", "fruit", "water", "vending"}
# Machines people pay at directly (cash, coins or card): a space with these and no counters is a co-working
# space without food service. A water fountain is free.
MACHINE_KINDS = ("coffee", "vending", "water")
MACHINE_SNACK_MIN_COFFEE = 0.3   # chance a coffee-break visitor picks the coffee machine (rest: snack machine)
SIDE_STATION_MIN_PER_PERSON = 0.5
QUEUE_SPACING_M = 0.6
# Friends in a space with machines don't queue as a block: everyone who wants something goes alone to the machine of
# that kind where they are served first, sometimes brings one back for a friend, and finds the others again; the rest
# look for seats or stay at the table. What is bought in total is the same as when all go together.
FETCH_FOR_FRIEND_PROB = 0.5
MACHINE_WALK_WEIGHT = 1.5        # a minute of walking to a machine counts as this many minutes of waiting at it
MACHINE_SWITCH_MIN = 0.4         # the last in a queue changes to a free machine that saves at least this many minutes
# In a group of EARLY_LEAVE_MIN_GROUP or more, somebody may say goodbye before the others. The rest stay a little longer,
# so the time people spend on a seat stays what the survey says on average (all three are estimates).
EARLY_LEAVE_MIN_GROUP = 3
EARLY_LEAVE_PROB = 0.35
EARLY_LEAVE_SHARE = (0.25, 0.6)  # how much of the last activity they miss
QUEUE_ROW_PEOPLE = 30
SNACK_NOTHING_TO_RETURN = 0.5
NOISE_GRID_EVERY_MIN = 2
BREAKFAST_DWELL_FACTOR = 0.6
KIND_OF = {"food_line": "food", "cashier_lane": "cashier", "dish_return": "return", "station": "station",
           "tray_station": "tray"}
TRAY_PURCHASES = {"meal", "breakfast"}
NAV_CELL_M = 0.2
NAV_CLEARANCE_M = 0.12
NAV_WALKABLE_FEATURES = {"cashier_lane", "power_outlet", "zone", "window_wall", "entry_door"}
NAV_SOFT_COST = 2.5
# People don't all walk the exact shortest line. Each group gets one of ROUTE_VARIANTS ways of walking a route,
# picked from its id (so the heat map and the live view agree): 2 of 6 take the shortest line, 2 keep a little to the
# left or right of it (a lane ROUTE_LANE_M wide), 2 make a small detour to one side halfway (ROUTE_DETOUR_FRAC of the
# length, at most ROUTE_DETOUR_MAX_M). Only walks longer than ROUTE_MIN_LEN_M vary, and only if the varied route
# stays on free floor; otherwise the shortest one is kept. Mirrored in frontend/src/movement.ts (varyPath).
ROUTE_VARIANTS = 6
ROUTE_LANE_M = 0.3
ROUTE_DETOUR_FRAC = 0.12
ROUTE_DETOUR_MAX_M = 1.0
ROUTE_MIN_LEN_M = 2.5
# Seat choice: instead of always the single best seat, a group picks among the SEAT_TOP_K best with weights
# exp((u - u_best) / SEAT_CHOICE_TEMP): a seat clearly worse than the best is still rarely taken.
SEAT_TOP_K = 3
SEAT_CHOICE_TEMP = 0.2
# Friends sit close together: the places a group takes are compared by how good they are, how far apart they are (per
# metre) and whether they leave a single empty chair stuck between people.
GROUP_SPREAD_COST = 0.8
GAP_SEAT_COST = 0.5
GAP_SEAT_M = 1.0                 # two occupied seats this close on opposite sides make a gap
GROUP_SEEDS = 8
LOOKOUT_VIEW_M = 4.0             # how far somebody who looks for a seat sees whether one is free
NAV_HARD_COST = 40.0
NAV_SOLID_COST = 160.0          # on a piece of furniture itself: squeeze past it rather than climb over it
NAV_EDGE_COST = 0.6
CHAIR_BLOCK_R = 0.2
TRAFFIC_CELL_M = 0.5
CHAIR_OFFSET_M = 0.3
DEFAULT_PURCHASE = {"eat": "meal", "socialize": "snack"}

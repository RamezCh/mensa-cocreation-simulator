"""Agent-based simulation of a Mensa day.

Set-up (once per layout): constants, furniture, navigation, layout_prep, agents, menu_ctx.
The day (once per seed): day.DaySimulation, built from the subsystems recording, queues,
payment, seating and movement. run_seed(...) runs one seed and returns its raw results.
"""
from .constants import *  # noqa: F401,F403
from .agents import Group, Server, generate_groups, pres, present_bits  # noqa: F401
from .day import DaySimulation, run_seed  # noqa: F401
from .furniture import _single_chair, bench_polygons, chair_spots, join_neighbours, seating_style  # noqa: F401
from .layout_prep import (  # noqa: F401
    PreparedLayout, _seg_dist, _server_specs, item_zones, period_of, prepare, seat_pref_scores, stair_specs,
)
from .menu_ctx import build_menu_ctx  # noqa: F401
from .navigation import (  # noqa: F401
    NavRouter, _access, access_points, access_sources, nav_codes, nav_grid, traffic_grid_spec,
)

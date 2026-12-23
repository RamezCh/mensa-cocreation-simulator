"""Telemetry rows and the playback frames for the live view."""
from __future__ import annotations

import math
import numpy as np

from .agents import crew, pres, present_bits
from .constants import NOISE_GRID_EVERY_MIN, STAIR_SLOT_M, STATE_IDX


class RecordingMixin:
    """Telemetry rows and the playback frames for the live view.

    Mixed into DaySimulation; the shared state lives on self (set up in DaySimulation.__init__).
    """

    def log(self, t, g, state, item, db, excess, util):
        if self.tel is None:
            return
        self.tel["minute"].append(t)
        self.tel["group_id"].append(g.gid)
        self.tel["persona_id"].append(g.persona.persona_id)
        self.tel["group_size"].append(g.size)
        self.tel["state"].append(state)
        self.tel["item_id"].append(self.prep.item_ids[item] if item >= 0 else None)
        self.tel["local_db"].append(round(float(db), 2))
        self.tel["db_excess"].append(round(float(excess), 2))
        self.tel["utility_score"].append(None if util is None or math.isnan(util) else round(float(util), 3))

    def record_frame(self, t: int, field_db: np.ndarray, E_src: np.ndarray):
        fr = []
        for k, st in enumerate(self.stairs):
            tx, ty = st["top"]
            ax, ay = st["away"]
            slot = 0.0
            for g, _ in self.down_q[k]:
                d = 0.4 + STAIR_SLOT_M * (slot + (g.size - 1) / 2)
                fr += [g.pb, STATE_IDX["ON_STAIRS"], int(round((tx + ax * d) * 10)), int(round((ty + ay * d) * 10)), -1, -g.size if g.size < g.size0 else 0]
                slot += g.size
        self.pb["stair_wait"].append([[int(self.stair_wait_t[k, t, 0]), int(self.stair_wait_t[k, t, 1])] for k in range(len(self.stairs))])
        for g in self.seated:
            fr += [g.pb, STATE_IDX[g.state], 0, 0, g.item, present_bits(g)]
        for g in self.searching:
            # negative = only so many of the group are here yet, the others are still buying their food
            here = pres(g)
            x, y = self.where(g)
            fr += [g.pb, STATE_IDX["SEARCHING"], int(round(x * 10)), int(round(y * 10)), -1,
                   -here if here < max(g.size, g.size0) else 0]
        for c in self.joiners:
            fr += [c.pb, STATE_IDX["SEARCHING"], int(round(c.pos[0] * 10)), int(round(c.pos[1] * 10)), -1, 0]
        for g in self.in_flow:
            fr += [g.pb, STATE_IDX[g.state], int(round(g.pos[0] * 10)), int(round(g.pos[1] * 10)), -1,
                   (g.server.idx + 1) if g.server is not None else 0]
        # which members are with their group, whenever that changes (a member on an errand is a group of one of its own)
        for g in [*self.seated, *self.searching, *(q[0] for d in self.down_q for q in d)]:
            if g.size0 > 1 and (g.here is not None or g.size < g.size0 or g.pb in self.crew_seen):
                now = list(g.here if g.here is not None else crew(g))
                if self.crew_seen.get(g.pb) != now:
                    self.crew_seen[g.pb] = now
                    self.pb["crews"].append([t, g.pb, *now])
        self.pb["frames"].append(fr)
        self.pb["item_db"].append([int(round(v)) for v in field_db])
        if t % NOISE_GRID_EVERY_MIN == 0:
            vals = 10.0 * np.log10(self.amb_E + E_src @ self.fld.grid_coef)
            self.pb["noise_grid"]["frames"].append([int(round(v)) for v in vals])

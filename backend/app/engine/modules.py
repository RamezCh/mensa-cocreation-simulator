"""Modular high-back chairs that change form during the day: stood up as a chair, laid down as a table."""
from __future__ import annotations

import math
from typing import List

import numpy as np

from .. import geometry as G
from ..schemas import TASKS
from .agents import Group
from .layout_prep import in_front_of
from .constants import (
    EVENT_LEAD_MIN, CALM_BLOCKED_TASKS, MODULE_CHAIR_W, MODULE_POTENTIAL, MODULE_TABLE_D, MODULE_TABLE_W, SURFACE_BONUS, TASK_IDX,
    ZONE_CALM,
)

GROUP_WORK = TASK_IDX["group_work"]


def _module_poly(pose, form: int) -> np.ndarray:
    w, d = (MODULE_TABLE_W, MODULE_TABLE_D) if form == 1 else (MODULE_CHAIR_W, MODULE_CHAIR_W)
    return G.rect_corners(pose[0], pose[1], w, d, pose[2])


class ModulesMixin:
    """Modular chairs change form on demand, the same way in every layout (see MODULE_* in constants).

    - A group that needs more seats stands up a free module that lies as a table (it is no longer anyone's table).
    - A group that studies or works without a surface within reach lays a free neighbouring chair down as a table,
      only where its top fits and the group sits at its open side (prepared in ModuleInfo.desks, checked here
      against the other modules as they stand now).
    - A group sitting next to a laid-down module uses it as its table; nobody else stands it up until they leave.
    - Whoever changed a module puts it back when they leave (a desk they laid down stands up again, a table they
      stood up as a chair lies down again), unless someone sitting at it now still uses it, or there is no room.
    The capacity change goes into self.extra (like borrowed chairs) without recording a chair move, the new form into
    the playback (module_forms), so the live view redraws the piece.

    Mixed into DaySimulation; the shared state lives on self.
    """

    def init_modules(self):
        M = self.prep.modules
        self.mod_on = M is not None and len(M.idx) > 0
        if not self.mod_on:
            self.surface_now = self.prep.has_surface if self.prep.has_surface is not None else np.zeros(self.n)
            return
        self.form = M.form0.copy()
        self.pose = list(M.pose0)
        self._poses_v = 0                # counts pose changes
        self._potential_key = self._potential = None
        self.mod_user = {}               # laid-down module -> playback id of the group using it as its table
        self.mod_by = {}                 # module -> playback id of the group that changed its form (puts it back)
        self.calm = self.prep.zone_kind == ZONE_CALM if self.prep.zone_kind is not None else np.zeros(self.n, bool)
        self._surface()

    # ---------------------------------------------------------------- state
    def _delta(self, k: int, form: int) -> int:
        """Seats of module k in this form, relative to the form the prepared layout counts."""
        return (1 if form == 0 else 0) - (1 if self.prep.modules.form0[k] == 0 else 0)

    def _poly(self, k: int) -> np.ndarray:
        return _module_poly(self.pose[k], int(self.form[k]))

    def _surface(self):
        """Surface within reach of every seat: from fixed furniture, plus modules lying as tables right now."""
        M = self.prep.modules
        s = M.surface_static.copy()
        tables = [k for k in M.idx if self.form[k] == 1]
        if tables:
            polys = [self._poly(k) for k in tables]
            for i in M.seat_items:
                if self.form[i] == 1 or s[i] >= 1.0:
                    continue
                x, y = float(self.item_xy[i][0]), float(self.item_xy[i][1])
                if self._at_table(i, x, y, tables, polys):
                    s[i] = 1.0
        self.surface_now = s

    def _at_table(self, i: int, x: float, y: float, tables, polys) -> bool:
        """A modular chair has a laid-down module as its table only at the module's open side; other seats
        (sofas, stools) only need it within reach."""
        M = self.prep.modules
        if M.form0[i] >= 0:
            return any(in_front_of(x, y, *self.pose[k]) for k in tables)
        return any(G.point_in_polygon(x, y, p) or G.point_polygon_distance(x, y, p) <= M.reach[i] for p in polys)

    def _set_form(self, k: int, form: int, pose, t: int):
        self.extra[k] += self._delta(k, form) - self._delta(k, int(self.form[k]))
        self.form[k] = form
        self.pose[k] = (float(pose[0]), float(pose[1]), float(pose[2]) % 360.0)
        self._poses_v += 1
        if form == 1:
            self.mod_laid += 1
        else:
            self.mod_stood += 1
        self._surface()
        if self.pb is not None:
            x, y, r = self.pose[k]
            self.pb["module_forms"].append([t, int(k), int(form), round(x, 2), round(y, 2), round(r, 1)])

    # ---------------------------------------------------------------- what is possible now
    def allowed_now(self, task: int, t: int) -> np.ndarray:
        """Where task is allowed this minute, with the modules in the form they have now. While something happens on the
        stage (and shortly before), the seats in front of it are for people who came to listen."""
        a = self._allowed_now(task, t)
        if self.programme and self.event_at(t, EVENT_LEAD_MIN) is not None:
            a = a.copy()
            a[self.prep.audience] = (TASKS[task] == "socialize") & (self.prep.cap[self.prep.audience, t] > 0)
        return a

    def _allowed_now(self, task: int, t: int) -> np.ndarray:
        a = self.prep.allowed[task, :, t]
        if not self.mod_on:
            return a
        M = self.prep.modules
        a = a.copy()
        a[self.form == 1] = False
        chair = self.form == 0
        if M.chair_tasks[task]:
            a[chair & (M.form0 == 1)] = True
        if task == GROUP_WORK:
            # at modular chairs a group can work together once there is a surface (or a chair it can lay down)
            a[chair & ((self.surface_now > 0) | self.potential_surface())] = True
        if TASKS[task] in CALM_BLOCKED_TASKS:
            a[(M.form0 >= 0) & self.calm] = False
        return a

    def standable(self, task: int) -> np.ndarray:
        """Modules lying as tables that nobody uses and that could become a chair for this task."""
        out = np.zeros(self.n, dtype=bool)
        if not self.mod_on or not self.prep.modules.chair_tasks[task]:
            return out
        for k in self.prep.modules.idx:
            if self.form[k] == 1 and k not in self.mod_user and not self.blocked[k]:
                out[k] = True
        if TASKS[task] in CALM_BLOCKED_TASKS:
            out &= ~self.calm
        return out

    def _free_chair(self, k: int) -> bool:
        return self.form[k] == 0 and self.occ[k] == 0 and not self.blocked[k] and k not in self.mod_by

    def _clear_of_modules(self, pose, form: int, skip: int) -> bool:
        """True if a module standing at pose in this form overlaps no other module as they stand now. The same few
        poses come up all day (and every day), so each pair is worked out once per prepared layout."""
        memo = self.prep.__dict__.setdefault("_overlaps", {})
        a = (pose[0], pose[1], pose[2], form)
        poly = None
        for o in self.prep.modules.idx:
            if o == skip:
                continue
            key = (a, self.pose[o], int(self.form[o]))
            hit = memo.get(key)
            if hit is None:
                if poly is None:
                    poly = _module_poly(pose, form)
                hit = memo[key] = bool(G.convex_overlap(poly, self._poly(o)))
            if hit:
                return False
        return True

    def _desk_options(self, its: List[int]):
        """(module, place) pairs: free chairs that could be laid down so that every seat in its has a desk."""
        M = self.prep.modules
        if not its or any(M.form0[k] < 0 or self.form[k] != 0 for k in its):
            return []
        out = []
        for q, pl in M.desks[its[0]]:
            if q in its or not self._free_chair(q):
                continue
            if any((q, pl) not in M.desks[k] for k in its[1:]):
                continue
            if self._clear_of_modules(pl[:3], 1, q):
                out.append((q, pl))
        return out

    def potential_surface(self) -> np.ndarray:
        """Module chairs that could get a desk: a free neighbouring chair can be laid down in front of them."""
        M = self.prep.modules
        # only depends on how the modules stand and which are taken: asked for every searching group, so kept
        key = (self.form.tobytes(), self.occ[M.idx].tobytes(), self.blocked[M.idx].tobytes(), tuple(self.mod_by), self._poses_v)
        if key == self._potential_key:
            return self._potential
        out = np.zeros(self.n, dtype=bool)
        for k in M.idx:
            if self.form[k] == 0 and M.desks[k] and self.occ[k] == 0:
                out[k] = bool(self._desk_options([int(k)]))
        self._potential_key, self._potential = key, out
        return out

    def surface_score(self) -> np.ndarray:
        if not self.mod_on:
            return self.surface_now
        return np.maximum(self.surface_now, MODULE_POTENTIAL * self.potential_surface())

    # ---------------------------------------------------------------- changing form
    def stand_up(self, k: int, t: int, toward=None, g: Group = None):
        """A module lying as a table becomes a chair: back where it stood as a chair, or upright on the spot,
        turned with its open corner towards the group."""
        M = self.prep.modules
        if M.form0[k] == 0:
            pose = M.pose0[k]
        else:
            x, y = float(self.item_xy[k][0]), float(self.item_xy[k][1])
            r = M.pose0[k][2]
            if toward is not None and math.hypot(toward[0] - x, toward[1] - y) > 1e-6:
                r = math.degrees(math.atan2(toward[1] - y, toward[0] - x)) - 45.0
            pose = (x, y, r)
        self._set_form(k, 0, pose, t)
        if g is not None:
            self.mod_by[k] = g.pb

    def _group_items(self, g: Group) -> List[int]:
        return [k for k, _ in g.joined] if g.joined else ([g.item] if g.item >= 0 else [])

    def after_seated(self, g: Group, t: int, task: int):
        """A seated group uses a laid-down module next to it as its table, or lays a free chair down for one."""
        if not self.mod_on:
            return
        M = self.prep.modules
        its = self._group_items(g)
        if not its:
            return
        cx = float(np.mean([self.item_xy[k][0] for k in its]))
        cy = float(np.mean([self.item_xy[k][1] for k in its]))
        near = {q for k in its for q in (M.adj[k] if M.form0[k] >= 0 else [])}
        mine = [q for q in near if self.form[q] == 1 and q not in self.mod_user
                and any(self._at_table(k, float(self.item_xy[k][0]), float(self.item_xy[k][1]), [q], [self._poly(q)]) for k in its)]
        if mine:
            q = min(mine, key=lambda q: math.hypot(self.pose[q][0] - cx, self.pose[q][1] - cy))
            self.mod_user[q] = g.pb
            return
        if SURFACE_BONUS.get(TASKS[task], 0.0) <= 0 or max(self.surface_now[k] for k in its) > 0:
            return
        opts = self._desk_options(its)
        if opts:
            q, (x, y, r, _) = min(opts, key=lambda o: o[1][3])
            self._set_form(q, 1, (x, y, r), t)
            self.mod_user[q] = g.pb
            self.mod_by[q] = g.pb

    def release_modules(self, g: Group, t: int):
        """A group leaves: its table is free again, and what it changed it puts back."""
        if not self.mod_on:
            return
        for q in [q for q, u in self.mod_user.items() if u == g.pb]:
            del self.mod_user[q]
        if getattr(self, "rearranging", False):
            return                       # staff are resetting all furniture to the plan right now
        M = self.prep.modules
        for k in [k for k, u in self.mod_by.items() if u == g.pb]:
            del self.mod_by[k]
            if self.form[k] == M.form0[k]:
                continue
            if self.form[k] == 1:
                # a desk it laid down: someone still sitting at it keeps using it, else it stands up again
                users = [h for h in self.seated if h is not g and h.item >= 0 and any(
                    M.form0[i] >= 0 and in_front_of(self.item_xy[i][0], self.item_xy[i][1], *self.pose[k]) for i in self._group_items(h))]
                if users:
                    self.mod_user[k] = users[0].pb
                    self.mod_by[k] = users[0].pb
                    continue
                if self._clear_of_modules(M.pose0[k], 0, k):
                    self._set_form(k, 0, M.pose0[k], t)
            elif self.occ[k] == 0:
                # a table it stood up as a chair lies down again where it was
                if self._clear_of_modules(M.pose0[k], 1, k):
                    self._set_form(k, 1, M.pose0[k], t)

    def module_neighbours(self, k: int) -> List[int]:
        M = self.prep.modules
        return M.adj[k] if (self.mod_on and M.form0[k] >= 0) else []

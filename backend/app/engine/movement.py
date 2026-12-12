"""Walking traffic for the heat map and the shared stairs."""
from __future__ import annotations

import math
from typing import Dict

from .agents import pres
from .constants import FINAL_STATES, STAIR_COUNTERFLOW_FACTOR, STAIR_COUNTERFLOW_SLOWDOWN


class MovementMixin:
    """Walking traffic for the heat map and the shared stairs.

    Mixed into DaySimulation; the shared state lives on self (set up in DaySimulation.__init__).
    """

    def walk(self, a, b, people: int, per: int):
        if self.router is not None and math.hypot(b[0] - a[0], b[1] - a[1]) > 0.6:
            pts = self.router.route(a, b)
            if len(pts) > 2:
                for q in range(1, len(pts)):
                    self.walk_seg(pts[q - 1], pts[q], people, per)
                return
        self.walk_seg(a, b, people, per)

    def walk_seg(self, a, b, people: int, per: int):
        L = math.hypot(b[0] - a[0], b[1] - a[1])
        if L < 1e-6:
            return
        k = int(math.ceil(L / (self.rcell * 0.5)))
        w = people * (L / self.rcell) / (k + 1)
        for s_ in range(k + 1):
            f_ = s_ / k
            i_ = int((a[0] + (b[0] - a[0]) * f_ - self.rx0) / self.rcell)
            j_ = int((a[1] + (b[1] - a[1]) * f_ - self.ry0) / self.rcell)
            if 0 <= i_ < self.rnx and 0 <= j_ < self.rny:
                self.traffic[per, j_, i_] += w

    def track_traffic(self, t: int, per: int):
        now: Dict[int, tuple] = {}
        live = list(self.seated) + [g for g in self.searching if g.search_start <= t] + list(self.in_flow) + list(self.joiners)
        for g in live:
            now[g.pb] = (g.pos, pres(g), g.ent)
        for gid, (pos, size, ent) in now.items():
            prev = self.last_xy.get(gid)
            start = prev[0] if prev else (self.ents[gid].came_from or self.entrances[ent])
            self.walk(start, pos, size, per)
        for gid, (pos, size, _) in self.last_xy.items():
            if gid not in now:
                e = self.ents[gid]
                if e.state == "MERGED":
                    continue
                self.walk(pos, self.exits[e.ext], size, per)
        self.last_xy.clear()
        self.last_xy.update(now)

    def stair_minute(self, t: int, todays: list) -> list:
        direct = []
        for g in todays:
            k = self.stair_of_ent.get(g.ent)
            if k is None:
                direct.append(g)
            else:
                self.up_q[k].append((g, t))
        for k, st in enumerate(self.stairs):
            up_n = sum(g.size for g, _ in self.up_q[k])
            dn_n = sum(g.size for g, _ in self.down_q[k])
            if up_n + dn_n == 0:
                self.stair_debt[k] = 0.0
                continue
            both = bool(up_n and dn_n)
            climb = st["climb"] * (STAIR_COUNTERFLOW_SLOWDOWN if both else 1.0)
            cap = st["cap"] * (STAIR_COUNTERFLOW_FACTOR if both else 1.0) + self.stair_debt[k]
            bu = cap * up_n / (up_n + dn_n)
            bd = cap - bu
            while self.up_q[k] and bu > 0:
                g, t0 = self.up_q[k].popleft()
                bu -= g.size
                direct.append(g)
                self.stair_up_wait += (t - t0 + climb) * g.size
                self.stair_up_people += g.size
            while self.down_q[k] and bd > 0:
                g, t0 = self.down_q[k].popleft()
                bd -= g.size
                self.stair_down_wait += (t - t0 + climb) * g.size
                self.stair_down_people += g.size
            self.stair_debt[k] = min(0.0, bu) + min(0.0, bd)
            self.stair_wait_t[k, t, 0] = sum(g.size for g, _ in self.up_q[k])
            self.stair_wait_t[k, t, 1] = sum(g.size for g, _ in self.down_q[k])
        for g in direct:
            if g.ext in self.stair_of_ext:
                self.exit_watch.append(g)
        return direct

    def stair_exits(self, t: int):
        if not self.exit_watch:
            return
        keep = []
        for g in self.exit_watch:
            if g.state in FINAL_STATES:
                self.down_q[self.stair_of_ext[g.ext]].append((g, t + 1))
            else:
                keep.append(g)
        self.exit_watch[:] = keep

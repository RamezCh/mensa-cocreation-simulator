"""Walking traffic for the heat map and the shared stairs."""
from __future__ import annotations

import math
from typing import Dict

import numpy as np

from .agents import pres
from .constants import FINAL_STATES, STAIR_COUNTERFLOW_FACTOR, STAIR_COUNTERFLOW_SLOWDOWN
from .navigation import route_variant


class MovementMixin:
    """Walking traffic for the heat map and the shared stairs.

    Mixed into DaySimulation; the shared state lives on self (set up in DaySimulation.__init__).
    """

    def walk(self, a, b, people: int, per: int, v: int = 0):
        """Add a walk from a to b to the traffic map, the way of walking v (see route_variant). The cells a walk
        crosses only depend on a, b and v, so they are worked out once and reused; the sums come out exactly as
        walking the samples one by one."""
        if a[0] == b[0] and a[1] == b[1]:
            return
        key = (a[0], a[1], b[0], b[1], v)
        tr = self._walk_cache.get(key)
        if tr is None:
            tr = self._trace(a, b, v)
            self._walk_cache[key] = tr
        idx, A, K = tr
        if len(idx):
            np.add.at(self.traffic[per].reshape(-1), idx, people * A / K)

    def _trace(self, a, b, v: int = 0):
        """Grid cells of the samples along a walk, with each sample's length share (L / cell) and count (k + 1)."""
        segs = []
        if self.router is not None and math.hypot(b[0] - a[0], b[1] - a[1]) > 0.6:
            pts = self.router.vary(self.router.route(a, b), v)
            if len(pts) > 2:
                segs = [(pts[q - 1], pts[q]) for q in range(1, len(pts))]
        if not segs:
            segs = [(a, b)]
        idx, A, K = [], [], []
        for p, q in segs:
            L = math.hypot(q[0] - p[0], q[1] - p[1])
            if L < 1e-6:
                continue
            k = int(math.ceil(L / (self.rcell * 0.5)))
            for s_ in range(k + 1):
                f_ = s_ / k
                i_ = int((p[0] + (q[0] - p[0]) * f_ - self.rx0) / self.rcell)
                j_ = int((p[1] + (q[1] - p[1]) * f_ - self.ry0) / self.rcell)
                if 0 <= i_ < self.rnx and 0 <= j_ < self.rny:
                    idx.append(j_ * self.rnx + i_)
                    A.append(L / self.rcell)
                    K.append(k + 1)
        return np.array(idx, dtype=np.intp), np.array(A, dtype=float), np.array(K, dtype=float)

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

    def look_around(self, g):
        """Who finds no seat walks on through the room and looks, from one lookout to the next, instead of standing at the
        door. Only where they are shown and counted as walking changes: the choice of a seat doesn't depend on it."""
        tour = self.prep.lookouts
        if not tour:
            return
        crowd = [0] * len(tour)                  # people who already look around from there: others go somewhere else
        for h in self.searching:
            if h is not g and h.look is not None and h.look < len(tour):
                crowd[h.look] += pres(h)
        if g.look is None or g.look >= len(tour):
            order = sorted(range(len(tour)), key=lambda k: (tour[k][0] - g.pos[0]) ** 2 + (tour[k][1] - g.pos[1]) ** 2)[:3]
            first = g.pb * 7 % len(order)                               # not everybody starts at the same corner
            g.look = min(order[first:] + order[:first], key=lambda k: crowd[k])
        elif len(tour) > 1:
            step = 1 if g.pb % 2 else -1
            g.look = min(((g.look + step * q) % len(tour) for q in (1, 2, -1)), key=lambda k: crowd[k])
        g.look_pos = tour[g.look]

    @staticmethod
    def where(g):
        return g.look_pos if g.look_pos is not None and g.state == "SEARCHING" else g.pos

    def track_traffic(self, t: int, per: int):
        now: Dict[int, tuple] = {}
        # everyone who is inside, also people who start looking for a seat next minute: left out for that minute, they
        # would be taken for people who left, and the map would show a walk to the exit and back in
        live = list(self.seated) + list(self.searching) + list(self.in_flow) + list(self.joiners)
        for g in live:
            now[g.pb] = (self.where(g), pres(g), g.ent)
        for gid, (pos, size, ent) in now.items():
            prev = self.last_xy.get(gid)
            start = prev[0] if prev else (self.ents[gid].came_from or self.entrances[ent])
            self.walk(start, pos, size, per, route_variant(gid))
        for gid, (pos, size, _) in self.last_xy.items():
            if gid not in now:
                e = self.ents[gid]
                if e.state == "MERGED":
                    if e.member >= 0:
                        self.walk(pos, self.where(e.parent), size, per, route_variant(gid))
                    continue
                self.walk(pos, self.exits[e.ext], size, per, route_variant(gid))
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

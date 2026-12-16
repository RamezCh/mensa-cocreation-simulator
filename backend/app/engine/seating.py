"""Finding a seat: table utility, taking and leaving seats, borrowing chairs, pushing tables together, leaving."""
from __future__ import annotations

import math
import numpy as np
from typing import Optional

from ..schemas import TASKS, TASK_TO_STATE
from .agents import Group, pres
from .constants import (
    BREAKFAST_DWELL_FACTOR, JOIN_MAX_TABLES, MAX_EXPECTED_EXCESS_DB, MAX_EXTRA_CHAIRS, MIN_DWELL,
    SEAT_CHOICE_TEMP, SEAT_TOP_K, SURFACE_BONUS, ZONE_BONUS, ZONE_CALM, ZONE_LOUD,
)


class SeatingMixin:
    """Finding a seat: table utility, taking and leaving seats, borrowing chairs, pushing tables together, leaving.

    Mixed into DaySimulation; the shared state lives on self (set up in DaySimulation.__init__).
    """

    def utility(self, g: Group, t: int, task: Optional[int] = None) -> np.ndarray:
        p = g.persona
        cap_t = np.maximum(0, self.prep.cap[:, t] + self.extra)
        fit = 1.0 - np.clip(cap_t - self.occ - g.size, 0, None) / np.maximum(cap_t, 1)
        u = self.W["fit"] * fit
        if p.needs_power:
            u += self.W["power"] * np.where(self.prep.has_power, 1.0, -1.0)
        if p.needs_writable_surface:
            u += self.W["write"] * np.where(self.prep.has_write, 1.0, -1.0)
        if p.needs_call_pod:
            u += self.W["pod"] * self.prep.is_pod
        u -= self.W["noise"] * np.maximum(0.0, self.field_prev - p.noise_limit_db)
        u -= self.W["share"] * (self.occ > 0)
        if task is not None and self.prep.has_surface is not None:
            u += SURFACE_BONUS.get(TASKS[task], 0.0) * self.prep.has_surface
        if task is not None and self.zone_on:
            tname = TASKS[task]
            if tname == "solo_study":
                u += ZONE_BONUS["calm_study"] * (self.prep.zone_kind == ZONE_CALM) + ZONE_BONUS["loud_study"] * (self.prep.zone_kind == ZONE_LOUD)
            elif tname in ("group_work", "socialize", "call"):
                u += ZONE_BONUS["loud_social"] * (self.prep.zone_kind == ZONE_LOUD)
        if g.pref == "anywhere":
            d = np.hypot(self.fld.item_pos[:, 0] - g.anchor[0], self.fld.item_pos[:, 1] - g.anchor[1])
            u += self.W["pref"] * (1.0 - np.minimum(1.0, d / self.pref_D))
        elif self.prep.pref_scores and g.pref in self.prep.pref_scores:
            u += self.W["pref"] * self.prep.pref_scores[g.pref]
        u += self.W["jitter"] * self.rng.random(self.n)
        return u

    def pick_seat(self, u: np.ndarray) -> int:
        """Not always the single best seat: one of the SEAT_TOP_K best, a clearly worse one only rarely."""
        fin = np.flatnonzero(np.isfinite(u))
        if len(fin) <= 1:
            return int(np.argmax(u))
        top = fin[np.argsort(-u[fin])[:SEAT_TOP_K]]
        w = np.exp((u[top] - u[top[0]]) / SEAT_CHOICE_TEMP)
        return int(top[self.rng.choice(len(top), p=w / w.sum())])

    def chair_move(self, t: int, item: int, delta: int):
        self.extra[item] += delta
        if self.pb is not None:
            self.pb["chair_moves"].append([t, int(item), int(delta)])

    def take_seats(self, j: int, size: int, cap: int) -> int:
        bits, got = 0, 0
        for limit in (cap, 62):
            for k in range(limit):
                if got >= size:
                    break
                if not ((self.seat_mask[j] | bits) >> k) & 1:
                    bits |= 1 << k
                    got += 1
        self.seat_mask[j] |= bits
        return bits

    def leave_seat(self, g: Group, t: int):
        if g.joined:
            for k, nk in g.joined:
                self.occ[k] -= nk
                self.blocked[k] = False
                self.seat_mask[k] = 0
            g.joined = []
            if g.join_ref is not None:
                g.join_ref[1] = t
                g.join_ref = None
            g.seats = 0
            g.last_item = g.item
            g.item = -1
            return
        self.seat_mask[g.item] &= ~g.seats
        g.seats = 0
        self.occ[g.item] -= g.size
        for k, c in g.borrowed:
            self.chair_move(t, g.item, -c)
            if k >= 0:
                self.chair_move(t, k, +c)
            else:                       # a chair fetched from the storage room goes back there
                self.storage_left += c
            if self.pb is not None:     # for the replay: the chair is carried back (-1 = to the storage room)
                self.pb["chair_carries"].append([t, int(g.item), int(k), int(c)])
        g.borrowed = []
        g.last_item = g.item
        g.item = -1

    def try_borrow(self, g: Group, t: int, task: int, cap_t: np.ndarray):
        free = cap_t - self.occ
        cand = (self.prep.allowed[task, :, t] & ~self.blocked & self.prep.extend_ok & (self.prep.cap[:, t] > 0) & (free >= 1) & (free < g.size)
                & (g.size - free + np.maximum(self.extra, 0) <= MAX_EXTRA_CHAIRS)
                & (self.field_prev - g.persona.noise_limit_db <= MAX_EXPECTED_EXCESS_DB))
        if not cand.any():
            return -1
        u = self.utility(g, t, task)
        u[~cand] = -np.inf
        for j in np.argsort(-u):
            if not np.isfinite(u[j]):
                break
            need = int(g.size - free[j])
            plan, got = [], 0
            for k in self.prep.near[j]:
                fk = int(cap_t[k] - self.occ[k])
                if self.prep.lend_ok[k] and fk > 0 and not self.blocked[k]:
                    take = min(fk, need - got)
                    plan.append((int(k), take))
                    got += take
                    if got >= need:
                        break
            if got < need and self.storage_left >= need - got:
                # nothing (more) free nearby: someone fetches stacking chairs from the storage room
                plan.append((-1, need - got))
                got = need
            if got >= need:
                for k, c in plan:
                    if k >= 0:
                        self.chair_move(t, k, -c)
                    else:
                        self.storage_left -= c
                        self.storage_used += c
                    self.chair_move(t, j, +c)
                    if self.pb is not None:   # for the replay: carried from table k (-1 = the storage room) to j
                        self.pb["chair_carries"].append([t, int(k), int(j), int(c)])
                g.borrowed = plan
                self.chairs_moved += need
                self.borrow_groups += 1
                self.item_chairs_in[j] += need
                return int(j)
        return -1

    def try_join(self, g: Group, t: int, task: int, cap_t: np.ndarray):
        if not self.prep.join_adj:
            return -1
        okt = (self.prep.allowed[task, :, t] & ~self.blocked & (self.occ == 0) & (cap_t > 0)
               & (self.field_prev - g.persona.noise_limit_db <= MAX_EXPECTED_EXCESS_DB))
        cand = okt & np.array([bool(a) for a in self.prep.join_adj])
        if not cand.any():
            return -1
        u = self.utility(g, t, task)
        u[~cand] = -np.inf
        for j in np.argsort(-u):
            if not np.isfinite(u[j]):
                break
            cluster, got, frontier = [int(j)], int(cap_t[j]), list(self.prep.join_adj[j])
            while got < g.size and frontier and len(cluster) < JOIN_MAX_TABLES:
                frontier = [k for k in frontier if okt[k] and k not in cluster]
                if not frontier:
                    break
                k = max(frontier, key=lambda q: u[q] if np.isfinite(u[q]) else -1e9)
                cluster.append(int(k))
                got += int(cap_t[k])
                frontier += [q for q in self.prep.join_adj[k] if q not in cluster]
            if got < g.size:
                continue
            left, parts = g.size, []
            for k in cluster:
                nk = min(left, int(cap_t[k]))
                self.occ[k] += nk
                left -= nk
                self.blocked[k] = True
                self.seat_mask[k] = (1 << int(cap_t[k])) - 1
                parts.append((k, nk))
            g.joined = parts
            g.seats = (1 << g.size) - 1
            self.join_groups += 1
            self.join_tables += len(cluster)
            if self.pb is not None:
                g.join_ref = [t, self.T, g.pb] + cluster
                self.pb["table_joins"].append(g.join_ref)
            return int(j)
        return -1

    def depart(self, g: Group, t: int, final: str):
        g.gone = True
        if g.item >= 0:
            self.leave_seat(g, t)
        if g.has_tray and self.returns:
            pos = self.prep.field.item_pos[g.last_item] if g.last_item >= 0 else np.array(self.prep.servers[0]["pos"])
            s = min(self.returns, key=lambda r: math.hypot(r.spec["pos"][0] - pos[0], r.spec["pos"][1] - pos[1]))
            g.final_state = final
            g.has_tray = False
            self.enqueue(s, g, "RETURNING_DISHES")
        else:
            g.state = final

    def seat_after_purchase(self, g: Group, t: int):
        if g.parent is not None:
            self.party_done(g, t)
            return
        g.server = None
        if g in self.in_flow:
            self.in_flow.remove(g)
        task, dwell, _ = g.steps[g.step]
        if g.purchase == "breakfast":
            dwell = max(MIN_DWELL, int(round(dwell * BREAKFAST_DWELL_FACTOR)))
            g.steps[g.step] = (task, dwell, g.steps[g.step][2])
        if g.holding_seat and g.item >= 0:
            g.holding_seat = False
            g.state = TASK_TO_STATE[TASKS[task]]
            g.remaining = dwell
            if g.state == "EATING" and t + 1 < self.T:
                self.eat_starts[t + 1] += pres(g)
            self.seated.append(g)
        else:
            g.state = "SEARCHING"
            g.search_start = t + 1
            self.searching.append(g)

    def record_balk(self, g: Group, t: int, task: int, queue: bool):
        g.gone = True
        g.state = "BALKED"
        self.p_balked[g.pidx] += g.size
        self.balk_t[g.pidx, t] += g.size
        if queue:
            self.p_qbalk[g.pidx] += g.size
        else:
            cand = self.prep.allowed[task, :, t]
            if cand.any():
                u = self.utility(g, t, task)
                u[~cand] = -np.inf
                self.item_balk_desired[int(np.argmax(u))] += g.size
            else:
                self.door_balks += g.size
        self.log(t, g, "BALKED", -1, self.room_db[t - 1] if t else self.amb_db, 0.0, None)

"""Finding a seat: table utility, taking and leaving seats, borrowing chairs, pushing tables together, leaving."""
from __future__ import annotations

import math
import numpy as np
from typing import Dict, Optional

from ..schemas import TASKS, TASK_TO_STATE
from .agents import Group, bit_of, crew, pres
from .furniture import chair_spots, seating_style, sit_on_spots
from .layout_prep import period_of
from .navigation import route_variant
from .constants import (
    EARLY_LEAVE_MIN_GROUP, EARLY_LEAVE_PROB, EARLY_LEAVE_SHARE, EVENT_LEAD_MIN, EVENT_PULL,
    GAP_SEAT_COST, GAP_SEAT_M, GROUP_SEEDS, GROUP_SPREAD_COST,
    BREAKFAST_DWELL_FACTOR, JOIN_MAX_TABLES, MAX_EXPECTED_EXCESS_DB, MAX_EXTRA_CHAIRS, MIN_DWELL,
    MAX_NOISE_MOVES, MODULE_STAND_PENALTY, NOISE_MOVE_MARGIN_DB, SEAT_CHOICE_TEMP, SEAT_TOP_K, SURFACE_BONUS, ZONE_BONUS, ZONE_CALM, ZONE_LOUD,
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
        if task is not None and SURFACE_BONUS.get(TASKS[task], 0.0):
            u += SURFACE_BONUS[TASKS[task]] * self.surface_score()
        if task is not None and self.zone_on:
            tname = TASKS[task]
            if tname == "solo_study":
                u += ZONE_BONUS["calm_study"] * (self.prep.zone_kind == ZONE_CALM) + ZONE_BONUS["loud_study"] * (self.prep.zone_kind == ZONE_LOUD)
            elif tname in ("group_work", "socialize", "call"):
                u += ZONE_BONUS["loud_social"] * (self.prep.zone_kind == ZONE_LOUD)
        if task is not None and self.programme and TASKS[task] == "socialize" and self.event_at(t, EVENT_LEAD_MIN) is not None:
            u += EVENT_PULL * self.prep.audience
        if g.pref == "anywhere":
            d = np.hypot(self.fld.item_pos[:, 0] - g.anchor[0], self.fld.item_pos[:, 1] - g.anchor[1])
            u += self.W["pref"] * (1.0 - np.minimum(1.0, d / self.pref_D))
        elif self.prep.pref_scores and g.pref in self.prep.pref_scores:
            u += self.W["pref"] * self.prep.pref_scores[g.pref]
        u += self.W["jitter"] * g.rng.random(self.n)
        return u

    def pick_seat(self, g: Group, u: np.ndarray) -> int:
        """Not always the single best seat: one of the SEAT_TOP_K best, a clearly worse one only rarely."""
        fin = np.flatnonzero(np.isfinite(u))
        if len(fin) <= 1:
            return int(np.argmax(u))
        top = fin[np.argsort(-u[fin])[:SEAT_TOP_K]]
        w = np.exp((u[top] - u[top[0]]) / SEAT_CHOICE_TEMP)
        return int(top[g.rng.choice(len(top), p=w / w.sum())])

    def move_to_quieter_seat(self, g: Group, t: int) -> bool:
        """Too loud for too long: before leaving, a group looks around for a free seat that is quiet enough for it
        and moves there (MAX_NOISE_MOVES times per visit). It goes on with what it was doing. False if there is none."""
        if g.noise_moves >= MAX_NOISE_MOVES or g.remaining <= MIN_DWELL or t + 1 >= self.T or g.pending or g.away:
            return False
        task = g.steps[g.step][0]
        cap_t = np.maximum(0, self.prep.cap[:, t] + self.extra)
        ok = (self.allowed_now(task, t) & ~self.blocked & (cap_t - self.occ >= g.size)
              & (self.field_prev <= g.persona.noise_limit_db - NOISE_MOVE_MARGIN_DB))
        ok[[k for k, _ in g.joined] if g.joined else [g.item]] = False
        if not ok.any():
            return False
        u = self.utility(g, t, task)
        u[~ok] = -np.inf
        j = self.pick_seat(g, u)
        self.leave_seat(g, t)
        g.item, g.utility = j, float(u[j])
        g.seats = self.take_seats(j, g.size, int(cap_t[j]), g)
        self.occ[j] += g.size
        self.item_groups[j] += 1
        g.stress = 0.0
        g.last_db = float(self.field_prev[j])
        g.noise_moves += 1
        self.noise_moves += pres(g)
        self.after_seated(g, t, task)
        return True

    def chair_move(self, t: int, item: int, delta: int):
        self.extra[item] += delta
        if self.pb is not None:
            self.pb["chair_moves"].append([t, int(item), int(delta)])

    def seat_spots(self, j: int) -> np.ndarray:
        """Where the places of a table or sofa are (cached per furniture plan)."""
        cache = self.prep.__dict__.setdefault("_seat_spots", {})
        if j not in cache:
            it = self.prep.layout.items[j]
            n = max((m.seat_capacity for m in it.modes), default=0)
            cache[j] = np.array(sit_on_spots(it, n) if seating_style(it) == "none" else chair_spots(it, n), dtype=float).reshape(-1, 2)
        return cache[j]

    def take_seats(self, j: int, size: int, cap: int, g: Optional[Group] = None) -> int:
        """Which places at item j the group takes: friends next to and opposite each other, a stranger as far from the
        others as the table allows. Chairs pulled up to the table come last."""
        xy = self.seat_spots(j)
        free = [k for k in range(min(cap, len(xy))) if not (self.seat_mask[j] >> k) & 1]
        bits, got = 0, 0
        if g is not None and size < len(free):
            taken = [k for k in range(len(xy)) if (self.seat_mask[j] >> k) & 1]
            D = np.hypot(xy[:, None, 0] - xy[None, :, 0], xy[:, None, 1] - xy[None, :, 1])
            best, bc = None, np.inf
            for s in free:
                sel = [s]
                while len(sel) < size:
                    sel.append(min((k for k in free if k not in sel), key=lambda k: D[k, sel].sum()))
                c = D[np.ix_(sel, sel)].sum() / (2 * size) + 0.15 * g.rng.random()
                if taken:
                    c -= 0.6 * D[np.ix_(sel, taken)].min()
                if c < bc:
                    best, bc = sel, c
            for k in best:
                bits |= 1 << k
            got = size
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
        self._leave_seat(g, t)
        self.release_modules(g, t)          # after the seats are free: what the group changed goes back

    def _leave_seat(self, g: Group, t: int):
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
        """Push tables or pull modular chairs together; modular chairs lying as tables are only stood up for
        the group when the chairs and tables that are there are not enough."""
        j = self._try_join(g, t, task, cap_t, allow_stand=False)
        if j < 0 and self.mod_on and self.standable(task).any():
            j = self._try_join(g, t, task, cap_t, allow_stand=True)
        return j

    def _try_join(self, g: Group, t: int, task: int, cap_t: np.ndarray, allow_stand: bool):
        if not self.prep.join_adj:
            return -1
        adj = self.prep.join_adj
        if self.mod_on:
            # modular chairs close together can be combined too, also ones lying as tables (stood up for the group)
            adj = [list(a) + [q for q in self.module_neighbours(k) if q not in a] for k, a in enumerate(adj)]
        stand = self.standable(task) if allow_stand else np.zeros(self.n, dtype=bool)
        cap_v = cap_t.copy()
        cap_v[stand] = 1
        okt = ((self.allowed_now(task, t) | stand) & ~self.blocked & (self.occ == 0) & (cap_v > 0)
               & (self.field_prev - g.persona.noise_limit_db <= MAX_EXPECTED_EXCESS_DB))
        cand = okt & np.array([bool(a) for a in adj])
        if not cand.any():
            return -1
        u = self.utility(g, t, task)
        u[stand] -= MODULE_STAND_PENALTY
        u[~cand] = -np.inf
        found = []
        for j in np.argsort(-u):
            if not np.isfinite(u[j]) or len(found) >= GROUP_SEEDS:
                break
            cluster = self._grow(g, int(j), adj, okt, cap_v, u, stand)
            if cluster is None:
                continue
            found.append((self._together(cluster, u), cluster))
        if found:
            # not always the very best corner of the room: one of the good ones
            v = np.array([q[0] for q in found])
            w = np.exp((v - v.max()) / SEAT_CHOICE_TEMP)
            cluster = found[int(g.rng.choice(len(found), p=w / w.sum()))][1]
            j = cluster[0]
            if stand[cluster].any():
                mid = (float(np.mean([self.item_xy[k][0] for k in cluster])), float(np.mean([self.item_xy[k][1] for k in cluster])))
                for k in cluster:
                    if stand[k]:
                        self.stand_up(k, t, toward=mid, g=g)
            left, parts = g.size, []
            for k in cluster:
                nk = min(left, int(cap_v[k]))
                self.occ[k] += nk
                left -= nk
                self.blocked[k] = True
                self.seat_mask[k] = (1 << int(cap_v[k])) - 1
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

    def _grow(self, g: Group, j: int, adj, okt, cap_v, u, stand) -> Optional[list]:
        """Places for the whole group around j, each next one as close as possible to those already chosen."""
        cluster, got, frontier = [j], int(cap_v[j]), list(adj[j])
        while got < g.size and len(cluster) < JOIN_MAX_TABLES:
            frontier = [k for k in dict.fromkeys(frontier) if okt[k] and k not in cluster]
            if not frontier:
                break
            P = self.item_xy[cluster]
            k = min(frontier, key=lambda q: GROUP_SPREAD_COST * float(np.hypot(P[:, 0] - self.item_xy[q][0], P[:, 1] - self.item_xy[q][1]).mean())
                    - 0.5 * (float(u[q]) if np.isfinite(u[q]) else -5.0) + (MODULE_STAND_PENALTY if stand[q] else 0.0))
            cluster.append(int(k))
            got += int(cap_v[k])
            frontier += adj[k]
        return cluster if got >= g.size else None

    def _together(self, cluster: list, u) -> float:
        """How good these places are for a group: the seats themselves, how close together they are, and single empty
        chairs that would be left between people."""
        P = self.item_xy[cluster]
        n = len(cluster)
        far = float(np.hypot(P[:, None, 0] - P[None, :, 0], P[:, None, 1] - P[None, :, 1]).sum()) / max(1, n * (n - 1))
        val = [float(u[k]) for k in cluster if np.isfinite(u[k])]
        return float(np.mean(val)) - GROUP_SPREAD_COST * far - GAP_SEAT_COST * self._gaps(cluster)

    def gap_pairs(self) -> Dict[int, list]:
        """For every single chair the pairs of chairs on opposite sides of it (cached per furniture plan)."""
        hit = self.prep.__dict__.get("_gap_pairs")
        if hit is None:
            xy, one = self.item_xy, np.flatnonzero(self.prep.cap.max(axis=1) == 1)
            hit = {}
            for q in one:
                near = [(xy[k][0] - xy[q][0], xy[k][1] - xy[q][1], int(k)) for k in one if k != q and abs(xy[k] - xy[q]).max() < GAP_SEAT_M]
                pairs = [(a[2], b[2]) for n, a in enumerate(near) for b in near[n + 1:]
                         if a[0] * b[0] + a[1] * b[1] < -0.8 * math.hypot(a[0], a[1]) * math.hypot(b[0], b[1])]
                if pairs:
                    hit[int(q)] = pairs
            self.prep.__dict__["_gap_pairs"] = hit
        return hit

    def _gaps(self, cluster: list) -> int:
        """Free single chairs that end up with somebody on both sides because of this choice."""
        occ, new = self.occ, set(cluster)
        return sum(1 for q, pairs in self.gap_pairs().items() if not occ[q] and q not in new and any(
            (a in new or b in new) and (a in new or occ[a]) and (b in new or occ[b]) for a, b in pairs))

    def gap_terms(self, cap_t) -> np.ndarray:
        """For somebody alone: the busier the room, the more they mind leaving a single chair stuck between two people, and
        the less they mind taking one."""
        out = np.zeros(self.n)
        busy = float(self.occ.sum()) / max(1, int(cap_t.sum()))
        if busy < 0.3:
            return out
        for q, pairs in self.gap_pairs().items():
            if self.occ[q]:
                continue
            for a, b in pairs:
                if self.occ[a] and self.occ[b]:
                    out[q] = GAP_SEAT_COST * busy
                elif self.occ[a] and not self.occ[b]:
                    out[b] = min(out[b], -GAP_SEAT_COST * busy)
                elif self.occ[b] and not self.occ[a]:
                    out[a] = min(out[a], -GAP_SEAT_COST * busy)
        return out

    def plan_goodbye(self, g: Group):
        """The last activity has begun: does somebody of the group leave before the others, and when?"""
        g.early = 0
        if (self.lanes or g.size < EARLY_LEAVE_MIN_GROUP or g.size < g.size0 or g.step != len(g.steps) - 1
                or g.rng.random() >= EARLY_LEAVE_PROB):
            return
        lost = int(round(g.remaining * g.rng.uniform(*EARLY_LEAVE_SHARE)))
        if lost < 2 or g.remaining - lost < MIN_DWELL:
            return
        more = int(round(lost / (g.size - 1)))        # the others stay on: the time on a seat stays the same in total
        g.remaining += more
        g.early = lost + more

    def say_goodbye(self, g: Group, t: int):
        """One member leaves for good and frees their seat; the others stay."""
        g.early = 0
        who = list(crew(g))
        if g.joined:                                   # not the one whose chair stands for the group's place
            first = g.joined[0][1]
            who = who[first:] or who
        m = who[int(g.rng.integers(len(who)))]
        bit = bit_of(g, m)
        c = self.split_off(g, m, t)
        c.pos = c.came_from = g.pos
        if g.joined:
            idx, parts = bit.bit_length() - 1, []
            for k, nk in g.joined:
                cap = max(1, bin(self.seat_mask[k]).count("1"))
                if 0 <= idx < cap and nk > 0:
                    nk -= 1
                    self.occ[k] -= 1
                    if nk == 0:
                        self.blocked[k] = False
                        self.seat_mask[k] = 0
                idx -= cap
                if nk > 0:
                    parts.append((k, nk))
            g.joined = parts
        else:
            self.seat_mask[g.item] &= ~bit
            self.occ[g.item] -= 1
        g.seats &= ~bit
        g.crew = [q for q in crew(g) if q != m]
        g.size -= 1
        self.early_leavers += 1
        self.walk(g.pos, self.exits[g.ext], 1, period_of(t), route_variant(g.pb))
        self.go_home(c)

    def depart(self, g: Group, t: int, final: str):
        g.gone = True
        if g.item >= 0:
            self.leave_seat(g, t)
        if g.away:                       # whoever is still at a machine goes home from there
            g.crew = list(g.here if g.here is not None else crew(g))
            g.size, g.here, g.present = len(g.crew), None, None
        if g.has_tray and self.returns:
            pos = self.prep.field.item_pos[g.last_item] if g.last_item >= 0 else np.array(self.prep.servers[0]["pos"])
            s = min(self.returns, key=lambda r: math.hypot(r.spec["pos"][0] - pos[0], r.spec["pos"][1] - pos[1]))
            g.final_state = final
            g.has_tray = False
            self.enqueue(s, g, "RETURNING_DISHES")
        else:
            g.state = final

    def seat_after_purchase(self, g: Group, t: int):
        if g.member >= 0:
            self.errand_done(g, t)
            return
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

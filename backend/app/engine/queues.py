"""Queues at counters and stations: who goes where next, queue positions and walking between them."""
from __future__ import annotations

import math
from typing import Optional

from .agents import Group, Server
from .constants import (
    MACHINE_KINDS, MACHINE_SWITCH_MIN, MACHINE_WALK_WEIGHT, QUEUE_ROW_PEOPLE, QUEUE_SPACING_M, SELF_SCOOP_STATIONS, SELF_SERVICE_SPEED_KINDS,
    SIDE_STATION_MIN_PER_PERSON, SNACK_STATIONS, TRAY_PURCHASES,
)


class QueueMixin:
    """Queues at counters and stations: who goes where next, queue positions and walking between them.

    Mixed into DaySimulation; the shared state lives on self (set up in DaySimulation.__init__).
    """

    def enqueue(self, s: Server, g: Group, state: str):
        mu = s.spec["service_min"]
        kind = s.spec["kind"]
        sk = s.spec["station_kind"]
        if kind == "food" or (kind == "station" and sk in SELF_SCOOP_STATIONS):
            mu *= g.persona.portion_size / g.persona.scoop_speed
            if kind == "food":
                mu *= g.portion_factor
        elif kind == "tray" or (kind == "station" and sk in SELF_SERVICE_SPEED_KINDS):
            mu /= g.persona.scoop_speed
        elif kind == "cashier" and getattr(s, "staff", None):
            mu *= float(s.staff.get("time_factor", 1.0))
        people = g.topup_n if (kind == "station" and sk == "topup") else (g.buys or g.size)
        g.work = float(sum(max(0.05 * mu, self.rng.normal(mu, 0.25 * mu)) for _ in range(max(1, people))))
        g.server = s
        g.state = state
        s.queue.append(g)
        if g not in self.in_flow:
            self.in_flow.append(g)

    def to_lane(self, g: Group, t: int, lane: Optional[Server] = None):
        open_l = [s for s in self.lanes if s.is_open(t)] or self.lanes
        lane = lane or min(open_l, key=lambda s: (s.work() + 0.01 * s.people(), self.rng.random()))
        if lane.spec["side"] and self.rng.random() < g.persona.side_station_prob:
            g.server = lane
            g.state = "QUEUE_CASHIER"
            g.side_until = t + max(1, int(round(g.size * SIDE_STATION_MIN_PER_PERSON + self.rng.random())))
            lane.side.append(g)
            if g not in self.in_flow:
                self.in_flow.append(g)
        else:
            self.enqueue(lane, g, "QUEUE_CASHIER")

    def build_plan(self, g: Group, kind: str, t: int = 0):
        g.plan, g.post, g.paid = [], [], False
        if kind == "breakfast":
            g.plan.append("bakery")
        if "cutlery" in self.stations_by_kind and (kind in TRAY_PURCHASES or self.rng.random() < 0.3):
            g.post.append("cutlery")
        for k, ss in self.stations_by_kind.items():
            if k == "cutlery" or (k == "bakery" and kind == "breakfast"):
                continue
            if kind in ("snack", "breakfast") and k not in SNACK_STATIONS:
                continue
            prob = g.persona.station_probs.get(k, 0.0)
            if kind == "breakfast" and k == "coffee":
                prob = min(0.85, 2.0 * prob + 0.2)
            if self.rng.random() < prob:
                (g.post if k == "water" else g.plan).append(k)

    def visit_next(self, g: Group, t: int, kinds: list) -> bool:
        while kinds:
            k = kinds.pop(0)
            if k.startswith("food:"):
                open_f = [sv for sv in self.slot_srv.get(k[5:], []) if sv.is_open(t)]
                if open_f:
                    self.enqueue(min(open_f, key=lambda q: (q.work(), self.rng.random())), g, "QUEUE_FOOD")
                    return True
                continue
            open_s = [sv for sv in self.stations_by_kind.get(k, []) if sv.is_open(t)]
            if open_s:
                if not self.lanes and k in MACHINE_KINDS:
                    self.enqueue(self.best_machine(g, open_s), g, "AT_STATION")
                else:
                    self.enqueue(min(open_s, key=lambda q: (q.work(), self.rng.random())), g, "AT_STATION")
                return True
        return False

    def walk_min(self, a, b, g: Group) -> float:
        """Minutes it takes g to walk from a to b, around the furniture."""
        pts = self.router.route(a, b) if self.router is not None else [a, b]
        L = sum(math.hypot(q[0] - p[0], q[1] - p[1]) for p, q in zip(pts, pts[1:])) if len(pts) > 1 else math.hypot(b[0] - a[0], b[1] - a[1])
        return L / (60.0 * max(0.3, g.persona.walk_speed_mps))

    def best_machine(self, g: Group, machines: list) -> Server:
        """Where they are served first: the wait there and, a little more heavily, the way to it."""
        return min(machines, key=lambda q: q.work() + MACHINE_WALK_WEIGHT * self.walk_min(self.where(g), q.spec["front"], g)
                   + 0.1 * self.rng.random())

    def switch_machines(self, t: int):
        """Whoever stands last in a queue goes over to a machine of the same kind that has become free."""
        for k in MACHINE_KINDS:
            ms = [sv for sv in self.stations_by_kind.get(k, []) if sv.is_open(t)]
            for free in [sv for sv in ms if not sv.queue]:
                full = max((sv for sv in ms if len(sv.queue) >= 2), key=lambda q: q.work(), default=None)
                if full is None:
                    break
                g = full.queue[-1]
                if full.work() - g.work - self.walk_min(g.pos, free.spec["front"], g) < MACHINE_SWITCH_MIN:
                    continue
                full.queue.pop()
                g.server = free
                free.queue.append(g)

    def take_tray_then(self, g: Group, t: int, target: Optional[Server]) -> bool:
        open_t = [sv for sv in self.trays if sv.is_open(t)]
        if not open_t or g.purchase not in TRAY_PURCHASES:
            return False
        tx, ty = target.spec["front"] if target is not None else g.pos
        tr = min(open_t, key=lambda q: (q.work() + 0.15 * math.hypot(q.spec["front"][0] - tx, q.spec["front"][1] - ty),
                                        self.rng.random()))
        g.next_server = target
        self.start_flow(g, t, tr, "AT_STATION")
        return True

    def next_step(self, g: Group, t: int):
        if not self.visit_next(g, t, g.plan):
            if self.lanes:
                self.to_lane(g, t)
            else:
                self.finish_purchase(g, t)   # paid at the machine

    def start_flow(self, g: Group, t: int, server: Optional[Server], state: Optional[str]):
        if g.topup_first:
            m_ = self.topup_machine(t)
            if m_ is not None:
                g.topup_first = False
                g.after = (server, state)
                self.enqueue(m_, g, "AT_STATION")
                return
        if server is not None:
            self.enqueue(server, g, state)
        else:
            self.next_step(g, t)

    def qpos(self, sv: Server, k: float):
        fx, fy = sv.spec["front"]
        dx, dy = sv.spec["qdir"]
        per_row = sv.spec.get("row", QUEUE_ROW_PEOPLE)
        tx, ty = sv.spec.get("turn", (-dy, dx))
        a, b = min(k, per_row - 1), max(0.0, k - (per_row - 1))
        x = fx + (dx * a + tx * b) * QUEUE_SPACING_M
        y = fy + (dy * a + ty * b) * QUEUE_SPACING_M
        return (min(max(x, self.bx0), self.bx1), min(max(y, self.by0), self.by1))

    def update_positions(self):
        for sv in self.servers:
            cum = 0
            for g in sv.queue:
                g.pos = self.qpos(sv, cum + (g.size - 1) / 2.0)
                cum += g.size
            for g in sv.side:
                g.pos = sv.spec["side_pos"] or sv.spec["front"]
        for g in self.seated:
            g.pos = (float(self.item_xy[g.item][0]), float(self.item_xy[g.item][1]))

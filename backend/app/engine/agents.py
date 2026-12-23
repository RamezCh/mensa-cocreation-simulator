"""The people (Group) and the counters, stations and machines they queue at (Server)."""
from __future__ import annotations

import numpy as np
from collections import deque
from dataclasses import dataclass, field
from typing import Dict, List, Optional

from ..schemas import Persona
from .constants import DEFAULT_PURCHASE, MIN_DWELL, TASK_IDX


@dataclass(eq=False)
class Server:
    spec: dict
    idx: int
    queue: deque = field(default_factory=deque)
    side: list = field(default_factory=list)
    staff: Optional[dict] = None

    def is_open(self, t: int) -> bool:
        lo, hi = self.spec["active"]
        return lo <= t < hi

    def work(self) -> float:
        return sum(g.work for g in self.queue)

    def people(self) -> int:
        return sum(g.size for g in self.queue) + sum(g.size for g in self.side)


@dataclass(eq=False)
class Group:
    gid: str
    pidx: int
    persona: Persona
    size: int
    arrival: int
    steps: List[tuple]
    step: int = 0
    state: str = "PENDING"
    item: int = -1
    search_start: int = 0
    remaining: int = 0
    stress: float = 0.0
    last_db: float = 45.0
    utility: float = float("nan")
    E: float = 0.0
    seated_ever: bool = False
    server: Optional[Server] = None
    work: float = 0.0
    queue_start: Optional[int] = None
    side_until: int = 0
    holding_seat: bool = False
    has_tray: bool = False
    purchase: str = "none"
    plan: list = field(default_factory=list)
    post: list = field(default_factory=list)
    paid: bool = False
    next_server: Optional["Server"] = None
    final_state: str = "COMPLETED"
    last_item: int = -1
    pos: tuple = (0.0, 0.0)
    look: Optional[int] = None     # which of the layout's lookouts they are at while they look for a seat
    look_pos: Optional[tuple] = None
    seat0: int = 0
    seats: int = 0
    pref: str = "anywhere"
    anchor: tuple = (0.0, 0.0)
    topup_n: int = 0
    topup_first: bool = False
    topup_forgot: bool = False
    back_to_cashier: bool = False
    after: Optional[tuple] = None
    borrowed: list = field(default_factory=list)
    joined: list = field(default_factory=list)
    join_ref: Optional[list] = None
    ent: int = 0
    ext: int = 0
    parent: Optional["Group"] = None
    present: Optional[int] = None
    pending: int = 0
    dishes: list = field(default_factory=list)
    diets: list = field(default_factory=list)
    prices: list = field(default_factory=list)
    extra_slots: list = field(default_factory=list)
    soup_extra: int = 0
    portion_factor: float = 1.0
    join_at: int = 0
    wander_pos: Optional[tuple] = None
    first_ready: int = -1
    came_from: Optional[tuple] = None
    gone: bool = False
    rng: Optional[np.random.Generator] = None
    noise_moves: int = 0
    # who of the group is where: crew = the members it still has, here = those who are with the group right now
    # (None = everyone); members on an errand to a machine are Groups of one with their place in the group in `member`
    size0: int = 0
    crew: Optional[list] = None
    here: Optional[list] = None
    away: int = 0
    member: int = -1
    buys: int = 0
    early: int = 0                 # minutes left on the last activity when somebody says goodbye (0 = nobody does)


def pres(g: "Group") -> int:
    return g.size if g.present is None else g.present


def crew(g: "Group") -> list:
    if g.crew is None:
        g.crew = list(range(g.size))
    return g.crew


def set_here(g: "Group", members: Optional[list]):
    """Which members are with the group; everyone = None."""
    if members is None or len(members) >= g.size:
        g.here, g.present = None, None
    else:
        g.here, g.present = sorted(members), len(members)


def bit_of(g: "Group", member: int) -> int:
    """The seat of a member: the group's seats, in order, belong to its members in order."""
    b = g.seats
    for m in crew(g):
        low = b & -b
        if m == member:
            return low
        b ^= low
    return 0


def present_bits(g: "Group") -> int:
    if g.here is not None:
        out = 0
        for m in g.here:
            out |= bit_of(g, m)
        return out
    if g.present is None or g.present >= g.size:
        return g.seats
    out, k, b = 0, 0, g.seats
    while b and k < g.present:
        low = b & -b
        out |= low
        b ^= low
        k += 1
    return out


def generate_groups(personas: List[Persona], rng: np.random.Generator, T: int, demand_scale: float = 1.0,
                    persona_demand: Optional[Dict[str, float]] = None) -> List[Group]:
    groups: List[Group] = []
    persona_demand = persona_demand or {}
    for pidx, p in enumerate(personas):
        mult = demand_scale * persona_demand.get(p.persona_id, 1.0)
        n = int(rng.poisson(max(0.0, p.daily_group_count_mean * mult)))
        wins = p.arrival_windows
        if not wins:
            continue
        ww = np.array([max(0.0, w.weight) for w in wins], dtype=float)
        ww = ww / ww.sum() if ww.sum() > 0 else np.full(len(wins), 1 / len(wins))
        sizes = np.array([int(k) for k in p.group_size_probs.keys()])
        sp = np.array(list(p.group_size_probs.values()), dtype=float)
        sp = sp / sp.sum()
        variants = p.activity_variants or [type("V", (), {"weight": 1.0, "sequence": p.activity_sequence})()]
        vw = np.array([max(0.0, v.weight) for v in variants], dtype=float)
        vw = vw / vw.sum() if vw.sum() > 0 else np.full(len(variants), 1 / len(variants))
        for k in range(n):
            w = wins[rng.choice(len(wins), p=ww)]
            arrival = int(rng.integers(w.start_min, max(w.start_min + 1, w.end_min)))
            if arrival >= T or arrival < 0:
                continue
            size = int(rng.choice(sizes, p=sp))
            seq = variants[rng.choice(len(variants), p=vw)].sequence
            steps = []
            for st in seq:
                if st.task not in TASK_IDX:
                    continue
                if st.probability < 1.0 and rng.random() >= st.probability:
                    continue
                dwell = int(round(rng.normal(st.dwell_mean_min, st.dwell_std_min)))
                kind = st.purchase or DEFAULT_PURCHASE.get(st.task, "none")
                steps.append((TASK_IDX[st.task], max(MIN_DWELL, dwell), kind))
            if not steps:
                continue
            groups.append(Group(f"{p.persona_id}_{k:03d}", pidx, p, size, arrival, steps, size0=size))
    return groups

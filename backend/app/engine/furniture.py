"""Furniture geometry: seating styles, chair positions, benches and which tables can be pushed together."""
from __future__ import annotations

import math
import numpy as np
from typing import List

from .. import geometry as G
from .constants import CHAIR_JOIN_M, CHAIR_OFFSET_M, JOIN_GAP_M, JOIN_OVERLAP_M, NO_CHAIR_WORDS


def seating_style(it) -> str:
    if it.seating:
        return it.seating
    lab = (it.label or "").lower()
    is_table = "table" in lab or "desk" in lab or "tisch" in lab
    if it.properties.is_call_pod or it.dimensions_m.height >= 1.4 or (not is_table and any(w in lab for w in NO_CHAIR_WORDS)):
        return "none"
    if not any(m.seat_capacity > 0 for m in it.modes):
        return "none"
    if "bench" in lab or "bank" in lab:
        return "benches" if is_table else "none"
    if it.dimensions_m.height >= 1.0:
        return "stools"
    return "chairs"


def _single_chair(it) -> bool:
    d = it.dimensions_m
    return max([m.seat_capacity for m in it.modes] or [0]) == 1 and max(d.width, d.depth) <= 0.6


def join_neighbours(items) -> List[List[int]]:
    """Joinable tables that touch (a party pushes them together), and loose single chairs set close to each
    other (a party sits on neighbouring chairs)."""
    boxes = []
    for it in items:
        if not it.properties.joinable or it.shape == "circle":
            boxes.append(None)
            continue
        c = G.rect_corners(it.x_m, it.y_m, it.dimensions_m.width, it.dimensions_m.depth, it.rotation_deg)
        boxes.append((c[:, 0].min(), c[:, 1].min(), c[:, 0].max(), c[:, 1].max()))
    out = [[] for _ in items]
    for i, a in enumerate(boxes):
        if a is None:
            continue
        for k in range(i + 1, len(items)):
            b = boxes[k]
            if b is None:
                continue
            gx = max(a[0], b[0]) - min(a[2], b[2])
            gy = max(a[1], b[1]) - min(a[3], b[3])
            side_x = 0 <= gx <= JOIN_GAP_M and -gy >= JOIN_OVERLAP_M
            side_y = 0 <= gy <= JOIN_GAP_M and -gx >= JOIN_OVERLAP_M
            chairs = (_single_chair(items[i]) and _single_chair(items[k])
                      and math.hypot(items[i].x_m - items[k].x_m, items[i].y_m - items[k].y_m) <= CHAIR_JOIN_M)
            if side_x or side_y or chairs:
                out[i].append(k)
                out[k].append(i)
    return out


def chair_spots(it, n: int) -> List[tuple]:
    w, d = it.dimensions_m.width, it.dimensions_m.depth
    local = []
    if it.shape == "circle":
        r = w / 2 + CHAIR_OFFSET_M
        for k in range(n):
            a = 2 * math.pi * k / n - math.pi / 2
            local.append((r * math.cos(a), r * math.sin(a)))
    else:
        horiz = w >= d
        L, D = (w, d) if horiz else (d, w)
        per_side = max(1, int(L // 0.55))
        ends = 0 if it.chairs_one_side else min(2, max(0, n - 2 * per_side))
        side = n - ends
        top = side if it.chairs_one_side else -(-side // 2)
        bottom = side - top
        for count, off in ((top, -(D / 2 + CHAIR_OFFSET_M)), (bottom, D / 2 + CHAIR_OFFSET_M)):
            for i in range(count):
                u = -L / 2 + L * (i + 0.5) / count
                local.append((u, off) if horiz else (off, u))
        for e in range(ends):
            u = (1 if e == 0 else -1) * (L / 2 + CHAIR_OFFSET_M)
            local.append((u, 0.0) if horiz else (0.0, u))
    t = math.radians(it.rotation_deg)
    c, s_ = math.cos(t), math.sin(t)
    return [(it.x_m + x * c - y * s_, it.y_m + x * s_ + y * c) for x, y in local]


def sit_on_spots(it, n: int) -> List[tuple]:
    """Places on a sofa, bench or single chair: side by side along its long side (as sitOnSpots in util.ts)."""
    w, d = it.dimensions_m.width, it.dimensions_m.depth
    horiz, n = w >= d, max(1, n)
    L = w if horiz else d
    t = math.radians(it.rotation_deg)
    c, s_ = math.cos(t), math.sin(t)
    out = []
    for i in range(n):
        u = -L / 2 + L * (i + 0.5) / n
        x, y = (u, 0.0) if horiz else (0.0, u)
        out.append((it.x_m + x * c - y * s_, it.y_m + x * s_ + y * c))
    return out


def bench_polygons(it) -> List[np.ndarray]:
    w, d = it.dimensions_m.width, it.dimensions_m.depth
    horiz = w >= d
    L, D = (w, d) if horiz else (d, w)
    t = math.radians(it.rotation_deg)
    c, s_ = math.cos(t), math.sin(t)
    out = []
    for sgn in (-1, 1):
        y0_, y1_ = sgn * D / 2, sgn * (D / 2 + 0.5)
        corners = [(-L / 2, y0_), (L / 2, y0_), (L / 2, y1_), (-L / 2, y1_)]
        if not horiz:
            corners = [(y, x) for x, y in corners]
        out.append(np.array([(it.x_m + x * c - y * s_, it.y_m + x * s_ + y * c) for x, y in corners]))
    return out

"""2D spatial acoustic propagation.

L_{i->j} = L_src,i - 10*gamma*log10(max(1, d_ij)) - sum(barrier losses) - wall losses
L_total,j = 10*log10(10^(L_amb/10) + sum_{i != j} 10^(L_{i->j}/10))

Furniture does not move during a run, so every source->listener attenuation
is precomputed once per layout as a linear energy coefficient matrix. Each
simulated minute then costs a single matrix-vector product.
"""
from __future__ import annotations

from typing import Dict, List, Optional

import numpy as np

from . import geometry as G
from .schemas import Layout

BARRIER_MIN_HEIGHT_M = 1.4
WALL_LOSS_DB = 10.0  # diffraction loss when the direct path leaves the room (L-shape corners)
BAFFLE_GAMMA_BONUS = 0.5
STATIC_SOURCE_DEFAULT_DB = {"food_counter": 70.0, "food_line": 62.0, "dish_return": 66.0}  # stations: queue chatter only
QUEUE_CHATTER_DB = 60.0  # a group of 2+ talking while queueing (solo queuers are silent)

# Spec emission table (dB) -------------------------------------------------
EMISSION_DB = {
    "WORKING": 40.0,
    "EATING_SOLO": 45.0,
    "EATING_GROUP": 62.0,
    "CO_CREATING": 68.0,
    "CALL": 65.0,
    "SOCIALIZING": 70.0,
    "SOCIALIZING_LARGE": 72.0,  # size 5+
}


def emission_db(state: str, size: int, override: Optional[float] = None) -> float:
    if override is not None and state in ("SOCIALIZING", "EATING", "CO_CREATING"):
        return float(override)
    if state == "WORKING":
        return EMISSION_DB["WORKING"] + (10 * np.log10(size) if size > 1 else 0.0)
    if state == "EATING":
        return EMISSION_DB["EATING_SOLO"] if size <= 1 else EMISSION_DB["EATING_GROUP"]
    if state == "SOCIALIZING":
        return EMISSION_DB["SOCIALIZING_LARGE"] if size >= 5 else EMISSION_DB["SOCIALIZING"]
    return EMISSION_DB.get(state, 50.0)


def effective_gamma(gamma: float, baffles: bool) -> float:
    return gamma + (BAFFLE_GAMMA_BONUS if baffles else 0.0)


class AcousticField:
    """Precomputed propagation for one layout.

    Sources are indexed 0..n-1 (one per furniture item; all groups seated at an
    item emit from its centre) followed by static room sources (food counters).
    Listeners are the n items (and, separately, a 1 m grid for the heatmap).
    """

    def __init__(self, layout: Layout, gamma: float, grid_cell: float = 1.0, dynamic_points=None):
        self.layout = layout
        self.gamma = gamma
        self.room_poly = np.array(layout.room.vertices_m, dtype=float)
        self.ambient_db = layout.room.ambient_db
        items = layout.items
        self.n = len(items)
        self.item_pos = np.array([[it.x_m, it.y_m] for it in items], dtype=float).reshape(-1, 2)
        self.item_polys = [G.item_polygon(it) for it in items]

        self.static = []
        for f in layout.room.features:
            if f.type in STATIC_SOURCE_DEFAULT_DB:
                lo, hi = f.active_min if f.active_min else (180, 390)
                db = f.noise_db if f.noise_db is not None else STATIC_SOURCE_DEFAULT_DB[f.type]
                self.static.append({"id": f.id, "pos": (f.x, f.y), "db": db, "active": (int(lo), int(hi))})
        self.m = len(self.static)
        static_pos = np.array([s["pos"] for s in self.static], dtype=float).reshape(-1, 2)
        # dynamic point sources (queue chatter at food lines / cashier lanes / dish return)
        dyn = np.array(dynamic_points or [], dtype=float).reshape(-1, 2)
        self.k = len(dyn)
        self.src_pos = np.vstack([self.item_pos, static_pos, dyn])
        self.ns = self.n + self.m + self.k

        # barriers: tall items with acoustic loss
        self.barriers = [
            (k, self.item_polys[k], float(it.properties.acoustic_loss_db))
            for k, it in enumerate(items)
            if it.dimensions_m.height >= BARRIER_MIN_HEIGHT_M and it.properties.acoustic_loss_db > 0
        ]
        self.enclosures = {k: float(it.properties.acoustic_loss_db) for k, it in enumerate(items)
                           if it.properties.is_call_pod}

        src_idx = np.concatenate([np.arange(self.n), -np.ones(self.m + self.k, dtype=int)])
        att = self._attenuation(self.src_pos, src_idx, self.item_pos, np.arange(self.n))
        coef = 10.0 ** (-att / 10.0)
        if self.n:
            coef[np.arange(self.n), np.arange(self.n)] = 0.0  # i != j
        self.coef = coef  # (ns, n)

        # heatmap grid
        x0, y0, x1, y1 = G.polygon_bbox(self.room_poly)
        xs = np.arange(x0 + grid_cell / 2, x1, grid_cell)
        ys = np.arange(y0 + grid_cell / 2, y1, grid_cell)
        X, Y = np.meshgrid(xs, ys)
        inside = G.points_in_polygon(X, Y, self.room_poly)
        self.grid = {"x0": x0, "y0": y0, "cell": grid_cell, "nx": len(xs), "ny": len(ys), "inside": inside}
        pts = np.stack([X[inside], Y[inside]], axis=1)
        if len(pts):
            gatt = self._attenuation(self.src_pos, src_idx, pts, -np.ones(len(pts), dtype=int))
            self.grid_coef = 10.0 ** (-gatt / 10.0)  # (ns, G)
        else:
            self.grid_coef = np.zeros((self.ns, 0))

    # ------------------------------------------------------------------
    def _attenuation(self, S, s_idx, L, l_idx) -> np.ndarray:
        ns, nl = len(S), len(L)
        if ns == 0 or nl == 0:
            return np.zeros((ns, nl))
        A = np.repeat(S, nl, axis=0)
        B = np.tile(L, (ns, 1))
        si = np.repeat(s_idx, nl)
        li = np.tile(l_idx, ns)
        d = np.hypot(A[:, 0] - B[:, 0], A[:, 1] - B[:, 1])
        att = 10.0 * self.gamma * np.log10(np.maximum(1.0, d))
        for k, poly, loss in self.barriers:
            hit = G.segments_hit_polygon(A, B, poly)
            hit &= (si != k) & (li != k)
            att += loss * hit
        for k, loss in self.enclosures.items():
            att += loss * (((si == k) | (li == k)) & (si != li))
        if len(self.room_poly) > 4 or not _is_convex(self.room_poly):
            walls = G.segments_cross_polygon_edges(A, B, self.room_poly, strict=True)
            att += WALL_LOSS_DB * walls
        return att.reshape(ns, nl)

    def static_energy(self, minute: int) -> np.ndarray:
        out = np.zeros(self.m)
        for k, s in enumerate(self.static):
            lo, hi = s["active"]
            if lo <= minute < hi:
                out[k] = 10.0 ** (s["db"] / 10.0)
        return out

    def grid_db(self, mean_src_energy: np.ndarray) -> List[List[Optional[float]]]:
        amb = 10.0 ** (self.ambient_db / 10.0)
        vals = 10.0 * np.log10(amb + mean_src_energy @ self.grid_coef)
        inside = self.grid["inside"]
        out = np.full(inside.shape, np.nan)
        out[inside] = vals
        return [[None if np.isnan(v) else round(float(v), 1) for v in row] for row in out]


def _is_convex(poly: np.ndarray) -> bool:
    n = len(poly)
    sign = 0
    for i in range(n):
        a, b, c = poly[i], poly[(i + 1) % n], poly[(i + 2) % n]
        cr = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0])
        if abs(cr) < 1e-12:
            continue
        s = 1 if cr > 0 else -1
        if sign == 0:
            sign = s
        elif s != sign:
            return False
    return True

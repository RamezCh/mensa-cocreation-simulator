"""Walking: the navigation grid, the router people follow, doors and the traffic heat-map grid."""
from __future__ import annotations

import math
import numpy as np
from typing import Dict

from .. import geometry as G
from ..schemas import Layout
from .constants import (
    CHAIR_BLOCK_R, NAV_CELL_M, NAV_CLEARANCE_M, NAV_EDGE_COST, NAV_HARD_COST, NAV_SOFT_COST, NAV_SOLID_COST, ROUTE_DETOUR_FRAC,
    ROUTE_DETOUR_MAX_M, ROUTE_LANE_M, ROUTE_MIN_LEN_M, ROUTE_VARIANTS,
    NAV_WALKABLE_FEATURES, TRAFFIC_CELL_M,
)
from .furniture import bench_polygons, chair_spots, seating_style


def nav_codes(nav: dict) -> np.ndarray:
    return np.array([[ord(ch) - 48 for ch in row] for row in nav["walk"]], dtype=np.int8)


class NavRouter:
    """Shortest walking routes on the navigation grid.

    Kept in step with PathFinder in frontend/src/movement.ts, so the routes the simulation
    counts for the traffic heat map are the routes the live view draws:
    - the same grid codes (1 free, 2 soft, 3 hard, 4 solid) and costs (edge of free space, soft, hard, solid),
    - the same step cost: length x (1 + mean cost of the two cells),
    - the same smoothing: straight line when nothing is in the way, else string-pulling
      along the grid path with line-of-sight on cells that have free space all round.
    """

    def __init__(self, nav: dict):
        from scipy import ndimage, sparse
        self.x0, self.y0, self.cell, self.nx, self.ny = nav["x0"], nav["y0"], nav["cell"], nav["nx"], nav["ny"]
        code = nav_codes(nav)
        inside = code > 0
        if not inside.any():
            self.ok = False
            return
        self.ok = True
        self.code = code
        self.free = code == 1
        self.walk = (code == 1) | (code == 2)
        _, (ii, jj) = ndimage.distance_transform_edt(~inside, return_indices=True)
        self.snap_idx = (ii * self.nx + jj).astype(np.int32)
        clear = ndimage.binary_erosion(self.free, structure=np.ones((3, 3), dtype=bool))
        self.clear = clear
        cost = np.where(code == 1, np.where(clear, 0.0, NAV_EDGE_COST),
                        np.where(code == 2, NAV_SOFT_COST, np.where(code == 3, NAV_HARD_COST, NAV_SOLID_COST)))
        ny, nx = code.shape
        idx = np.arange(nx * ny).reshape(ny, nx)
        rows, cols, wts = [], [], []
        for dj, di, w in ((0, 1, 1.0), (1, 0, 1.0), (1, 1, math.sqrt(2)), (1, -1, math.sqrt(2))):
            sa = (slice(max(0, -dj), ny - max(0, dj)), slice(max(0, -di), nx - max(0, di)))
            sb = (slice(max(0, dj), ny - max(0, -dj)), slice(max(0, di), nx - max(0, -di)))
            ok = inside[sa] & inside[sb]
            if dj and di:
                # no corner cutting: a diagonal step needs both cells beside it to be walkable
                ok &= self.walk[sa[0], sb[1]] & self.walk[sb[0], sa[1]]
            ia, ib = idx[sa][ok], idx[sb][ok]
            ca, cb = cost.ravel()[ia], cost.ravel()[ib]
            wab = w * (1.0 + 0.5 * (ca + cb))     # the same both ways
            rows += [ia, ib]
            cols += [ib, ia]
            wts += [wab, wab]
        self.graph = sparse.csr_matrix((np.concatenate(wts), (np.concatenate(rows), np.concatenate(cols))),
                                       shape=(nx * ny, nx * ny))
        self.trees: Dict[int, np.ndarray] = {}
        self.paths: Dict[tuple, list] = {}
        # finished routes by exact start and end point: seats, machines and doors don't move, so the same walk
        # comes up again and again (within a day and across simulated days); the answer is always the same
        self.routes: Dict[tuple, tuple] = {}

    CACHE = 1500

    def cell_of(self, p) -> int:
        i = min(self.nx - 1, max(0, int((p[0] - self.x0) / self.cell)))
        j = min(self.ny - 1, max(0, int((p[1] - self.y0) / self.cell)))
        return int(self.snap_idx[j, i])

    def center(self, c: int):
        return (self.x0 + (c % self.nx + 0.5) * self.cell, self.y0 + (c // self.nx + 0.5) * self.cell)

    def line_of_sight(self, a, b, grid: np.ndarray) -> bool:
        """True if the straight line a-b only crosses cells set in grid (sampled every quarter cell)."""
        return bool(self.sight_from(a, np.array([b], dtype=float), grid)[0])

    def sight_from(self, a, bs: np.ndarray, grid: np.ndarray) -> np.ndarray:
        """line_of_sight from a to every point in bs (shape k x 2) at once."""
        d = bs - np.asarray(a, dtype=float)
        steps = np.maximum(1, np.ceil(np.hypot(d[:, 0], d[:, 1]) / (self.cell * 0.25))).astype(int)
        f = np.minimum(np.arange(int(steps.max()) + 1)[None, :] / steps[:, None], 1.0)
        i = np.floor((a[0] + d[:, :1] * f - self.x0) / self.cell).astype(int)
        j = np.floor((a[1] + d[:, 1:] * f - self.y0) / self.cell).astype(int)
        ok = (i >= 0) & (j >= 0) & (i < self.nx) & (j < self.ny)
        hit = np.zeros(ok.shape, dtype=bool)
        hit[ok] = grid[j[ok], i[ok]]
        return hit.all(axis=1)

    def walkable(self, p) -> bool:
        i, j = math.floor((p[0] - self.x0) / self.cell), math.floor((p[1] - self.y0) / self.cell)
        return 0 <= i < self.nx and 0 <= j < self.ny and bool(self.walk[j, i])

    def smooth(self, cells: list) -> list:
        """String-pull a grid path into a few straight legs (same rules as PathFinder.smooth).

        Candidates are the path's turning points. From each point, go to the farthest later
        turning point that is visible over clear cells (cells with free space all round);
        if none is, follow the grid path to the next turning point.
        """
        n = len(cells)
        if n <= 2:
            return [self.center(c) for c in cells]
        turns = [0]
        for k in range(1, n - 1):
            if cells[k] - cells[k - 1] != cells[k + 1] - cells[k]:
                turns.append(k)
        turns.append(n - 1)
        P = np.array([self.center(cells[k]) for k in turns], dtype=float)
        walk = self.walk.ravel()
        ok_end = np.array([bool(walk[cells[k]]) for k in turns])
        out = [tuple(P[0])]
        i = 0
        while i < len(turns) - 1:
            j = i + 1
            if ok_end[i] and i + 1 < len(turns):
                cand = np.arange(i + 1, len(turns))[ok_end[i + 1:]]
                if len(cand):
                    vis = cand[self.sight_from(P[i], P[cand], self.clear)]
                    if len(vis):
                        j = int(vis.max())
            out.append(tuple(P[j]))
            i = j
        return out

    def route(self, a, b) -> list:
        key = (a[0], a[1], b[0], b[1])
        hit = self.routes.get(key)
        if hit is not None:
            return list(hit)
        out = self._route(a, b)
        if len(self.routes) > 50000:
            self.routes.clear()
        self.routes[key] = tuple(out)
        return out

    def vary(self, pts: list, v: int) -> list:
        """One of ROUTE_VARIANTS ways of walking the route pts (see constants). Each turning point moves sideways
        as far as it can (the full offset, half of it, or not at all) while it stands on clear floor and the leg to
        it stays walkable, so a route squeezed past furniture keeps its line there. Same rules as varyPath in
        frontend/src/movement.ts."""
        if not self.ok or v < 2 or len(pts) < 2:
            return pts
        pts = [(float(p[0]), float(p[1])) for p in pts]
        L = sum(math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]) for k in range(1, len(pts)))
        if L < ROUTE_MIN_LEN_M:
            return pts
        side = -1.0 if v % 2 == 0 else 1.0
        if v < 4:
            # keep a lane beside the shortest line: the start and end stay, the rest shifts sideways
            e = min(1.0, 0.25 * L)
            p0, k0 = _along(pts, e)
            p1, k1 = _along(pts, L - e)
            anchors = [(p0, _dir(pts[k0 - 1], pts[k0]))]
            anchors += [(pts[k], _dir(pts[k - 1], pts[k + 1])) for k in range(k0, k1)]
            anchors += [(p1, _dir(pts[k1 - 1], pts[k1]))]
            off = side * ROUTE_LANE_M
            head, tail = pts[:k0], pts[k1:]      # near the start and the end the route keeps its line
        else:
            # a small detour to one side halfway
            p, k = _along(pts, 0.5 * L)
            anchors = [(p, _dir(pts[k - 1], pts[k]))]
            off = side * min(ROUTE_DETOUR_FRAC * L, ROUTE_DETOUR_MAX_M)
            head, tail = pts[:k], pts[k:]
        out = list(head)
        for p, d in anchors:
            for f in (1.0, 0.5, 0.0):
                q = (p[0] - d[1] * off * f, p[1] + d[0] * off * f)
                if (f == 0.0 or self._on_clear(q)) and self._leg_ok(out[-1], q, len(out) == 1, False):
                    out.append(q)
                    break
            else:
                return pts
        if not self._leg_ok(out[-1], tail[0], len(out) == 1, len(tail) == 1):
            return pts
        return out + tail

    def _leg_ok(self, a, b, a_end: bool, b_end: bool) -> bool:
        """A leg is walkable; the last half metre at the route's own start or end (a door, a seat inside its
        table) is not checked, the shortest route has to get there too."""
        L = math.hypot(b[0] - a[0], b[1] - a[1])
        if L < 1e-9:
            return True
        cut = min(0.5, 0.45 * L)
        fa, fb = (cut / L if a_end else 0.0), (1.0 - cut / L if b_end else 1.0)
        pa = (a[0] + (b[0] - a[0]) * fa, a[1] + (b[1] - a[1]) * fa)
        pb = (a[0] + (b[0] - a[0]) * fb, a[1] + (b[1] - a[1]) * fb)
        return self.line_of_sight(pa, pb, self.walk)

    def _on_clear(self, p) -> bool:
        i, j = math.floor((p[0] - self.x0) / self.cell), math.floor((p[1] - self.y0) / self.cell)
        return 0 <= i < self.nx and 0 <= j < self.ny and bool(self.clear[j, i])

    def _route(self, a, b) -> list:
        if not self.ok:
            return [a, b]
        a_free, b_free = self.walkable(a), self.walkable(b)
        if a_free and b_free and self.line_of_sight(a, b, self.clear):
            return [a, b]
        s, t = self.cell_of(a), self.cell_of(b)
        if s == t:
            return [a, b]
        body = self.paths.get((s, t))
        if body is None:
            body = self._grid_path(s, t)
            if len(self.paths) > 20000:
                self.paths.clear()
            self.paths[(s, t)] = body
        if body is None:
            return [a, b]
        if a_free and len(body) > 1 and self.line_of_sight(a, body[1], self.clear):
            body = body[1:]
        if b_free and len(body) > 1 and self.line_of_sight(body[-2], b, self.clear):
            body = body[:-1]
        out = [a]
        for p in body:
            if math.hypot(p[0] - out[-1][0], p[1] - out[-1][1]) > 1e-6:
                out.append(p)
        out.append(b)
        return out

    def _grid_path(self, s: int, t: int):
        """Smoothed grid path between cells s and t, or None if t can't be reached from s."""
        from scipy.sparse import csgraph
        if t in self.trees:
            pred, root, frm = self.trees[t], t, s
        elif s in self.trees:
            pred, root, frm = self.trees[s], s, t
        else:
            if len(self.trees) >= self.CACHE:
                self.trees.pop(next(iter(self.trees)))
            _, pred = csgraph.dijkstra(self.graph, directed=True, indices=t, return_predecessors=True)
            pred = pred.astype(np.int32)
            self.trees[t] = pred
            root, frm = t, s
        cells = [frm]
        c = frm
        guard = 0
        while c != root and guard < self.nx * self.ny:
            c = int(pred[c])
            if c < 0:
                return None
            cells.append(c)
            guard += 1
        if root == s:
            cells.reverse()
        return self.smooth(cells)



def route_variant(gid: int) -> int:
    """The way of walking (0 .. ROUTE_VARIANTS-1) of group gid; the live view computes the same from the same id."""
    return (((gid * 2654435761) & 0xFFFFFFFF) >> 7) % ROUTE_VARIANTS


def _along(pts: list, d: float):
    """The point d metres along the polyline pts, and the index of the segment's end point."""
    for k in range(1, len(pts)):
        seg = math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1])
        if d <= seg or k == len(pts) - 1:
            f = min(1.0, d / seg) if seg > 1e-9 else 1.0
            return (pts[k - 1][0] + (pts[k][0] - pts[k - 1][0]) * f, pts[k - 1][1] + (pts[k][1] - pts[k - 1][1]) * f), k
        d -= seg
    return pts[-1], len(pts) - 1


def _dir(a, b):
    """Unit direction from a to b."""
    dx, dy = b[0] - a[0], b[1] - a[1]
    n = math.hypot(dx, dy)
    return (dx / n, dy / n) if n > 1e-9 else (0.0, 0.0)


def traffic_grid_spec(layout: Layout) -> dict:
    room = np.array(layout.room.vertices_m, dtype=float)
    x0, y0 = room.min(axis=0)
    x1, y1 = room.max(axis=0)
    c = TRAFFIC_CELL_M
    nx, ny = int(math.ceil((x1 - x0) / c)), int(math.ceil((y1 - y0) / c))
    X, Y = np.meshgrid(x0 + (np.arange(nx) + 0.5) * c, y0 + (np.arange(ny) + 0.5) * c)
    inside = G.points_in_polygon(X.ravel(), Y.ravel(), room).reshape(ny, nx)
    return {"x0": float(x0), "y0": float(y0), "cell": c, "nx": nx, "ny": ny, "inside": inside}


def nav_grid(layout: Layout, cell: float = NAV_CELL_M) -> dict:
    room = np.array(layout.room.vertices_m, dtype=float)
    x0, y0 = room.min(axis=0)
    x1, y1 = room.max(axis=0)
    nx, ny = int(math.ceil((x1 - x0) / cell)), int(math.ceil((y1 - y0) / cell))
    cx = x0 + (np.arange(nx) + 0.5) * cell
    cy = y0 + (np.arange(ny) + 0.5) * cell
    X, Y = np.meshgrid(cx, cy)
    px, py = X.ravel(), Y.ravel()
    c = NAV_CLEARANCE_M
    inside = G.points_in_polygon(px, py, room)
    margin = inside.copy()
    for dx, dy in ((c, 0), (-c, 0), (0, c), (0, -c), (c, c), (c, -c), (-c, c), (-c, -c)):
        margin &= G.points_in_polygon(px + dx, py + dy, room)
    margin = inside & ~margin
    hard, solid = np.zeros_like(inside), np.zeros_like(inside)
    soft = margin.copy()
    h = cell / 2 + c
    q = cell / 2
    touch = [(0, 0), (h, 0), (-h, 0), (0, h), (0, -h), (q, q), (q, -q), (-q, q), (-q, -q)]
    hard_polys = [G.item_polygon(it) for it in layout.items]
    soft_polys = []
    wall_polys, wall_lines = [], []
    for it in layout.items:
        style = seating_style(it)
        if style not in ("chairs", "stools", "benches"):
            continue
        n = max([m.seat_capacity for m in it.modes] or [0])
        if n <= 0:
            continue
        if style == "benches":
            soft_polys += bench_polygons(it)
            continue
        for cx_, cy_ in chair_spots(it, n):
            soft |= np.hypot(px - cx_, py - cy_) < CHAIR_BLOCK_R + c
    for f in layout.room.features:
        if f.type == "entry_door" and getattr(f, "staff_only", False):
            # a staff-only door is kept closed for visitors: its gap blocks like the wall it sits in
            ang = math.radians(f.rotation_deg or 0.0)
            ux, uy, half, t = math.cos(ang), math.sin(ang), (f.width_m or 0.9) / 2 + 0.05, 0.08
            wall_polys.append(np.array([[f.x - ux * half - uy * t, f.y - uy * half + ux * t],
                                        [f.x + ux * half - uy * t, f.y + uy * half + ux * t],
                                        [f.x + ux * half + uy * t, f.y + uy * half - ux * t],
                                        [f.x - ux * half + uy * t, f.y - uy * half - ux * t]]))
            continue
    for f in layout.room.features:
        if f.type in NAV_WALKABLE_FEATURES and not (f.type == "cashier_lane" and f.queue_side_deg is not None) \
                and not (f.type == "zone" and getattr(f, "solid", False)):
            continue
        if f.type == "stairs" and f.capacity_ppm:
            # the stair opening itself is not floor: people step on and off at the landing
            if f.radius_m:
                hard |= np.hypot(px - f.x, py - f.y) < f.radius_m - 0.05
            continue
        if f.type == "wall":
            # interior walls block like the outer walls: only their door gaps can be walked through
            wall_polys += G.wall_polygons(f)
            wall_lines += list(zip(*G.line_segments(f, ("wall",))))
            continue
        if f.type == "curtain":
            # curtains can be pushed aside: walkable, but people prefer to go around
            segs = G.curtain_segments(f)
            if segs is not None:
                soft |= G.points_near_segments(px, py, segs, 0.1 + c)
            continue
        if f.type == "column":
            hard |= np.hypot(px - f.x, py - f.y) < (f.radius_m or 0.3) + c
            solid |= np.hypot(px - f.x, py - f.y) < (f.radius_m or 0.3)
            continue
        fp = G.feature_footprint(f, room)
        if fp is not None:
            hard_polys.append(fp)

    def mark(polys, offs, out):
        for poly in polys:
            x_lo, y_lo = poly.min(axis=0) - c - cell
            x_hi, y_hi = poly.max(axis=0) + c + cell
            sel = (px > x_lo) & (px < x_hi) & (py > y_lo) & (py < y_hi) & inside
            if not sel.any():
                continue
            idx = np.nonzero(sel)[0]
            hit = np.zeros(len(idx), dtype=bool)
            for dx, dy in offs:
                hit |= G.points_in_polygon(px[idx] + dx, py[idx] + dy, poly)
            out[idx[hit]] = True

    mark(hard_polys, touch, hard)
    mark(hard_polys, [(0, 0)], solid)
    mark(soft_polys, [(0, 0)], soft)
    walls = np.zeros_like(inside)
    mark(wall_polys, [(0, 0), (q, 0), (-q, 0), (0, q), (0, -q)], walls)
    # a partition thinner than the distance between those test points could fall between two of them and be walked
    # through: every cell its middle line runs through is wall as well
    walls = walls.reshape(ny, nx)
    for a, b in wall_lines:
        k = max(1, int(math.ceil(float(np.hypot(*(b - a))) / (cell / 20))))
        p = a + (b - a) * (np.arange(k + 1)[:, None] / k)
        i, j = np.floor((p[:, 0] - x0) / cell).astype(int), np.floor((p[:, 1] - y0) / cell).astype(int)
        on = (i >= 0) & (j >= 0) & (i < nx) & (j < ny)
        walls[j[on], i[on]] = True
    walls = walls.ravel()
    code = np.where(~inside | walls, 0, np.where(solid, 4, np.where(hard, 3, np.where(soft, 2, 1)))).reshape(ny, nx)
    return {"x0": float(x0), "y0": float(y0), "cell": cell, "nx": nx, "ny": ny,
            "walk": ["".join(str(v) for v in row) for row in code.tolist()]}


def _access(layout: Layout):
    ent, ext = [], []
    for f in layout.room.features:
        if f.type == "stairs" or (f.type == "entry_door" and f.role and f.role != "internal"):
            role = f.role or "both"
            pt = (f.landing_x if f.landing_x is not None else f.x, f.landing_y if f.landing_y is not None else f.y)
            if role in ("entrance", "both"):
                ent.append((pt, f.id))
            if role in ("exit", "both"):
                ext.append((pt, f.id))
    doors = [((f.x, f.y), f.id) for f in layout.room.features if f.type == "entry_door" and not f.role]
    # doors inside the building (role "internal") are never where people arrive or leave
    ent = ent or doors or [(tuple(layout.room.vertices_m[0]), None)]
    ext = ext or doors or ent
    return ent, ext


def access_points(layout: Layout):
    ent, ext = _access(layout)
    return [p for p, _ in ent], [p for p, _ in ext]


def access_sources(layout: Layout):
    ent, ext = _access(layout)
    return [s for _, s in ent], [s for _, s in ext]

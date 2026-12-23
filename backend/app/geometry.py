from __future__ import annotations

import math
from typing import Sequence, Tuple

import numpy as np

Point = Tuple[float, float]


def rect_corners(x: float, y: float, w: float, d: float, rot_deg: float) -> np.ndarray:
    t = math.radians(rot_deg)
    c, s = math.cos(t), math.sin(t)
    hw, hd = w / 2.0, d / 2.0
    local = np.array([[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]])
    rot = np.array([[c, -s], [s, c]])
    return local @ rot.T + np.array([x, y])


def circle_polygon(x: float, y: float, r: float, n: int = 20) -> np.ndarray:
    a = np.linspace(0, 2 * math.pi, n, endpoint=False)
    return np.stack([x + r * np.cos(a), y + r * np.sin(a)], axis=1)


def item_polygon(item) -> np.ndarray:
    dm = item.dimensions_m
    if getattr(item, "shape", "rect") == "circle":
        return circle_polygon(item.x_m, item.y_m, dm.width / 2.0)
    return rect_corners(item.x_m, item.y_m, dm.width, dm.depth, item.rotation_deg)


def polygon_edges(poly: np.ndarray) -> Tuple[np.ndarray, np.ndarray]:
    return poly, np.roll(poly, -1, axis=0)


def points_in_polygon(px: np.ndarray, py: np.ndarray, poly: np.ndarray) -> np.ndarray:
    px = np.asarray(px, dtype=float)
    py = np.asarray(py, dtype=float)
    inside = np.zeros(px.shape, dtype=bool)
    n = len(poly)
    for i in range(n):
        x1, y1 = poly[i]
        x2, y2 = poly[(i + 1) % n]
        if y1 == y2:
            continue
        cond = (y1 > py) != (y2 > py)
        xin = (x2 - x1) * (py - y1) / (y2 - y1) + x1
        inside ^= cond & (px < xin)
    return inside


def point_in_polygon(x: float, y: float, poly: np.ndarray) -> bool:
    return bool(points_in_polygon(np.array([x]), np.array([y]), poly)[0])


def point_segment_distance(px, py, x1, y1, x2, y2):
    px = np.asarray(px, dtype=float)
    py = np.asarray(py, dtype=float)
    dx, dy = x2 - x1, y2 - y1
    L2 = dx * dx + dy * dy
    if L2 == 0:
        return np.hypot(px - x1, py - y1)
    t = np.clip(((px - x1) * dx + (py - y1) * dy) / L2, 0.0, 1.0)
    return np.hypot(px - (x1 + t * dx), py - (y1 + t * dy))


def closest_point_on_segment(px, py, x1, y1, x2, y2) -> Point:
    dx, dy = x2 - x1, y2 - y1
    L2 = dx * dx + dy * dy
    if L2 == 0:
        return (x1, y1)
    t = max(0.0, min(1.0, ((px - x1) * dx + (py - y1) * dy) / L2))
    return (x1 + t * dx, y1 + t * dy)


def point_polygon_distance(x: float, y: float, poly: np.ndarray) -> float:
    if point_in_polygon(x, y, poly):
        return 0.0
    a, b = polygon_edges(poly)
    return float(min(point_segment_distance(x, y, *a[i], *b[i]) for i in range(len(poly))))


def polygon_polygon_distance(p: np.ndarray, q: np.ndarray) -> float:
    if convex_overlap(p, q, eps=0.0):
        return 0.0
    best = math.inf
    for P, Q in ((p, q), (q, p)):
        a, b = polygon_edges(Q)
        for vx, vy in P:
            for i in range(len(Q)):
                best = min(best, float(point_segment_distance(vx, vy, *a[i], *b[i])))
    return best


def convex_overlap(p: np.ndarray, q: np.ndarray, eps: float = 1e-6) -> bool:
    for poly in (p, q):
        a, b = polygon_edges(poly)
        for i in range(len(poly)):
            ex, ey = b[i] - a[i]
            axis = np.array([-ey, ex])
            n = np.hypot(*axis)
            if n == 0:
                continue
            axis /= n
            pp = p @ axis
            qq = q @ axis
            if pp.max() <= qq.min() + eps or qq.max() <= pp.min() + eps:
                return False
    return True


def polygons_overlap(p: np.ndarray, q: np.ndarray) -> bool:
    """Overlap test that also works for concave polygons (drawn areas)."""
    if points_in_polygon(p[:, 0], p[:, 1], q).any() or points_in_polygon(q[:, 0], q[:, 1], p).any():
        return True
    a, b = polygon_edges(p)
    return bool(segments_cross_polygon_edges(a, b, q, strict=True).any())


CURTAIN_DEFAULT_LOSS_DB = 10.0   # a multi-layer acoustic curtain; light fabric ~5, heavy sealed sound curtains ~20


WALL_DEFAULT_THICKNESS_M = 0.15


def line_segments(feature, kinds=("curtain", "wall")):
    """Polyline of a curtain or interior wall as (A, B) arrays of segment ends, or None."""
    v = getattr(feature, "vertices_m", None)
    if feature.type not in kinds or not v or len(v) < 2:
        return None
    p = np.array(v, dtype=float)
    return p[:-1], p[1:]


def curtain_segments(feature):
    return line_segments(feature, ("curtain",))


def wall_polygons(feature):
    """Each segment of an interior wall as a rectangle of the wall's thickness."""
    segs = line_segments(feature, ("wall",))
    if segs is None:
        return []
    t = feature.width_m or WALL_DEFAULT_THICKNESS_M
    out = []
    for a, b in zip(*segs):
        L = float(np.hypot(*(b - a)))
        if L < 1e-6:
            continue
        ang = math.degrees(math.atan2(b[1] - a[1], b[0] - a[0]))
        out.append(rect_corners((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, L, t, ang))
    return out


def points_near_segments(px, py, segs, r):
    A, B = segs
    hit = np.zeros(np.shape(px), dtype=bool)
    for a, b in zip(A, B):
        hit |= point_segment_distance(px, py, a[0], a[1], b[0], b[1]) < r
    return hit


def segments_cross_polyline(A: np.ndarray, B: np.ndarray, segs) -> np.ndarray:
    out = np.zeros(len(A), dtype=bool)
    for c, d in zip(*segs):
        out |= segments_cross_segment(A, B, c, d)
    return out


def area_polygon(feature):
    """Polygon of a drawn area (zone feature): its stored outline, else its rectangle / circle."""
    v = getattr(feature, "vertices_m", None)
    if v and len(v) >= 3:
        return np.array(v, dtype=float)
    if feature.x is None or feature.y is None:
        return None
    if feature.radius_m:
        return circle_polygon(feature.x, feature.y, feature.radius_m, 32)
    if feature.width_m and feature.depth_m:
        return rect_corners(feature.x, feature.y, feature.width_m, feature.depth_m, 0.0)
    return None


def circle_polygon_overlap(cx: float, cy: float, r: float, poly: np.ndarray, eps: float = 1e-6) -> bool:
    if point_in_polygon(cx, cy, poly):
        return True
    return point_polygon_distance(cx, cy, poly) < r - eps


def polygon_inside_polygon(inner: np.ndarray, outer: np.ndarray, tol: float = 1e-6) -> bool:
    for x, y in inner:
        if not point_in_polygon(x, y, outer) and point_polygon_distance(x, y, outer) > tol:
            return False
    a, b = polygon_edges(inner)
    hits = segments_cross_polygon_edges(a, b, outer, strict=True)
    return not bool(hits.any())


def _orient(ax, ay, bx, by, cx, cy):
    return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)


def indoor_polygon(room) -> np.ndarray:
    """The room outline without the parts outside the walls: each run of open (dashed) edges is replaced by a straight
    line (as indoorPolygon in frontend/src/shapes.ts)."""
    pts = np.array(room.vertices_m, dtype=float)
    segs = [np.array(e, dtype=float) for e in (getattr(room, "open_edges", None) or [])]

    def on(p, e):
        a, d = e[:2], e[2:] - e[:2]
        t = min(1.0, max(0.0, float((p - a) @ d) / (float(d @ d) or 1.0)))
        return float(np.hypot(*(p - a - t * d))) < 0.012
    n = len(pts)
    is_open = [any(on(pts[i], e) and on(pts[(i + 1) % n], e) for e in segs) for i in range(n)]
    keep = [i for i in range(n) if not (is_open[i] and is_open[i - 1])]
    return pts[keep] if len(keep) >= 3 else pts


def segments_cross_segment(A: np.ndarray, B: np.ndarray, c: Sequence[float], d: Sequence[float], strict: bool = False) -> np.ndarray:
    ax, ay = A[:, 0], A[:, 1]
    bx, by = B[:, 0], B[:, 1]
    cx, cy = c
    dx, dy = d
    o1 = _orient(ax, ay, bx, by, cx, cy)
    o2 = _orient(ax, ay, bx, by, dx, dy)
    o3 = _orient(cx, cy, dx, dy, ax, ay)
    o4 = _orient(cx, cy, dx, dy, bx, by)
    e = 1e-12
    if strict:
        return (o1 * o2 < -e) & (o3 * o4 < -e)
    return (o1 * o2 <= e) & (o3 * o4 <= e) & ~((np.abs(o1) < e) & (np.abs(o2) < e))


def segments_cross_polygon_edges(A: np.ndarray, B: np.ndarray, poly: np.ndarray, strict: bool = False) -> np.ndarray:
    out = np.zeros(len(A), dtype=bool)
    n = len(poly)
    for i in range(n):
        out |= segments_cross_segment(A, B, poly[i], poly[(i + 1) % n], strict=strict)
    return out


def segments_hit_polygon(A: np.ndarray, B: np.ndarray, poly: np.ndarray) -> np.ndarray:
    hit = segments_cross_polygon_edges(A, B, poly)
    mid = (A + B) / 2.0
    hit |= points_in_polygon(mid[:, 0], mid[:, 1], poly)
    return hit


def polygon_bbox(poly: np.ndarray) -> Tuple[float, float, float, float]:
    return float(poly[:, 0].min()), float(poly[:, 1].min()), float(poly[:, 0].max()), float(poly[:, 1].max())


def nearest_edge(poly: np.ndarray, x: float, y: float) -> Tuple[int, float]:
    a, b = polygon_edges(poly)
    dists = [float(point_segment_distance(x, y, *a[i], *b[i])) for i in range(len(poly))]
    i = int(np.argmin(dists))
    return i, dists[i]


def inward_normal(poly: np.ndarray, edge_idx: int) -> np.ndarray:
    a = poly[edge_idx]
    b = poly[(edge_idx + 1) % len(poly)]
    e = b - a
    n = np.array([-e[1], e[0]], dtype=float)
    n /= np.hypot(*n) or 1.0
    mid = (a + b) / 2.0
    probe = mid + n * 1e-3
    if not point_in_polygon(probe[0], probe[1], poly):
        n = -n
    return n


WALL_ALIGNED = {"food_counter": (3.0, 1.0), "food_line": (4.0, 1.0), "dish_return": (3.0, 0.8), "station": (1.6, 0.8)}


def wall_angle(room_poly: np.ndarray, x: float, y: float) -> float:
    idx, _ = nearest_edge(room_poly, x, y)
    a = room_poly[idx]
    b = room_poly[(idx + 1) % len(room_poly)]
    return math.degrees(math.atan2(b[1] - a[1], b[0] - a[0]))


def feature_footprint(feature, room_poly: np.ndarray):
    t = feature.type
    if t in WALL_ALIGNED:
        dw, dd = WALL_ALIGNED[t]
        w = feature.width_m or dw
        d = feature.depth_m or dd
        ang = feature.rotation_deg if feature.rotation_deg is not None else wall_angle(room_poly, feature.x, feature.y)
        return rect_corners(feature.x, feature.y, w, d, ang)
    if t == "cashier_lane":
        return rect_corners(feature.x, feature.y, feature.width_m or 1.2, feature.length_m or 8.0, feature.rotation_deg or 0.0)
    if t == "stairs":
        return rect_corners(feature.x, feature.y, feature.width_m or 3.0, feature.depth_m or 4.0, feature.rotation_deg or 0.0)
    if t == "elevator":
        return rect_corners(feature.x, feature.y, feature.width_m or 2.0, feature.depth_m or 2.2, feature.rotation_deg or 0.0)
    if t == "tray_station":
        return rect_corners(feature.x, feature.y, feature.width_m or 0.6, feature.depth_m or 0.6, feature.rotation_deg or 0.0)
    if t == "zone" and getattr(feature, "solid", False):
        return area_polygon(feature)
    return None


def lane_point(feature, frac: float) -> Tuple[float, float]:
    L = feature.length_m or 8.0
    t = math.radians(feature.rotation_deg or 0.0)
    dy = (frac - 0.5) * L
    return (feature.x - dy * math.sin(t), feature.y + dy * math.cos(t))

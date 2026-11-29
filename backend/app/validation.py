"""Pre-simulation spatial guardrails.

* bounding-box collisions (items vs items, columns, food counter, walls)
* continuous fire-egress aisle (>= 1.2 m clear width) from every item to an entry door
* power reach (has_power items > 3.0 m from an outlet without a daisy chain)
"""
from __future__ import annotations

import math
from typing import Dict, List

import numpy as np
from scipy import ndimage

from . import geometry as G
from .schemas import Layout

EGRESS_WIDTH_M = 1.2
POWER_REACH_M = 3.0
ACCESS_M = 1.4  # max narrow walking distance (m) from an item edge to the edge of a >=1.2 m aisle
MAX_CELLS = 160_000


def _issue(severity, code, message, item_ids=None, feature_ids=None):
    return {
        "severity": severity,
        "code": code,
        "message": message,
        "item_ids": item_ids or [],
        "feature_ids": feature_ids or [],
    }


def _nm(item) -> str:
    return f"{item.label} ({item.id})" if item.label else item.id


def _is_seating(item) -> bool:
    return any(m.seat_capacity > 0 for m in item.modes)


def validate_layout(layout: Layout, egress_width: float = EGRESS_WIDTH_M) -> Dict:
    room_poly = np.array(layout.room.vertices_m, dtype=float)
    issues: List[dict] = []
    polys = {it.id: G.item_polygon(it) for it in layout.items}

    # ---------------------------------------------------------------- ids
    seen = set()
    for it in layout.items:
        if it.id in seen:
            issues.append(_issue("error", "DUPLICATE_ID", f"Duplicate item id '{it.id}'.", [it.id]))
        seen.add(it.id)

    # ---------------------------------------------------------------- walls
    for it in layout.items:
        if not G.polygon_inside_polygon(polys[it.id], room_poly):
            issues.append(_issue("error", "OUTSIDE_ROOM", f"{_nm(it)} crosses a wall / lies outside the room.", [it.id]))

    # ---------------------------------------------------------------- item vs item
    items = layout.items
    for i in range(len(items)):
        for j in range(i + 1, len(items)):
            a, b = items[i], items[j]
            if G.convex_overlap(polys[a.id], polys[b.id]):
                issues.append(_issue("error", "COLLISION", f"{_nm(a)} overlaps {_nm(b)}.", [a.id, b.id]))

    # ---------------------------------------------------------------- vs fixed features
    columns = [f for f in layout.room.features if f.type == "column"]
    # every feature with a floor footprint (counters, food lines, cashier lanes, trays, dish return, stairs)
    fixed_polys = {}
    for f in layout.room.features:
        fp = G.feature_footprint(f, room_poly)
        if fp is not None:
            fixed_polys[f.id] = (f, fp)
    counter_polys = {fid: fp for fid, (f, fp) in fixed_polys.items() if f.type != "stairs"}
    stairs_polys = {fid: fp for fid, (f, fp) in fixed_polys.items() if f.type == "stairs"}
    for it in items:
        for c in columns:
            if G.circle_polygon_overlap(c.x, c.y, c.radius_m or 0.3, polys[it.id]):
                issues.append(_issue("error", "COLUMN_COLLISION", f"{_nm(it)} collides with column {c.id}.", [it.id], [c.id]))
        for fid, (f, cp) in fixed_polys.items():
            if G.convex_overlap(cp, polys[it.id]):
                what = f.type.replace("_", " ")
                issues.append(_issue("error", "FEATURE_COLLISION", f"{_nm(it)} overlaps the {what} {fid}.", [it.id], [fid]))

    # ---------------------------------------------------------------- power
    outlets = [f for f in layout.room.features if f.type == "power_outlet"]
    powered = set()
    for it in items:
        if it.properties.has_power and any(
            G.point_polygon_distance(o.x, o.y, polys[it.id]) <= POWER_REACH_M for o in outlets
        ):
            powered.add(it.id)
    changed = True
    while changed:  # propagate daisy chains
        changed = False
        for it in items:
            if it.id in powered or not (it.properties.has_power and it.properties.daisy_chain):
                continue
            for pid in list(powered):
                if G.polygon_polygon_distance(polys[it.id], polys[pid]) <= POWER_REACH_M:
                    powered.add(it.id)
                    changed = True
                    break
    for it in items:
        if it.properties.has_power and it.id not in powered:
            issues.append(_issue(
                "warning", "POWER_UNREACHABLE",
                f"{_nm(it)} is marked has_power but is > {POWER_REACH_M:.1f} m from an outlet without a daisy chain.",
                [it.id]))

    # ---------------------------------------------------------------- accessibility
    feats = layout.room.features
    has_stairs = any(f.type == "stairs" for f in feats)
    step_free = any(f.type in ("elevator", "entry_door") for f in feats)
    if has_stairs and not step_free:
        issues.append(_issue("warning", "NO_STEP_FREE_ACCESS",
                             "Only stairs lead into this floor: add an elevator (or a level entry door) for step-free access.",
                             feature_ids=[f.id for f in feats if f.type == "stairs"]))

    # ---------------------------------------------------------------- egress
    egress = _egress_analysis(layout, room_poly, polys, columns, counter_polys, egress_width, stairs_polys)
    issues.extend(egress.pop("issues"))

    n_err = sum(1 for i in issues if i["severity"] == "error")
    n_warn = sum(1 for i in issues if i["severity"] == "warning")
    return {
        "ok": n_err == 0,
        "n_errors": n_err,
        "n_warnings": n_warn,
        "issues": issues,
        "powered_item_ids": sorted(powered),
        "egress": egress,
    }


def _egress_analysis(layout, room_poly, polys, columns, counter_polys, width, stairs_polys=None) -> Dict:
    stairs_polys = stairs_polys or {}
    issues = []
    doors = [f for f in layout.room.features if f.type == "entry_door"]
    margin = 1.6
    x0, y0, x1, y1 = G.polygon_bbox(room_poly)
    x0 -= margin
    y0 -= margin
    x1 += margin
    y1 += margin
    cell = 0.1
    while ((x1 - x0) / cell) * ((y1 - y0) / cell) > MAX_CELLS:
        cell *= 1.25
    nx = int(math.ceil((x1 - x0) / cell))
    ny = int(math.ceil((y1 - y0) / cell))
    xs = x0 + (np.arange(nx) + 0.5) * cell
    ys = y0 + (np.arange(ny) + 0.5) * cell
    X, Y = np.meshgrid(xs, ys)  # (ny, nx)

    inside = G.points_in_polygon(X, Y, room_poly)
    blocked = ~inside

    def rasterize(poly):
        bx0, by0, bx1, by1 = G.polygon_bbox(poly)
        i0 = max(0, int((bx0 - x0) / cell) - 1)
        i1 = min(nx, int((bx1 - x0) / cell) + 2)
        j0 = max(0, int((by0 - y0) / cell) - 1)
        j1 = min(ny, int((by1 - y0) / cell) + 2)
        mask = np.zeros_like(blocked)
        if i1 > i0 and j1 > j0:
            mask[j0:j1, i0:i1] = G.points_in_polygon(X[j0:j1, i0:i1], Y[j0:j1, i0:i1], poly)
        return mask

    item_masks = {}
    for iid, poly in polys.items():
        m = rasterize(poly)
        if not m.any():  # thinner than a cell: use centre cell
            cx, cy = poly.mean(axis=0)
            i = int(np.clip((cx - x0) / cell, 0, nx - 1))
            j = int(np.clip((cy - y0) / cell, 0, ny - 1))
            m[j, i] = True
        item_masks[iid] = m
        blocked |= m
    for poly in counter_polys.values():
        blocked |= rasterize(poly)
    for c in columns:
        r = c.radius_m or 0.3
        blocked |= (X - c.x) ** 2 + (Y - c.y) ** 2 <= r * r

    # open the door gaps to the outside
    door_zone = np.zeros_like(blocked)
    for d in doors:
        idx, _ = G.nearest_edge(room_poly, d.x, d.y)
        a = room_poly[idx]
        b = room_poly[(idx + 1) % len(room_poly)]
        t = (b - a) / (np.hypot(*(b - a)) or 1.0)
        n_in = G.inward_normal(room_poly, idx)
        w = d.width_m or 1.2
        # local coords relative to door centre
        rx, ry = X - d.x, Y - d.y
        along = rx * t[0] + ry * t[1]
        across = rx * n_in[0] + ry * n_in[1]
        zone = (np.abs(along) <= w / 2) & (across <= 0.05) & (across >= -margin + cell)
        door_zone |= zone
    for poly in stairs_polys.values():  # stairwells are egress targets
        door_zone |= rasterize(poly)
    blocked &= ~door_zone

    free = ~blocked
    # distance (m) from each free cell centre to the nearest blocked cell centre.
    # Pad with a blocked border so the grid edge counts as a wall.
    padded = np.pad(free, 1, constant_values=False)
    dist = ndimage.distance_transform_edt(padded)[1:-1, 1:-1] * cell
    clear = free & (dist >= width / 2.0 - 1e-6)

    labels, _ = ndimage.label(clear, structure=np.ones((3, 3)))
    seeds = np.unique(labels[clear & door_zone])
    seeds = seeds[seeds > 0]
    network = np.isin(labels, seeds) if len(seeds) else np.zeros_like(clear)

    if not doors and not stairs_polys:
        issues.append(_issue("error", "NO_DOOR", "Room has no entry_door or stairs feature; egress cannot be checked."))
    elif not network.any():
        issues.append(_issue("error", "EGRESS_BLOCKED",
                             f"No continuous >= {width:.1f} m clear path starts at any entry door.",
                             feature_ids=[d.id for d in doors] + list(stairs_polys)))

    # distance from every cell to the egress network centre-zone
    if network.any():
        dnet = ndimage.distance_transform_edt(~network) * cell
    else:
        dnet = np.full(network.shape, np.inf)

    item_access = {}
    unreachable = []
    for it in layout.items:
        m = item_masks[it.id]
        acc = float(dnet[m].min()) if m.any() else math.inf
        item_access[it.id] = None if math.isinf(acc) else round(acc, 2)
        # dnet is measured to the aisle centre-zone; the aisle edge is width/2 closer
        if _is_seating(it) and acc - width / 2.0 > ACCESS_M + 1e-6:
            unreachable.append(it.id)
    for iid in unreachable:
        it = next(i for i in layout.items if i.id == iid)
        issues.append(_issue("error", "EGRESS_UNREACHABLE",
                             f"{_nm(it)} is not connected to a continuous >= {width:.1f} m egress aisle leading to a door.",
                             [iid]))

    # pinch points: free interior cells that are walkable but not part of a 1.2 m aisle
    code = np.zeros(blocked.shape, dtype=np.uint8)  # 0 outside/blocked
    code[free & inside] = 1  # free, narrower than egress width
    code[network & (inside | door_zone)] = 2  # egress network (aisle centre zone)
    rows = ["".join(map(str, r)) for r in code.tolist()]
    interior_free = (free & inside).sum()
    covered = (dnet[free & inside] <= width / 2.0 + 1e-6).sum() if interior_free else 0
    return {
        "issues": issues,
        "grid": {"x0": x0, "y0": y0, "cell": cell, "nx": nx, "ny": ny, "rows": rows},
        "item_access_m": item_access,
        "egress_coverage_pct": round(100.0 * covered / interior_free, 1) if interior_free else 0.0,
        "width_m": width,
    }

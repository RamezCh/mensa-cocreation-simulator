from __future__ import annotations

from typing import Dict, List

import numpy as np

from . import geometry as G
from .schemas import Layout

POWER_REACH_M = 3.0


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


def validate_layout(layout: Layout) -> Dict:
    room_poly = np.array(layout.room.vertices_m, dtype=float)
    issues: List[dict] = []
    polys = {it.id: G.item_polygon(it) for it in layout.items}

    seen = set()
    for it in layout.items:
        if it.id in seen:
            issues.append(_issue("error", "DUPLICATE_ID", f"Duplicate item id '{it.id}'.", [it.id]))
        seen.add(it.id)

    for it in layout.items:
        if not G.polygon_inside_polygon(polys[it.id], room_poly):
            issues.append(_issue("error", "OUTSIDE_ROOM", f"{_nm(it)} crosses a wall / lies outside the room.", [it.id]))

    items = layout.items
    for i in range(len(items)):
        for j in range(i + 1, len(items)):
            a, b = items[i], items[j]
            if G.convex_overlap(polys[a.id], polys[b.id]):
                issues.append(_issue("error", "COLLISION", f"{_nm(a)} overlaps {_nm(b)}.", [a.id, b.id]))

    columns = [f for f in layout.room.features if f.type == "column"]
    fixed_polys = {}
    for f in layout.room.features:
        fp = G.feature_footprint(f, room_poly)
        if fp is not None:
            fixed_polys[f.id] = (f, fp)
    walls = [(f, wp) for f in layout.room.features for wp in G.wall_polygons(f)]
    for it in items:
        for c in columns:
            if G.circle_polygon_overlap(c.x, c.y, c.radius_m or 0.3, polys[it.id]):
                issues.append(_issue("error", "COLUMN_COLLISION", f"{_nm(it)} collides with column {c.id}.", [it.id], [c.id]))
        for f, wp in walls:
            if G.convex_overlap(wp, polys[it.id]):
                issues.append(_issue("error", "WALL_COLLISION", f"{_nm(it)} runs into a wall ({f.label or f.id}).", [it.id], [f.id]))
                break
        for fid, (f, cp) in fixed_polys.items():
            hit = G.polygons_overlap(cp, polys[it.id]) if f.type == "zone" else G.convex_overlap(cp, polys[it.id])
            if hit:
                what = "solid area" if f.type == "zone" else f.type.replace("_", " ")
                issues.append(_issue("error", "FEATURE_COLLISION", f"{_nm(it)} overlaps the {what} {fid}.", [it.id], [fid]))

    outlets = [f for f in layout.room.features if f.type == "power_outlet"]
    powered = set()
    for it in items:
        if it.properties.has_power and any(
            G.point_polygon_distance(o.x, o.y, polys[it.id]) <= POWER_REACH_M for o in outlets
        ):
            powered.add(it.id)
    changed = True
    while changed:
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

    feats = layout.room.features
    has_stairs = any(f.type == "stairs" for f in feats)
    step_free = any(f.type in ("elevator", "entry_door") for f in feats)
    if has_stairs and not step_free:
        issues.append(_issue("warning", "NO_STEP_FREE_ACCESS",
                             "Only stairs lead into this floor: add an elevator (or a level entry door) for step-free access.",
                             feature_ids=[f.id for f in feats if f.type == "stairs"]))

    n_err = sum(1 for i in issues if i["severity"] == "error")
    n_warn = sum(1 for i in issues if i["severity"] == "warning")
    return {
        "ok": n_err == 0,
        "n_errors": n_err,
        "n_warnings": n_warn,
        "issues": issues,
        "powered_item_ids": sorted(powered),
    }

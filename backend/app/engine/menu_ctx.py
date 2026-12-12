"""Turns a menu day into what the simulation needs: dishes per counter, diets and prices."""
from __future__ import annotations

import numpy as np
from collections import defaultdict
from typing import Dict, List, Optional

from .. import menu as menu_lib


def build_menu_ctx(day, specs: List[dict]) -> Optional[dict]:
    if day is None:
        return None
    raw = [d.model_dump() if hasattr(d, "model_dump") else dict(d) for d in (day.dishes if hasattr(day, "dishes") else day.get("dishes", []))]
    slots: Dict[str, int] = defaultdict(int)
    for sp in specs:
        if sp["kind"] == "food":
            slots[sp["slot"]] += 1
    if not slots:
        return None
    dishes = [d for d in raw if d.get("category") in menu_lib.COUNTER_CATEGORIES and d.get("popularity", 1.0) > 0]
    assign = menu_lib.assign_counters(dishes, dict(slots))
    for d in dishes:
        d["counters"] = [c for c in assign.get(d["dish_id"], []) if c in slots]
    dishes = [d for d in dishes if d["counters"]]
    if not dishes:
        return None
    soup = next((i for i, d in enumerate(dishes) if d["category"] == "soup"), None)
    by_slot: Dict[str, List[str]] = {sl: [] for sl in slots}
    for d in dishes:
        for c in d["counters"]:
            by_slot[c].append(d["name"])
    return {
        "dishes": dishes,
        "price": np.array([[float(d["prices"].get(k, d["prices"].get("student", 2.0))) for k in menu_lib.PRICE_GROUPS]
                           for d in dishes]),
        "logpop": np.log(np.array([max(1e-6, float(d.get("popularity", 1.0))) for d in dishes])),
        "is_meat": np.array([d["diet"] in ("meat", "fish") for d in dishes]),
        "tags": [list(d.get("tags", [])) for d in dishes],
        "elig": {dt: np.array([menu_lib.eligible(dt, d) for d in dishes]) for dt in menu_lib.DIET_TYPES},
        "soup": soup,
        "slots": dict(slots),
        "by_slot": by_slot,
        "date": getattr(day, "date", None) if hasattr(day, "date") else day.get("date"),
        "weekday": getattr(day, "weekday", "") if hasattr(day, "weekday") else day.get("weekday", ""),
    }

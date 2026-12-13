"""Run simulated days in parallel worker processes, and keep prepared layouts warm between runs.

Each simulated day (seed) is independent, so the days of one run are spread over a pool of worker processes that
stays alive between runs. A worker prepares a layout once (navigation grid, routes, sound field) and keeps it, so the
next run of the same layout starts warm. Results are exactly the same as running the days one after another.
Set SIM_WORKERS=0 to switch the pool off (everything runs in the web process), or to a number of processes.
"""
from __future__ import annotations

import hashlib
import os
from concurrent.futures import ProcessPoolExecutor
from typing import Optional

from .engine import prepare, run_seed

_PREPS: dict = {}          # prepared layouts in this process, newest last
_MAX_PREPS = 6
_POOL: Optional[ProcessPoolExecutor] = None


def prep_key(layout_json: str, gamma: float, T: int) -> str:
    return hashlib.sha1(f"{layout_json}|{gamma!r}|{T}".encode()).hexdigest()


def get_prep(key: str, layout_json: str, gamma: float, T: int):
    """The prepared layout for this key, built once per process and reused (with its route memory)."""
    p = _PREPS.pop(key, None)
    if p is None:
        from .schemas import Layout
        p = prepare(Layout.model_validate_json(layout_json), gamma, T)
        while len(_PREPS) >= _MAX_PREPS:
            _PREPS.pop(next(iter(_PREPS)))
    _PREPS[key] = p
    return p


def _day(key, layout_json, gamma, T, personas, seed, kw):
    return run_seed(get_prep(key, layout_json, gamma, T), personas, seed, **kw)


def _noop():
    return os.getpid()


def workers() -> int:
    env = os.environ.get("SIM_WORKERS")
    if env is not None:
        try:
            return max(0, int(env))
        except ValueError:
            pass
    return max(0, min(8, (os.cpu_count() or 1) - 1))


def pool() -> Optional[ProcessPoolExecutor]:
    global _POOL
    if _POOL is None and workers() >= 1:
        _POOL = ProcessPoolExecutor(max_workers=workers())
    return _POOL


def warm_up():
    """Start the worker processes now (at server start), so the first run doesn't wait for them."""
    p = pool()
    if p is not None:
        for f in [p.submit(_noop) for _ in range(workers())]:
            f.result()


def shutdown():
    global _POOL
    if _POOL is not None:
        _POOL.shutdown(cancel_futures=True)
        _POOL = None


def run_days(key, layout_json, gamma, T, personas, seeds, kw_for):
    """Run all days; kw_for(k) gives the keyword arguments for the k-th day. Falls back to this process."""
    p = pool() if len(seeds) >= 2 else None
    if p is not None:
        try:
            futs = [p.submit(_day, key, layout_json, gamma, T, personas, s, kw_for(k)) for k, s in enumerate(seeds)]
            return [f.result() for f in futs]
        except Exception:          # a broken pool (killed worker, platform limits): run here instead
            shutdown()
    prep = get_prep(key, layout_json, gamma, T)
    return [run_seed(prep, personas, s, **kw_for(k)) for k, s in enumerate(seeds)]

from __future__ import annotations

import json
import re
import shutil
from pathlib import Path
from typing import Dict, List, Optional

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from . import menu as menu_lib
from .runner import circularity_pct, run_simulation
from .schemas import Layout, Menu, Persona, SimulationRequest, StaffProfile
from .validation import validate_layout

APP_DIR = Path(__file__).resolve().parent
DATA_DIR = APP_DIR / "data"
SAMPLE_DIR = DATA_DIR / "layouts"
DEFAULT_PERSONAS = DATA_DIR / "personas.json"
STORE_DIR = APP_DIR.parent / "storage"
SAVED_DIR = STORE_DIR / "layouts"
RUNS_DIR = STORE_DIR / "runs"
PERSONAS_FILE = STORE_DIR / "personas.json"
DEFAULT_STAFF = DATA_DIR / "staff.json"
STAFF_FILE = STORE_DIR / "staff.json"
PERSONA_SETS_DIR = STORE_DIR / "persona_sets"
SAMPLE_MENUS_DIR = DATA_DIR / "menus"
MENUS_DIR = STORE_DIR / "menus"
for d in (SAVED_DIR, RUNS_DIR, PERSONA_SETS_DIR, MENUS_DIR):
    d.mkdir(parents=True, exist_ok=True)

app = FastAPI(title="TU Berlin Mensa Co-Creation Simulator", version="1.0.0")


@app.on_event("startup")
def _start_workers():
    # start the simulation worker processes in the background, so the first run doesn't wait for them
    import threading
    from . import parallel
    threading.Thread(target=parallel.warm_up, daemon=True).start()


@app.on_event("shutdown")
def _stop_workers():
    from . import parallel
    parallel.shutdown()


# Only pages served from this computer may call the API: the app itself (Vite on any port) or the built frontend.
app.add_middleware(CORSMiddleware, allow_origin_regex=r"https?://(localhost|127\.0\.0\.1|\[::1\])(:\d+)?",
                   allow_methods=["*"], allow_headers=["*"])

_SAFE = re.compile(r"^[A-Za-z0-9_\-]{1,80}$")


def _safe_id(s: str) -> str:
    if not _SAFE.match(s):
        raise HTTPException(400, "ids may only contain letters, digits, '_' and '-' (max 80 chars)")
    return s


def _read_json(p: Path):
    return json.loads(p.read_text(encoding="utf-8"))


def _write_json(p: Path, obj):
    p.write_text(json.dumps(obj, indent=2), encoding="utf-8")


@app.get("/api/health")
def health():
    return {"ok": True}


@app.get("/api/presets")
def presets():
    return {
        "furniture": _read_json(DATA_DIR / "furniture_presets.json"),
        "room_templates": _read_json(DATA_DIR / "room_templates.json"),
    }


def _layout_summary(lay: dict, source: str) -> dict:
    return {"layout_id": lay["layout_id"], "name": lay.get("name") or lay["layout_id"],
            "description": lay.get("description"), "source": source, "n_items": len(lay.get("items", [])),
            "preset_group": lay.get("preset_group"), "preset": lay.get("preset")}


@app.get("/api/layouts")
def list_layouts():
    out = {}
    for p in sorted(SAMPLE_DIR.glob("*.json")):
        lay = _read_json(p)
        out[lay["layout_id"]] = _layout_summary(lay, "sample")
    for p in sorted(SAVED_DIR.glob("*.json")):
        lay = _read_json(p)
        out[lay["layout_id"]] = _layout_summary(lay, "saved")
    return list(out.values())


@app.get("/api/layouts/{layout_id}")
def get_layout(layout_id: str):
    _safe_id(layout_id)
    for d in (SAVED_DIR, SAMPLE_DIR):
        p = d / f"{layout_id}.json"
        if p.exists():
            return _read_json(p)
    raise HTTPException(404, f"layout '{layout_id}' not found")


@app.put("/api/layouts/{layout_id}")
def save_layout(layout_id: str, layout: Layout):
    _safe_id(layout_id)
    if layout.layout_id != layout_id:
        raise HTTPException(400, "layout_id in body must match URL")
    _write_json(SAVED_DIR / f"{layout_id}.json", layout.model_dump(mode="json"))
    return {"saved": layout_id}


@app.delete("/api/layouts/{layout_id}")
def delete_layout(layout_id: str):
    _safe_id(layout_id)
    p = SAVED_DIR / f"{layout_id}.json"
    if not p.exists():
        raise HTTPException(404, "only user-saved layouts can be deleted")
    p.unlink()
    return {"deleted": layout_id}


def load_personas() -> List[dict]:
    p = PERSONAS_FILE if PERSONAS_FILE.exists() else DEFAULT_PERSONAS
    return _read_json(p)


# Built-in persona sets a layout can ask for ("persona_set"); a saved set of the same name replaces it.
BUILTIN_SETS = {"tu_hub": DATA_DIR / "personas_tu_hub.json", "bht_mensa": DATA_DIR / "personas_bht_mensa.json"}


def load_persona_set(name: str) -> Optional[List[dict]]:
    saved = PERSONA_SETS_DIR / f"{name}.json"
    if saved.exists():
        return _read_json(saved)
    if name in BUILTIN_SETS and BUILTIN_SETS[name].exists():
        return _read_json(BUILTIN_SETS[name])
    return None


@app.get("/api/personas")
def get_personas():
    return load_personas()


@app.put("/api/personas")
def put_personas(personas: List[Persona]):
    if not personas:
        raise HTTPException(400, "at least one persona is required")
    ids = [p.persona_id for p in personas]
    if len(set(ids)) != len(ids):
        raise HTTPException(400, "persona_id values must be unique")
    _write_json(PERSONAS_FILE, [p.model_dump(mode="json", exclude_none=True) for p in personas])
    return {"saved": len(personas)}


def load_staff() -> List[dict]:
    return _read_json(STAFF_FILE if STAFF_FILE.exists() else DEFAULT_STAFF)


@app.get("/api/staff")
def get_staff():
    return load_staff()


@app.put("/api/staff")
def put_staff(staff: List[StaffProfile]):
    if not staff:
        raise HTTPException(400, "at least one cashier profile is required")
    ids = [s.staff_id for s in staff]
    if len(set(ids)) != len(ids):
        raise HTTPException(400, "staff_id values must be unique")
    _write_json(STAFF_FILE, [s.model_dump(mode="json", exclude_none=True) for s in staff])
    return {"saved": len(staff)}


@app.post("/api/staff/reset")
def reset_staff():
    if STAFF_FILE.exists():
        STAFF_FILE.unlink()
    return load_staff()


@app.get("/api/persona-sets")
def list_persona_sets():
    out = [{"name": n, "n_personas": len(load_persona_set(n) or []), "builtin": True}
           for n in BUILTIN_SETS if not (PERSONA_SETS_DIR / f"{n}.json").exists()]
    for p in sorted(PERSONA_SETS_DIR.glob("*.json")):
        try:
            out.append({"name": p.stem, "n_personas": len(_read_json(p))})
        except Exception:
            continue
    return out


@app.get("/api/persona-sets/{name}")
def get_persona_set(name: str):
    _safe_id(name)
    found = load_persona_set(name)
    if found is None:
        raise HTTPException(404, "persona set not found")
    return found


@app.put("/api/persona-sets/{name}")
def save_persona_set(name: str, personas: List[Persona]):
    _safe_id(name)
    if not personas:
        raise HTTPException(400, "at least one persona is required")
    _write_json(PERSONA_SETS_DIR / f"{name}.json", [p.model_dump(mode="json", exclude_none=True) for p in personas])
    return {"saved": name}


@app.delete("/api/persona-sets/{name}")
def delete_persona_set(name: str):
    _safe_id(name)
    p = PERSONA_SETS_DIR / f"{name}.json"
    if not p.exists():
        raise HTTPException(404, "persona set not found")
    p.unlink()
    return {"deleted": name}


@app.post("/api/personas/reset")
def reset_personas():
    if PERSONAS_FILE.exists():
        PERSONAS_FILE.unlink()
    return load_personas()


def _menu_summary(m: dict, source: str) -> dict:
    return {"menu_id": m["menu_id"], "name": m.get("name") or m["menu_id"], "mensa": m.get("mensa"),
            "source": source, "days": [{"date": d.get("date"), "weekday": d.get("weekday", "")} for d in m.get("days", [])]}


@app.get("/api/menus")
def list_menus():
    out = {}
    for d, src in ((SAMPLE_MENUS_DIR, "sample"), (MENUS_DIR, "saved")):
        for p in sorted(d.glob("*.json")):
            m = _read_json(p)
            out[m["menu_id"]] = _menu_summary(m, src)
    return list(out.values())


@app.get("/api/menus/{menu_id}")
def get_menu(menu_id: str):
    _safe_id(menu_id)
    for d in (MENUS_DIR, SAMPLE_MENUS_DIR):
        p = d / f"{menu_id}.json"
        if p.exists():
            return _read_json(p)
    raise HTTPException(404, f"menu '{menu_id}' not found")


@app.put("/api/menus/{menu_id}")
def save_menu(menu_id: str, menu: Menu):
    _safe_id(menu_id)
    if menu.menu_id != menu_id:
        raise HTTPException(400, "menu_id in body must match URL")
    _write_json(MENUS_DIR / f"{menu_id}.json", menu.model_dump(mode="json"))
    return {"saved": menu_id}


@app.delete("/api/menus/{menu_id}")
def delete_menu(menu_id: str):
    _safe_id(menu_id)
    p = MENUS_DIR / f"{menu_id}.json"
    if not p.exists():
        raise HTTPException(404, "only saved or imported menus can be deleted")
    p.unlink()
    return {"deleted": menu_id}


@app.post("/api/menus/import")
def import_menu(body: Dict[str, str]):
    key = (body.get("mensa") or "").lower()
    url = body.get("url") or (menu_lib.KNOWN_MENSAS[key][1] if key in menu_lib.KNOWN_MENSAS else None)
    if not url or not url.startswith("https://www.stw.berlin/"):
        raise HTTPException(400, "give mensa 'bht' or 'tu', or a https://www.stw.berlin/... Mensa page URL")
    try:
        days = menu_lib.fetch_stw_menu(url)
    except Exception as e:
        raise HTTPException(502, f"could not load the menu from studierendenWERK: {e}")
    if not days:
        raise HTTPException(502, "the page loaded, but it contains no menu data")
    name = menu_lib.KNOWN_MENSAS[key][0] if key in menu_lib.KNOWN_MENSAS else "Imported Mensa"
    first = days[0]["date"].split(".")
    stamp = "_".join(reversed(first)) if len(first) == 3 else "import"
    mid = f"{key or 'mensa'}_imported_{stamp}"
    obj = {"menu_id": mid, "name": f"{name}, from {days[0]['date']}", "mensa": key or None, "source_url": url, "days": days}
    Menu.model_validate(obj)
    _write_json(MENUS_DIR / f"{mid}.json", obj)
    return obj


class _PreviewReq(BaseModel):
    layout: Layout
    menu: Menu
    day: int = 0


@app.post("/api/menus/preview")
def preview_menu(req: _PreviewReq):
    from .engine import _server_specs, build_menu_ctx
    if not req.menu.days:
        return {"by_slot": {}, "counters": {}, "slots": {}}
    day = req.menu.days[min(max(0, req.day), len(req.menu.days) - 1)]
    ctx = build_menu_ctx(day, _server_specs(req.layout))
    if not ctx:
        return {"by_slot": {}, "counters": {}, "slots": {}}
    return {"by_slot": ctx["by_slot"], "slots": ctx["slots"],
            "counters": {d["dish_id"]: d["counters"] for d in ctx["dishes"]}}


@app.post("/api/validate")
def validate(layout: Layout):
    res = validate_layout(layout)
    res["circularity_pct"] = round(circularity_pct(layout), 1)
    return res


@app.post("/api/simulate")
def simulate(req: SimulationRequest):
    # a layout can bring its own visitors (the TU hub uses the survey-based set); personas sent with the request win
    own = getattr(req.layout, "persona_set", None)
    personas = req.personas or [Persona(**p) for p in ((own and load_persona_set(own)) or load_personas())]
    if not req.layout.items and not req.layout.preset:
        raise HTTPException(400, "layout has no furniture")
    staff = [s.model_dump() for s in req.staff] if req.staff else load_staff()
    result = run_simulation(req.layout, personas, req.params, RUNS_DIR if req.save_run else None, staff=staff,
                            menu=req.menu)
    if req.save_run:
        run_dir = RUNS_DIR / result["run_id"]
        run_dir.mkdir(parents=True, exist_ok=True)
        _write_json(run_dir / "result.json", {k: v for k, v in result.items() if k != "playback"})
        if result.get("playback"):
            (run_dir / "playback.json").write_text(json.dumps(result["playback"]), encoding="utf-8")
        _write_json(run_dir / "staff.json", staff)
        if req.menu is not None:
            _write_json(run_dir / "menu.json", req.menu.model_dump(mode="json"))
        _write_json(run_dir / "layout.json", req.layout.model_dump(mode="json"))
        _write_json(run_dir / "personas.json", [p.model_dump(mode="json", exclude_none=True) for p in personas])
    return result


def _run_summary(res: dict) -> dict:
    return {
        "run_id": res["run_id"], "layout_id": res["layout_id"], "layout_name": res["layout_name"],
        "created_at": res["created_at"], "params": res["params"], "n_seeds": res["n_seeds"],
        "kpis": res["kpis"], "persona_kpis": res["persona_kpis"], "telemetry_file": res.get("telemetry_file"),
        # for comparing runs day by day (paired): runs with the same seeds share their visitors
        "per_seed_kpis": res.get("per_seed_kpis"), "robustness": res.get("robustness"), "warnings": res.get("warnings"),
    }


@app.get("/api/runs")
def list_runs():
    out = []
    for p in sorted(RUNS_DIR.glob("*/result.json"), reverse=True):
        try:
            out.append(_run_summary(_read_json(p)))
        except Exception:
            continue
    return out


@app.get("/api/runs/{run_id}")
def get_run(run_id: str):
    _safe_id(run_id)
    p = RUNS_DIR / run_id / "result.json"
    if not p.exists():
        raise HTTPException(404, "run not found")
    res = _read_json(p)
    pb = RUNS_DIR / run_id / "playback.json"
    if pb.exists():
        res["playback"] = _read_json(pb)
    return res


@app.get("/api/runs/{run_id}/layout")
def get_run_layout(run_id: str):
    _safe_id(run_id)
    p = RUNS_DIR / run_id / "layout.json"
    if not p.exists():
        raise HTTPException(404, "layout snapshot not found")
    return _read_json(p)


@app.get("/api/runs/{run_id}/personas")
def get_run_personas(run_id: str):
    _safe_id(run_id)
    p = RUNS_DIR / run_id / "personas.json"
    if not p.exists():
        raise HTTPException(404, "persona snapshot not found")
    return _read_json(p)


@app.delete("/api/runs/{run_id}")
def delete_run(run_id: str):
    _safe_id(run_id)
    d = RUNS_DIR / run_id
    if not d.exists():
        raise HTTPException(404, "run not found")
    shutil.rmtree(d)
    return {"deleted": run_id}


class RunIds(BaseModel):
    run_ids: List[str]


@app.post("/api/runs/delete")
def delete_runs(body: RunIds):
    """Delete several runs at once (selected in the run list). Runs that no longer exist are reported, not an error."""
    deleted, missing = [], []
    for run_id in dict.fromkeys(body.run_ids):
        _safe_id(run_id)
        d = RUNS_DIR / run_id
        if d.exists():
            shutil.rmtree(d)
            deleted.append(run_id)
        else:
            missing.append(run_id)
    return {"deleted": deleted, "missing": missing}


@app.get("/api/runs/{run_id}/telemetry")
def get_telemetry(run_id: str):
    _safe_id(run_id)
    d = RUNS_DIR / run_id
    for name in ("sim_telemetry.parquet", "sim_telemetry.csv.gz"):
        if (d / name).exists():
            return FileResponse(d / name, filename=f"{run_id}_{name}")
    raise HTTPException(404, "no telemetry stored for this run")


DIST = APP_DIR.parent.parent / "frontend" / "dist"
if DIST.exists():
    app.mount("/assets", StaticFiles(directory=DIST / "assets"), name="assets")

    @app.get("/{path:path}", include_in_schema=False)
    def spa(path: str):
        f = (DIST / path).resolve()
        if path and f.is_file() and DIST.resolve() in f.parents:
            return FileResponse(f)
        return FileResponse(DIST / "index.html")

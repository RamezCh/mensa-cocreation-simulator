"""FastAPI application: layouts, personas, validation, simulation runs.

Run:  uvicorn app.main:app --reload --port 8000   (from the backend/ folder)
If frontend/dist exists it is served at / as well, so one process is enough.
"""
from __future__ import annotations

import json
import re
import shutil
from pathlib import Path
from typing import Dict, List

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from .runner import circularity_pct, run_simulation
from .schemas import Layout, Persona, SimulationRequest, StaffProfile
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
for d in (SAVED_DIR, RUNS_DIR, PERSONA_SETS_DIR):
    d.mkdir(parents=True, exist_ok=True)

app = FastAPI(title="TU Berlin Mensa Co-Creation Simulator", version="1.0.0")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])

_SAFE = re.compile(r"^[A-Za-z0-9_\-]{1,80}$")


def _safe_id(s: str) -> str:
    if not _SAFE.match(s):
        raise HTTPException(400, "ids may only contain letters, digits, '_' and '-' (max 80 chars)")
    return s


def _read_json(p: Path):
    return json.loads(p.read_text(encoding="utf-8"))


def _write_json(p: Path, obj):
    p.write_text(json.dumps(obj, indent=2), encoding="utf-8")


# ---------------------------------------------------------------- meta / presets
@app.get("/api/health")
def health():
    return {"ok": True}


@app.get("/api/presets")
def presets():
    return {
        "furniture": _read_json(DATA_DIR / "furniture_presets.json"),
        "room_templates": _read_json(DATA_DIR / "room_templates.json"),
    }


# ---------------------------------------------------------------- layouts
def _layout_summary(lay: dict, source: str) -> dict:
    return {"layout_id": lay["layout_id"], "name": lay.get("name") or lay["layout_id"],
            "description": lay.get("description"), "source": source, "n_items": len(lay.get("items", []))}


@app.get("/api/layouts")
def list_layouts():
    out = {}
    for p in sorted(SAMPLE_DIR.glob("*.json")):
        lay = _read_json(p)
        out[lay["layout_id"]] = _layout_summary(lay, "sample")
    for p in sorted(SAVED_DIR.glob("*.json")):
        lay = _read_json(p)
        out[lay["layout_id"]] = _layout_summary(lay, "saved")  # saved copy overrides sample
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
    """Deletes a user-saved layout (or the saved override of a sample)."""
    _safe_id(layout_id)
    p = SAVED_DIR / f"{layout_id}.json"
    if not p.exists():
        raise HTTPException(404, "only user-saved layouts can be deleted")
    p.unlink()
    return {"deleted": layout_id}


# ---------------------------------------------------------------- personas
def load_personas() -> List[dict]:
    p = PERSONAS_FILE if PERSONAS_FILE.exists() else DEFAULT_PERSONAS
    return _read_json(p)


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


# cashier staff profiles ---------------------------------------------------------------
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


# named persona sets (e.g. "survey_ws2026", "exam_week") ------------------------------
@app.get("/api/persona-sets")
def list_persona_sets():
    out = []
    for p in sorted(PERSONA_SETS_DIR.glob("*.json")):
        try:
            out.append({"name": p.stem, "n_personas": len(_read_json(p))})
        except Exception:  # noqa: BLE001
            continue
    return out


@app.get("/api/persona-sets/{name}")
def get_persona_set(name: str):
    _safe_id(name)
    p = PERSONA_SETS_DIR / f"{name}.json"
    if not p.exists():
        raise HTTPException(404, "persona set not found")
    return _read_json(p)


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


# ---------------------------------------------------------------- validation & simulation
@app.post("/api/validate")
def validate(layout: Layout):
    res = validate_layout(layout)
    res["circularity_pct"] = round(circularity_pct(layout), 1)
    return res


@app.post("/api/simulate")
def simulate(req: SimulationRequest):
    personas = req.personas or [Persona(**p) for p in load_personas()]
    if not req.layout.items:
        raise HTTPException(400, "layout has no furniture")
    staff = [s.model_dump() for s in req.staff] if req.staff else load_staff()
    result = run_simulation(req.layout, personas, req.params, RUNS_DIR if req.save_run else None, staff=staff)
    if req.save_run:
        run_dir = RUNS_DIR / result["run_id"]
        run_dir.mkdir(parents=True, exist_ok=True)
        # the live recording is large: keep it in its own file so listing runs stays fast
        _write_json(run_dir / "result.json", {k: v for k, v in result.items() if k != "playback"})
        if result.get("playback"):
            (run_dir / "playback.json").write_text(json.dumps(result["playback"]), encoding="utf-8")
        _write_json(run_dir / "staff.json", staff)
        _write_json(run_dir / "layout.json", req.layout.model_dump(mode="json"))
        _write_json(run_dir / "personas.json", [p.model_dump(mode="json", exclude_none=True) for p in personas])
    return result


def _run_summary(res: dict) -> dict:
    return {
        "run_id": res["run_id"], "layout_id": res["layout_id"], "layout_name": res["layout_name"],
        "created_at": res["created_at"], "params": res["params"], "n_seeds": res["n_seeds"],
        "kpis": res["kpis"], "persona_kpis": res["persona_kpis"], "telemetry_file": res.get("telemetry_file"),
    }


@app.get("/api/runs")
def list_runs():
    out = []
    for p in sorted(RUNS_DIR.glob("*/result.json"), reverse=True):
        try:
            out.append(_run_summary(_read_json(p)))
        except Exception:  # noqa: BLE001 - skip corrupt files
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


@app.get("/api/runs/{run_id}/telemetry")
def get_telemetry(run_id: str):
    _safe_id(run_id)
    d = RUNS_DIR / run_id
    for name in ("sim_telemetry.parquet", "sim_telemetry.csv.gz"):
        if (d / name).exists():
            return FileResponse(d / name, filename=f"{run_id}_{name}")
    raise HTTPException(404, "no telemetry stored for this run")


# ---------------------------------------------------------------- built frontend (optional)
DIST = APP_DIR.parent.parent / "frontend" / "dist"
if DIST.exists():
    app.mount("/assets", StaticFiles(directory=DIST / "assets"), name="assets")

    @app.get("/{path:path}", include_in_schema=False)
    def spa(path: str):
        f = (DIST / path).resolve()
        if path and f.is_file() and DIST.resolve() in f.parents:
            return FileResponse(f)
        return FileResponse(DIST / "index.html")

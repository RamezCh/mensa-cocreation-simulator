import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, type LayoutSummary, type SimParams } from "./api";
import Floorplan from "./components/Floorplan";
import FoodResults from "./components/FoodResults";
import MenuEditor from "./components/MenuEditor";
import Inspector from "./components/Inspector";
import LiveView from "./components/LiveView";
import SimpleMode from "./components/SimpleMode";
import Palette from "./components/Palette";
import PersonaEditor from "./components/PersonaEditor";
import Scorecard from "./components/Scorecard";
import StaffEditor from "./components/StaffEditor";
import TimeSeriesChart from "./components/TimeSeriesChart";
import type { FurniturePreset, StaffProfile, Layout, Menu, MenuSummary, OverlayMode, Period, Persona, RoomTemplate, RunSummary, Selection, SimResult, Validation } from "./types";
import { clone, download, greens, heat, KPI_DEFS, minToClock, nextId, p95, PERSONA_FALLBACK, rgbCss, round, trafficOverlayRgba, trafficRgb } from "./util";

type Tab = "design" | "live" | "results" | "compare" | "menu" | "personas";
const TAB_LABEL: Record<Tab, string> = { design: "1 · Design layout", live: "2 · Live view", results: "3 · Results", compare: "Compare layouts", menu: "Menu", personas: "Personas" };

function pickMenuFor(layoutId: string, menus: MenuSummary[], preferred?: string): string | null {
  if (preferred && menus.some((m) => m.menu_id === preferred)) return preferred;
  const mensa = layoutId.startsWith("bht") ? "bht" : layoutId.startsWith("tu") ? "tu" : null;
  if (!mensa) return null;
  const mine = menus.filter((m) => m.mensa === mensa);
  const saved = mine.filter((m) => m.source === "saved").sort((a, b) => b.menu_id.localeCompare(a.menu_id));
  return (saved[0] ?? mine[0])?.menu_id ?? null;
}
const CUSTOM_KEY = "mensa.customPresets.v1";

function AdvancedApp({ onSimple, openId }: { onSimple: () => void; openId?: string }) {
  const [tab, setTab] = useState<Tab>("design");
  const [layouts, setLayouts] = useState<LayoutSummary[]>([]);
  const [layout, setLayout] = useState<Layout | null>(null);
  const [savedJson, setSavedJson] = useState("");
  const [history, setHistory] = useState<Layout[]>([]);
  const [selection, setSelection] = useState<Selection>(null);
  const [presets, setPresets] = useState<FurniturePreset[]>([]);
  const [templates, setTemplates] = useState<RoomTemplate[]>([]);
  const [custom, setCustom] = useState<FurniturePreset[]>(() => {
    try { return JSON.parse(localStorage.getItem(CUSTOM_KEY) || "[]"); } catch { return []; }
  });
  const [personas, setPersonas] = useState<Persona[]>([]);
  const [staff, setStaff] = useState<StaffProfile[]>([]);
  const [validation, setValidation] = useState<Validation | null>(null);
  const [designOverlay, setDesignOverlay] = useState<OverlayMode>("none");
  const [wallEdit, setWallEdit] = useState(false);
  const [resultOverlay, setResultOverlay] = useState<OverlayMode>("occupancy");
  const [period, setPeriod] = useState<Period>("lunch");
  const [minute, setMinute] = useState(60);
  const [params, setParams] = useState<SimParams>({ n_seeds: 20, base_seed: 42, absorption_gamma: null, ceiling_baffles: null, end_minute: 390, telemetry: "first_seed", demand_scale: null, playback: true });
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<SimResult | null>(null);
  const [resultLayout, setResultLayout] = useState<Layout | null>(null);
  const [resultSel, setResultSel] = useState<Selection>(null);
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [menus, setMenus] = useState<MenuSummary[]>([]);
  const [menuId, setMenuId] = useState<string | null>(null);
  const [menu, setMenu] = useState<Menu | null>(null);
  const [menuDay, setMenuDay] = useState(0);
  const [toast, setToast] = useState<{ text: string; kind: "ok" | "error" } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const notify = (text: string, kind: "ok" | "error" = "ok") => {
    setToast({ text, kind });
    setTimeout(() => setToast(null), kind === "error" ? 6000 : 2500);
  };

  const refreshLayouts = () => api.layouts().then(setLayouts);
  const refreshRuns = () => api.runs().then(setRuns);
  const refreshMenus = () => api.menus().then((m) => { setMenus(m); return m; });

  useEffect(() => {
    if (!layout) return;
    setMenuId(pickMenuFor(layout.layout_id, menus, layout.default_menu));
  }, [layout?.layout_id, menus.length]);

  useEffect(() => {
    if (!menuId) { setMenu(null); return; }
    api.menu(menuId).then((m) => { setMenu(m); setMenuDay((d) => Math.min(d, Math.max(0, m.days.length - 1))); }).catch(() => setMenu(null));
  }, [menuId]);

  const openLayout = async (id: string) => {
    const l = await api.layout(id);
    setLayout(l);
    setSavedJson(JSON.stringify(l));
    setHistory([]);
    setSelection(null);
  };

  useEffect(() => {
    (async () => {
      try {
        const [pr, ls, ps] = await Promise.all([api.presets(), api.layouts(), api.personas()]);
        setPresets(pr.furniture);
        setTemplates(pr.room_templates);
        setLayouts(ls);
        setPersonas(ps);
        api.staff().then(setStaff).catch(() => setStaff([]));
        refreshMenus().catch(() => setMenus([]));
        refreshRuns();
        if (ls.length) await openLayout((ls.find((l) => l.layout_id === openId) ?? ls.find((l) => l.layout_id === "tu_mensa") ?? ls.find((l) => l.layout_id === "baseline_grid"))?.layout_id ?? ls[0].layout_id);
      } catch (e: any) {
        notify(`Backend not reachable: ${e.message}. Start it with "uvicorn app.main:app --port 8000".`, "error");
      }
    })();

  }, []);

  useEffect(() => localStorage.setItem(CUSTOM_KEY, JSON.stringify(custom)), [custom]);

  useEffect(() => {
    if (!layout) return;
    const h = setTimeout(() => api.validate(layout).then(setValidation).catch(() => setValidation(null)), 350);
    return () => clearTimeout(h);
  }, [layout]);

  const update = useCallback((l: Layout) => {
    setLayout((prev) => {
      if (prev) setHistory((h) => [...h.slice(-49), prev]);
      return l;
    });
  }, []);
  const beginEdit = useCallback(() => {
    setLayout((prev) => {
      if (prev) setHistory((h) => [...h.slice(-49), prev]);
      return prev;
    });
  }, []);
  const undo = useCallback(() => {
    setHistory((h) => {
      if (!h.length) return h;
      setLayout(h[h.length - 1]);
      return h.slice(0, -1);
    });
  }, []);

  const place = (p: FurniturePreset) => {
    if (!layout) return;
    const xs = layout.room.vertices_m.map((v) => v[0]);
    const ys = layout.room.vertices_m.map((v) => v[1]);
    const id = nextId(layout);
    const item = {
      id,
      label: p.label,
      x_m: Math.round((Math.min(...xs) + Math.max(...xs)) / 2 * 2) / 2,
      y_m: Math.round((Math.min(...ys) + Math.max(...ys)) / 2 * 2) / 2,
      rotation_deg: 0,
      ...(p.shape ? { shape: p.shape } : {}),
      dimensions_m: { ...p.dimensions_m },
      properties: { ...p.properties },
      modes: clone(p.modes),
    };
    update({ ...layout, items: [...layout.items, item] });
    setSelection({ kind: "item", id });
    setTab("design");
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (tab !== "design" || !layout) return;
      const tag = (e.target as HTMLElement).tagName;
      if (["INPUT", "TEXTAREA", "SELECT"].includes(tag)) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { e.preventDefault(); undo(); return; }
      if (e.key === "Escape") { setSelection(null); if (wallEdit) setWallEdit(false); return; }
      const del = e.key === "Delete" || e.key === "Backspace";
      const arrow = e.key.startsWith("Arrow") ? ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, number[]>)[e.key] : null;
      if (selection?.kind === "vertex") {
        const k = +selection.id;
        const v = layout.room.vertices_m;
        if (!v[k]) return;
        if (del && v.length > 3) {
          update({ ...layout, room: { ...layout.room, shape: "custom_polygon", vertices_m: v.filter((_, i) => i !== k) } });
          setSelection(null);
        } else if (arrow) {
          e.preventDefault();
          const st = e.altKey ? 0.01 : 0.1;
          update({ ...layout, room: { ...layout.room, shape: "custom_polygon",
            vertices_m: v.map((q, i) => (i === k ? [round(q[0] + arrow[0] * st, 2), round(q[1] + arrow[1] * st, 2)] : q)) } });
        }
        return;
      }
      if (selection?.kind === "feature") {
        const f = layout.room.features.find((x) => x.id === selection.id);
        if (!f) return;
        if (del) {
          update({ ...layout, room: { ...layout.room, features: layout.room.features.filter((x) => x.id !== f.id) } });
          setSelection(null);
        } else if (arrow && f.x != null && f.y != null) {
          e.preventDefault();
          const st = e.altKey ? 0.1 : 0.5;
          const dx = arrow[0] * st, dy = arrow[1] * st;
          const nf = { ...f, x: round(f.x + dx), y: round(f.y + dy),
            ...(f.landing_x != null ? { landing_x: round(f.landing_x + dx) } : {}), ...(f.landing_y != null ? { landing_y: round(f.landing_y + dy) } : {}) };
          update({ ...layout, room: { ...layout.room, features: layout.room.features.map((x) => (x.id === f.id ? nf : x)) } });
        } else if (e.key.toLowerCase() === "r" && f.rotation_deg != null) {
          update({ ...layout, room: { ...layout.room, features: layout.room.features.map((x) => (x.id === f.id ? { ...f, rotation_deg: ((f.rotation_deg ?? 0) + (e.shiftKey ? 15 : 90)) % 360 } : x)) } });
        }
        return;
      }
      if (selection?.kind !== "item") return;
      const it = layout.items.find((i) => i.id === selection.id);
      if (!it) return;
      const patch = (p: Partial<typeof it>) => update({ ...layout, items: layout.items.map((i) => (i.id === it.id ? { ...i, ...p } : i)) });
      if (e.key === "Delete" || e.key === "Backspace") {
        update({ ...layout, items: layout.items.filter((i) => i.id !== it.id) });
        setSelection(null);
      } else if (e.key.toLowerCase() === "r") {
        patch({ rotation_deg: (it.rotation_deg + (e.shiftKey ? 15 : 90)) % 360 });
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "d") {
        e.preventDefault();
        const id = nextId(layout);
        update({ ...layout, items: [...layout.items, { ...clone(it), id, x_m: it.x_m + 0.5, y_m: it.y_m + 0.5 }] });
        setSelection({ kind: "item", id });
      } else if (e.key.startsWith("Arrow")) {
        e.preventDefault();
        const s = e.altKey ? 0.1 : 0.5;
        const d = { ArrowLeft: [-s, 0], ArrowRight: [s, 0], ArrowUp: [0, -s], ArrowDown: [0, s] }[e.key]!;
        patch({ x_m: round(it.x_m + d[0]), y_m: round(it.y_m + d[1]) });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [tab, layout, selection, update, undo, wallEdit]);

  const save = async (asNew = false) => {
    if (!layout) return;
    let l = layout;
    if (asNew) {
      const name = prompt("Name for the new layout:", `${layout.name ?? layout.layout_id} (copy)`);
      if (!name) return;
      l = { ...layout, name, layout_id: name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 60) || "layout" };
    }
    try {
      await api.saveLayout(l);
      setLayout(l);
      setSavedJson(JSON.stringify(l));
      await refreshLayouts();
      notify(`Saved "${l.name ?? l.layout_id}"`);
    } catch (e: any) {
      notify(e.message, "error");
    }
  };

  const runSim = async () => {
    if (!layout) return;
    if (validation && validation.n_errors > 0 && !confirm(`${validation.n_errors} validation error(s) (collisions / egress). Simulate anyway?`)) return;
    setRunning(true);
    try {
      const r = await api.simulate(layout, { ...params, menu_day: menuDay }, menu);
      setResult(r);
      setResultLayout(clone(layout));
      setResultSel(null);
      setTab(r.playback ? "live" : "results");
      refreshRuns();
      notify(`Simulated ${r.n_seeds} seeds in ${r.runtime_s}s`);
    } catch (e: any) {
      notify(`Simulation failed: ${e.message}`, "error");
    } finally {
      setRunning(false);
    }
  };

  const openRun = async (id: string) => {
    try {
      const r = await api.run(id);
      let l: Layout | null = null;
      try { l = await fetch(`/api/runs/${id}/layout`).then((x) => (x.ok ? x.json() : null)); } catch {}
      setResult(r);
      setResultLayout(l ?? (layout && layout.layout_id === r.layout_id ? layout : null));
      setResultSel(null);
      setTab("results");
    } catch (e: any) {
      notify(e.message, "error");
    }
  };

  const importJson = async (file: File) => {
    try {
      const l = JSON.parse(await file.text());
      if (!l.room || !Array.isArray(l.items)) throw new Error("not a layout_config.json (needs room + items)");
      l.layout_id = l.layout_id || file.name.replace(/\.json$/, "");
      update(l);
      setSelection(null);
      notify(`Imported ${l.items.length} items`);
    } catch (e: any) {
      notify(`Import failed: ${e.message}`, "error");
    }
  };

  const dirty = layout ? JSON.stringify(layout) !== savedJson : false;
  const periods: Period[] = result && result.params.end_minute > 390 ? ["morning", "lunch", "extended"] : ["morning", "lunch"];
  const PERIOD_LABEL: Record<Period, string> = { morning: "Morning 08:00–11:00", lunch: "Lunch 11:00–14:30", extended: "Extended 14:30–18:00" };
  const selectedItemMetrics = result && resultSel?.kind === "item" ? result.items[resultSel.id] : undefined;

  const legend = useMemo(() => {
    if (tab === "design" && designOverlay === "egress")
      return (
        <div className="map-legend">
          <span><i style={{ background: "rgba(34,160,90,.6)" }} />≥ 1.2 m egress aisle (centre zone) connected to a door</span>
          <span><i style={{ background: "rgba(245,166,35,.45)" }} />walkable but narrower than 1.2 m / not connected</span>
          <span><i className="outline-err" />item flagged</span>
        </div>
      );
    if (tab !== "results" || !result) return null;
    if (resultOverlay === "occupancy")
      return (
        <div className="map-legend">
          <span className="ramp">0% {[0, 0.25, 0.5, 0.75, 1].map((t) => <i key={t} style={{ background: greens(t) }} />)} 100% seat utilisation ({PERIOD_LABEL[period]})</span>
        </div>
      );
    if (resultOverlay === "acoustic")
      return (
        <div className="map-legend">
          <span className="ramp">45 dB {[0, 0.2, 0.4, 0.6, 0.8, 1].map((t) => <i key={t} style={{ background: heat(t) }} />)} 75 dB Leq ({PERIOD_LABEL[period]}); numbers = mean dB at item</span>
          <span><i className="exit-swatch" />early noise exits (size ∝ people/day)</span>
        </div>
      );
    if (resultOverlay === "traffic") {
      const vals = result.grid.traffic?.[period];
      const top = vals ? p95(vals) : 1;
      return (
        <div className="map-legend">
          <span className="ramp">few {[0, 0.25, 0.5, 0.75, 1].map((t) => <i key={t} style={{ background: rgbCss(trafficRgb(t)) }} />)} ≥ {Math.round(top)} people passing per m² per hour ({PERIOD_LABEL[period]}, mean over days)</span>
          <span>Includes walking between entrance, counters, cashier, seat, dish return and exit, and shuffling forward in queues.</span>
        </div>
      );
    }
    if (resultOverlay === "both")
      return (
        <div className="map-legend">
          <span className="ramp">noise 45 dB {[0, 0.2, 0.4, 0.6, 0.8, 1].map((t) => <i key={t} style={{ background: heat(t), opacity: 0.6 }} />)} 75 dB</span>
          <span className="ramp">traffic: few {[0.1, 0.4, 0.7, 1].map((t) => { const c = trafficOverlayRgba(t); return <i key={t} style={{ background: `rgba(${c[0]},${c[1]},${c[2]},${c[3]})` }} />; })} many people passing</span>
          <span>({PERIOD_LABEL[period]}, mean over days) — purple shading on top of the noise colours shows the busy walkways.</span>
        </div>
      );
    if (resultOverlay === "queues")
      return (
        <div className="map-legend">
          <span className="ramp">utilisation 0% {[0, 0.25, 0.5, 0.75, 1].map((t) => <i key={t} style={{ background: heat(t) }} />)} 100% (lunch)</span>
          <span>circle size and label = peak queue / people the marked queue area holds; red ring = queue spills into the walkway</span>
        </div>
      );
    if (resultOverlay === "balking")
      return (
        <div className="map-legend">
          <span><i className="balk-swatch" />unserved visitors per day, located at the seat they wanted but found full / too loud (mean over seeds)</span>
        </div>
      );
    return null;
  }, [tab, designOverlay, resultOverlay, result, period]);

  if (!layout)
    return (
      <div className="loading">
        {toast ? <div className={`toast ${toast.kind}`}>{toast.text}</div> : "Loading…"}
      </div>
    );

  const kpiCards = result && (
    <div className="kpis">
      {KPI_DEFS.filter((k) => ["balking_rate_pct", "noise_exit_rate_pct", "study_cocreation_hours", "peak_lunch_throughput_per_h", "circularity_pct",
        ...(result.flow_enabled ? ["mean_food_wait_min", "peak_queue_overflow_people"] : ["call_hours"])].includes(k.key)).map((k) => {
        const s = result.kpis[k.key];
        return (
          <div key={k.key} className="kpi">
            <div className="kpi-label">{k.label}</div>
            <div className="kpi-val">{s?.mean == null ? "–" : s.mean.toFixed(k.digits)}<span>{k.unit}</span></div>
            {s?.ci95 ? <div className="muted small">± {s.ci95.toFixed(k.digits)} (95% CI)</div> : <div className="muted small">&nbsp;</div>}
          </div>
        );
      })}
    </div>
  );

  return (
    <div className="app">
      <header>
        <button onClick={onSimple} title="Go back to the simple view">← Simple view</button>
        <div className="brand">
          <b>Mensa Co-Creation Simulator</b>
          <span className="muted small">Try a Mensa layout · watch people use it · compare noise, queues & seats</span>
        </div>
        <div className="layout-bar">
          <select value={layouts.some((l) => l.layout_id === layout.layout_id) ? layout.layout_id : ""} aria-label="Open layout"
            onChange={(e) => {
              if (dirty && !confirm("Discard unsaved changes?")) return;
              openLayout(e.target.value);
            }}>
            {!layouts.some((l) => l.layout_id === layout.layout_id) && <option value="">(unsaved) {layout.name ?? layout.layout_id}</option>}
            {layouts.map((l) => <option key={l.layout_id} value={l.layout_id}>{l.name} {l.source === "sample" ? "· sample" : ""}</option>)}
          </select>
          <button onClick={() => save(false)} className={dirty ? "primary" : ""}>{dirty ? "Save •" : "Save"}</button>
          <button onClick={() => save(true)}>Save as…</button>
          <button onClick={() => {
            if (dirty && !confirm("Discard unsaved changes?")) return;
            const t = templates[0];
            const l: Layout = { layout_id: `layout_${Date.now().toString(36)}`, name: "New layout", room: clone(t.room), items: [] };
            setLayout(l); setSavedJson(""); setHistory([]); setSelection(null); setTab("design");
          }}>New</button>
          <button onClick={() => download(`${layout.layout_id}.json`, JSON.stringify(layout, null, 2))}>Export JSON</button>
          <button onClick={() => fileRef.current?.click()}>Import JSON</button>
          <input ref={fileRef} type="file" accept=".json,application/json" hidden
            onChange={(e) => { const f = e.target.files?.[0]; if (f) importJson(f); e.target.value = ""; }} />
          {layouts.find((l) => l.layout_id === layout.layout_id)?.source === "saved" && (
            <button className="danger" onClick={async () => {
              const isSample = ["tu_mensa", "tu_hackathon", "tu_empty"].includes(layout.layout_id) || layout.layout_id.startsWith("bht");
              if (!confirm(isSample ? `Throw away your changes to "${layout.name ?? layout.layout_id}" and go back to the original plan?`
                : `Delete saved layout "${layout.layout_id}"? This cannot be undone.`)) return;
              await api.deleteLayout(layout.layout_id);
              await refreshLayouts();
              if (isSample) await openLayout(layout.layout_id);
              notify(isSample ? "Back to the original plan" : "Deleted");
            }}>{["tu_mensa", "tu_hackathon", "tu_empty"].includes(layout.layout_id) ? "Reset to original" : "Delete"}</button>
          )}
        </div>
        <nav>
          {(["design", "live", "results", "compare", "menu", "personas"] as Tab[]).map((t) => (
            <button key={t} className={tab === t ? "on" : ""} onClick={() => { setTab(t); if (t === "compare") refreshRuns(); }}>
              {TAB_LABEL[t]}
            </button>
          ))}
        </nav>
      </header>

      {tab === "design" && (
        <main className="three">
          <aside className="left">
            <Palette presets={presets} customPresets={custom} onPlace={place}
              onSaveCustom={(p) => { setCustom([...custom, p]); notify(`Added "${p.label}" to palette`); }}
              onDeleteCustom={(id) => setCustom(custom.filter((c) => c.preset_id !== id))} />
          </aside>
          <section className="center">
            <div className="toolbar">
              <div className="seg">
                <button className={designOverlay === "none" ? "on" : ""} onClick={() => setDesignOverlay("none")}>Plan</button>
                <button className={designOverlay === "egress" ? "on" : ""} onClick={() => setDesignOverlay("egress")}>Egress check</button>
              </div>
              <div className="seg">
                <button className={!wallEdit ? "on" : ""} onClick={() => { setWallEdit(false); if (selection?.kind === "vertex") setSelection(null); }}
                  title="Move, resize and turn furniture, counters, doors and stairs">Furniture &amp; parts</button>
                <button className={wallEdit ? "on" : ""} onClick={() => { setWallEdit(true); setSelection(null); }}
                  title="Drag corners to move walls, drag a small dot on a wall to add a corner, double-click a corner to remove it">Walls</button>
              </div>
              <label className="small time-slider">
                Show modes at <b>{minToClock(minute)}</b>
                <input type="range" min={0} max={599} step={5} value={minute} onChange={(e) => setMinute(parseInt(e.target.value))} />
              </label>
              <button className="small-btn" onClick={undo} disabled={!history.length}>Undo</button>
              <span className={`badge ${validation?.n_errors ? "err" : validation?.n_warnings ? "warn" : "ok"}`}>
                {validation ? (validation.n_errors || validation.n_warnings ? `${validation.n_errors} errors · ${validation.n_warnings} warnings` : "Layout valid") : "validating…"}
              </span>
            </div>
            <div className="plan-wrap">
              <Floorplan layout={layout} selection={selection} onSelect={setSelection} onBeginEdit={beginEdit} onPreview={setLayout}
                editable wallEdit={wallEdit} overlay={designOverlay} period={period} validation={validation} result={null} minute={minute} />
            </div>
            <div className="edit-hint muted small">
              {wallEdit
                ? "Walls: drag an orange corner to move it (snaps to 10 cm and lines up with its neighbours; hold Alt for 1 cm). Drag a small dot on a wall to add a corner. Double-click a corner or press Delete to remove it. Arrow keys nudge the selected corner."
                : "Click anything to select it. Drag to move. Drag the white squares to resize and the blue dot to turn it. Delete removes, R turns by 90°, Ctrl+Z undoes. Add parts from the right panel (click an empty spot first)."}
            </div>
            {legend}
            <div className="validation-list">
              {(validation?.issues ?? []).slice(0, 40).map((is, i) => (
                <button key={i} className={`issue ${is.severity}`} onClick={() => {
                  if (is.item_ids[0]) setSelection({ kind: "item", id: is.item_ids[0] });
                  else if (is.feature_ids[0]) setSelection({ kind: "feature", id: is.feature_ids[0] });
                }}>
                  <b>{is.code}</b> {is.message}
                </button>
              ))}
            </div>
          </section>
          <aside className="right">
            <div className="sim-panel">
              <h3>Simulate a day</h3>
              <p className="muted small">
                Visitors arrive from 08:00 (croissants & coffee), hot food starts at 11:00. Each visitor takes a tray, queues for food,
                pays, picks up cutlery & napkins, finds a seat, eats / studies / talks, returns the tray and leaves.
              </p>
              <label className="num"><span>How busy? (visitor volume × — this layout: {layout.demand_scale ?? 1})</span>
                <input type="number" step={0.25} min={0.1} value={params.demand_scale ?? layout.demand_scale ?? 1}
                  onChange={(e) => setParams({ ...params, demand_scale: parseFloat(e.target.value) || null })} />
              </label>
              <div className="grid2">
                <label className="num"><span>repetitions (days)</span>
                  <input type="number" min={1} max={200} value={params.n_seeds} onChange={(e) => setParams({ ...params, n_seeds: Math.max(1, parseInt(e.target.value || "1")) })} />
                </label>
                <label className="num"><span>closes at</span>
                  <select value={params.end_minute} onChange={(e) => setParams({ ...params, end_minute: parseInt(e.target.value) })}>
                    <option value={390}>14:30</option>
                    <option value={600}>18:00 (open for study)</option>
                  </select>
                </label>
              </div>
              <div className="grid2">
                <label className="num"><span>food served</span>
                  <select value={menuId ?? ""} onChange={(e) => setMenuId(e.target.value || null)}>
                    <option value="">fixed offering per counter</option>
                    {menus.map((m) => <option key={m.menu_id} value={m.menu_id}>{m.name}</option>)}
                  </select>
                </label>
                <label className="num"><span>day</span>
                  <select value={menuDay} disabled={!menu} onChange={(e) => setMenuDay(parseInt(e.target.value))}>
                    {(menu?.days ?? []).map((d, k) => <option key={k} value={k}>{d.weekday} {d.date}</option>)}
                  </select>
                </label>
              </div>
              {menu && <button className="link small" onClick={() => setTab("menu")}>See or edit what each counter serves →</button>}
              <label className="check">
                <input type="checkbox" checked={params.ceiling_baffles ?? layout.room.ceiling_baffles}
                  onChange={(e) => setParams({ ...params, ceiling_baffles: e.target.checked })} /> Sound-absorbing ceiling panels
              </label>
              <details className="advanced">
                <summary>Advanced settings</summary>
                <div className="grid2">
                  <label className="num"><span>base seed</span>
                    <input type="number" value={params.base_seed} onChange={(e) => setParams({ ...params, base_seed: parseInt(e.target.value || "0") })} />
                  </label>
                  <label className="num"><span>sound absorption γ</span>
                    <input type="number" step={0.1} min={0.5} max={4} value={params.absorption_gamma ?? layout.room.absorption_gamma}
                      onChange={(e) => setParams({ ...params, absorption_gamma: parseFloat(e.target.value) })} />
                  </label>
                </div>
                <label className="num"><span>telemetry file</span>
                  <select value={params.telemetry} onChange={(e) => setParams({ ...params, telemetry: e.target.value as SimParams["telemetry"] })}>
                    <option value="first_seed">first day only</option>
                    <option value="all">all days (large)</option>
                    <option value="none">none</option>
                  </select>
                </label>
                <label className="check">
                  <input type="checkbox" checked={params.playback ?? true} onChange={(e) => setParams({ ...params, playback: e.target.checked })} /> Record the first day for the live view
                </label>
              </details>
              <button className="primary wide big" onClick={runSim} disabled={running || !layout.items.length}>
                {running ? "Simulating…" : "▶ Run simulation"}
              </button>
            </div>
            <Inspector layout={layout} selection={selection} validation={validation} templates={templates}
              onChange={update} onSelect={setSelection} />
          </aside>
        </main>
      )}

      {tab === "results" && (
        result ? (
          <main className="results">
            <div className="results-head">
              <div>
                <h2>{result.layout_name}</h2>
                <div className="muted small">
                  {result.food ? <>Menu: {result.food.weekday} {result.food.date} · </> : null}
                  {result.n_seeds} seeds · γ<sub>eff</sub> {result.params.gamma_effective} {result.params.ceiling_baffles ? "(baffles)" : ""} · until {minToClock(result.params.end_minute)} ·
                  {" "}{round(result.kpis.visitors?.mean ?? 0, 0)} visitors/day (demand × {result.params.demand_scale ?? 1}) · computed in {result.runtime_s}s
                  {result.telemetry_file && <> · <a href={api.telemetryUrl(result.run_id)}>download telemetry ({result.telemetry_file.split(".").slice(1).join(".")})</a></>}
                </div>
              </div>
              {kpiCards}
            </div>
            <div className="results-grid">
              <section className="center">
                <div className="toolbar">
                  <div className="seg">
                    {((result.flow_enabled ? ["occupancy", "traffic", "acoustic", "both", "queues", "balking"] : ["occupancy", "traffic", "acoustic", "both", "balking"]) as OverlayMode[]).map((o) => (
                      <button key={o} className={resultOverlay === o ? "on" : ""} onClick={() => setResultOverlay(o)}>
                        {{ occupancy: "How full are the seats?", traffic: "Where do people walk?", acoustic: "How loud is it?", both: "Walking + noise", balking: "Where did people give up?", queues: "How long are the queues?" }[o as string]}
                      </button>
                    ))}
                  </div>
                  {resultOverlay !== "balking" && resultOverlay !== "queues" && (
                    <div className="seg">
                      {periods.map((pp) => (
                        <button key={pp} className={period === pp ? "on" : ""} onClick={() => setPeriod(pp)}>{PERIOD_LABEL[pp]}</button>
                      ))}
                    </div>
                  )}
                </div>
                <div className="plan-wrap">
                  {resultLayout ? (
                    <Floorplan layout={resultLayout} selection={resultSel} onSelect={setResultSel} editable={false}
                      overlay={resultOverlay} period={period} validation={null} result={result} minute={period === "morning" ? 60 : period === "lunch" ? 240 : 450} />
                  ) : <div className="empty">Layout snapshot for this run is not available.</div>}
                </div>
                {legend}
                <TimeSeriesChart result={result} personas={personas} />
                {result.food && <FoodResults food={result.food} personas={personas} personaKpis={result.persona_kpis} />}
              </section>
              <aside className="right">
                {selectedItemMetrics && resultLayout ? (
                  <div className="inspector">
                    <h3>{resultLayout.items.find((i) => i.id === resultSel!.id)?.label} ({resultSel!.id})</h3>
                    <table className="kv"><tbody>
                      {Object.entries(selectedItemMetrics).map(([k, v]) => <tr key={k}><td>{k.replace(/_/g, " ")}</td><td>{v ?? "–"}</td></tr>)}
                    </tbody></table>
                  </div>
                ) : <div className="muted small pad">Click a furniture item for its metrics.</div>}
                {result.servers && Object.keys(result.servers).length > 0 && (
                  <>
                    <h3>Service points (lunch 11:00–14:30)</h3>
                    <table className="score compact">
                      <thead><tr><th>Point</th><th>peak / area</th><th>mean queue</th><th>util %</th><th>served</th></tr></thead>
                      <tbody>
                        {Object.entries(result.servers).map(([fid, sv]) => (
                          <tr key={fid}>
                            <td>{sv.label}{sv.slot && result.food ? <span className="muted small"> · counter {sv.slot}</span> : sv.offering ? <span className="muted small"> · {sv.offering}</span> : null}</td>
                            <td className={sv.peak_queue > sv.queue_capacity ? "bad" : ""}>{sv.peak_queue} / {sv.queue_capacity}</td>
                            <td>{sv.mean_queue_lunch}</td>
                            <td>{sv.utilization_lunch_pct}</td>
                            <td>{Math.round(sv.served_people)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </>
                )}
                <h3>Persona outcomes</h3>
                <table className="score compact">
                  <thead><tr><th>Persona</th><th>visitors</th><th>balk %</th><th>noise exit %</th><th>mean dB / limit</th>{result.flow_enabled && <th>wait min</th>}</tr></thead>
                  <tbody>
                    {result.persona_kpis.map((pk, i) => (
                      <tr key={pk.persona_id}>
                        <td><i className="dot" style={{ background: personas.find((p) => p.persona_id === pk.persona_id)?.color ?? PERSONA_FALLBACK[i % 8] }} /> {pk.name}</td>
                        <td>{pk.visitors.toFixed(0)}</td>
                        <td className={pk.balk_pct > 10 ? "bad" : ""}>{pk.balk_pct.toFixed(1)}</td>
                        <td className={pk.noise_exit_pct > 25 ? "bad" : ""}>{pk.noise_exit_pct.toFixed(1)}</td>
                        <td>{pk.mean_experienced_db ?? "–"} / {pk.noise_limit_db}</td>
                        {result.flow_enabled && <td>{pk.mean_purchase_wait_min ?? "–"}</td>}
                      </tr>
                    ))}
                  </tbody>
                </table>
                <h3>More KPIs</h3>
                <table className="kv"><tbody>
                  {Object.entries(result.kpis).map(([k, s]) => (
                    <tr key={k}><td>{k.replace(/_/g, " ")}</td><td>{s.mean == null ? "–" : round(s.mean, 2)}{s.std ? <span className="muted"> (sd {round(s.std, 2)})</span> : null}</td></tr>
                  ))}
                </tbody></table>
                {result.validation.n_errors > 0 && (
                  <div className="issue error small">This layout had {result.validation.n_errors} validation error(s) when simulated.</div>
                )}
              </aside>
            </div>
          </main>
        ) : (
          <div className="empty">No results yet. Go to <b>1 · Design layout</b> and press <b>▶ Run simulation</b>.</div>
        )
      )}

      {tab === "live" && (
        result && resultLayout ? (
          <main className="padded live-wrap">
            <div className="results-head">
              <div>
                <h2>{result.layout_name} — live</h2>
                <div className="muted small">Press play to watch one simulated day. Tables turn red where it gets loud.</div>
              </div>
            </div>
            <LiveView result={result} layout={resultLayout} personas={personas} />
          </main>
        ) : (
          <div className="empty">Nothing to show yet. Go to <b>1 · Design layout</b> and press <b>▶ Run simulation</b>.</div>
        )
      )}

      {tab === "compare" && <main className="padded"><Scorecard runs={runs} refresh={refreshRuns} onOpen={openRun} /></main>}

      {tab === "menu" && (
        <main className="padded">
          <MenuEditor menus={menus} menu={menu} day={menuDay} layout={layout} notify={notify}
            onSelect={setMenuId} onDay={setMenuDay}
            onSaved={async (m) => { await refreshMenus(); setMenuId(m.menu_id); setMenu(m); }}
            onDeleted={async () => { const ms = await refreshMenus(); setMenuId(pickMenuFor(layout.layout_id, ms, layout.default_menu)); }} />
        </main>
      )}

      {tab === "personas" && (
        <main className="padded">
          <PersonaEditor personas={personas}
            onSave={async (p) => { await api.savePersonas(p); setPersonas(await api.personas()); }}
            onReset={async () => setPersonas(await api.resetPersonas())} />
          <StaffEditor staff={staff}
            onSave={async (s) => { await api.saveStaff(s); setStaff(await api.staff()); }}
            onReset={async () => setStaff(await api.resetStaff())} />
        </main>
      )}

      {toast && <div className={`toast ${toast.kind}`}>{toast.text}</div>}
    </div>
  );
}

const VIEW_KEY = "mensa.view.v1";

export default function App() {
  const [advanced, setAdvanced] = useState(() => {
    try { return localStorage.getItem(VIEW_KEY) === "advanced"; } catch { return false; }
  });
  const [openId, setOpenId] = useState<string | undefined>(undefined);
  const choose = (adv: boolean, id?: string) => {
    try { localStorage.setItem(VIEW_KEY, adv ? "advanced" : "simple"); } catch {}
    setOpenId(id);
    setAdvanced(adv);
  };
  return advanced ? <AdvancedApp onSimple={() => choose(false)} openId={openId} /> : <SimpleMode onAdvanced={(id) => choose(true, id)} />;
}

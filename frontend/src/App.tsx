import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, type LayoutSummary, type SimParams } from "./api";
import Floorplan, { type Tool } from "./components/Floorplan";
import Library from "./components/Library";
import { buildLibrary, FINISHES, type LibEntry } from "./library";
import { smoothPoints, getOutline, moveFeature, rotateOutline, setOutline, withFeatureOutline, withRoomOutline, type Outline } from "./shapes";
import { Icon, type IconName } from "./icons";
import FoodResults from "./components/FoodResults";
import MenuEditor from "./components/MenuEditor";
import Inspector from "./components/Inspector";
import LiveView from "./components/LiveView";
import DaySummary from "./components/DaySummary";
import { NoiseLegend, RampLegend, SymbolLegend } from "./components/Legends";
import PersonaEditor from "./components/PersonaEditor";
import Scorecard from "./components/Scorecard";
import StaffEditor from "./components/StaffEditor";
import TimeSeriesChart from "./components/TimeSeriesChart";
import { useUnsavedWarning } from "./hooks";
import type { FurniturePreset, Item, StaffProfile, Layout, Menu, MenuSummary, OverlayMode, Period, Persona, RoomTemplate, RunSummary, Selection, SimResult, Validation } from "./types";
import { clone, download, greens, purples, KPI_DEFS, noiseCss, minToClock, nextFeatureId, nextId, p95, PERSONA_FALLBACK, rgbCss, round, trafficOverlayRgba, trafficRgb } from "./util";
import { servesFood as foodCounters } from "./util";
import { DialogProvider, useDialog } from "./components/Dialog";
import { PlanBar, PlanPanel } from "./components/PlanEditor";
import { StageBar } from "./components/StageEditor";
import RunNotes from "./components/RunNotes";
import { slotView, viewEditToPlan } from "./furniturePlan";

type Tab = "design" | "live" | "results" | "compare" | "menu" | "personas";
const TAB_LABEL: Record<Tab, string> = { design: "Architect", live: "Live", results: "Results", compare: "Compare", menu: "Menu", personas: "Personas" };

type DrawAs = "calm" | "loud" | "floor" | "solid" | "curtain" | "wall" | "room";
const DRAW_AS: { k: DrawAs; label: string; title: string }[] = [
  { k: "floor", label: "Floor area", title: "A finish on the floor; people walk over it" },
  { k: "calm", label: "Calm area", title: "Quiet study, no calls" },
  { k: "loud", label: "Loud area", title: "Group work, calls and talking" },
  { k: "solid", label: "Solid", title: "Planter or built-in: people walk around it" },
  { k: "wall", label: "Wall", title: "Interior walls: with the polygon tool press Enter to leave the line open (gaps make doors)" },
  { k: "curtain", label: "Curtain", title: "A curtain line: softens sound, people can push through it. With the polygon tool press Enter to leave it open" },
  { k: "room", label: "Room outline", title: "Replaces the walls of the room" },
];
const TOOLS: { t: Tool; icon: IconName; label: string; key: string }[] = [
  { t: "select", icon: "select", label: "Select and move", key: "V" },
  { t: "pan", icon: "hand", label: "Move the view", key: "H" },
  { t: "rect", icon: "rect", label: "Rectangle", key: "M" },
  { t: "ellipse", icon: "ellipse", label: "Ellipse", key: "O" },
  { t: "polygon", icon: "polygon", label: "Polygon: click points", key: "P" },
  { t: "wall", icon: "wallline", label: "Draw a wall: click corners", key: "L" },
  { t: "walls", icon: "walls", label: "Edit room walls", key: "W" },
];
const TOOL_HINT: Record<Tool, string> = {
  select: "Drag to move · handles resize and turn · R rotates · Ctrl+D duplicates · Delete removes · drag elements in from the library",
  pan: "Drag to move around the plan · scroll or pinch to zoom",
  rect: "Drag to draw · Shift for a square · Alt turns off snapping",
  ellipse: "Drag to draw · Shift for a circle · Alt turns off snapping",
  polygon: "Click to add points · click the first point to close, double-click or press Enter to finish (curtains stay open) · Backspace removes the last point · Shift keeps 45° angles",
  wall: "Click corners to draw a wall · points snap onto other walls and the room edge (a ring shows the snap) · lines snap straight · double-click or Enter to finish · click the first point for a closed room · Backspace undoes a point · Alt turns off snapping",
  walls: "Drag a corner to move a wall · drag a small dot to add a corner · double-click a corner to remove it · select a corner to round it",
};

/** A menu only matters where food is served at counters (the TU co-working hub has machines only). */
const servesFood = (l: Layout | null | undefined) => !!l && foodCounters(l.room.features);

function pickMenuFor(layoutId: string, menus: MenuSummary[], preferred?: string, food = true): string | null {
  if (!food) return null;
  if (preferred && menus.some((m) => m.menu_id === preferred)) return preferred;
  const mensa = layoutId.startsWith("bht") ? "bht" : layoutId.startsWith("tu") ? "tu" : null;
  if (!mensa) return null;
  const mine = menus.filter((m) => m.mensa === mensa);
  const saved = mine.filter((m) => m.source === "saved").sort((a, b) => b.menu_id.localeCompare(a.menu_id));
  return (saved[0] ?? mine[0])?.menu_id ?? null;
}
const CUSTOM_KEY = "mensa.customPresets.v1";

/** Readable names for the per-furniture results. */
const ITEM_METRIC: Record<string, { label: string; unit: string }> = {
  seated_groups: { label: "Groups that sat here", unit: "per day" },
  noise_exits: { label: "Left because it was too loud", unit: "people/day" },
  chairs_pulled_up: { label: "Extra chairs pulled up", unit: "per day" },
  balk_desired: { label: "Wanted this seat, gave up", unit: "people/day" },
  pct_minutes_over_60db: { label: "Time louder than 60 dB", unit: "%" },
  mean_db_occupied: { label: "Noise while people sat here", unit: "dB" },
  heard_most: { label: "Noise comes mostly from", unit: "" },
};

function AdvancedApp() {
  const dialog = useDialog();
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
  const [tool, setTool] = useState<Tool>("select");
  const [drawAs, setDrawAs] = useState<DrawAs>("floor");
  const [future, setFuture] = useState<Layout[]>([]);
  const [rightTab, setRightTab] = useState<"props" | "sim">("props");
  const [showIssues, setShowIssues] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const centerRef = useRef<{ x: number; y: number } | null>(null);
  const [resultOverlay, setResultOverlay] = useState<OverlayMode>("occupancy");
  const [period, setPeriod] = useState<Period>("lunch");
  const [minute, setMinute] = useState(60);
  const [liveMinute, setLiveMinute] = useState(0);
  const [params, setParams] = useState<SimParams>({ n_seeds: 20, base_seed: 42, absorption_gamma: null, ceiling_baffles: null, end_minute: 390, telemetry: "first_seed", demand_scale: null, playback: true });
  const [running, setRunning] = useState(false);
  // seconds since Simulate was pressed, shown on the button while the run is going
  const [runSecs, setRunSecs] = useState(0);
  useEffect(() => {
    if (!running) return;
    const t0 = performance.now();
    setRunSecs(0);
    const id = window.setInterval(() => setRunSecs(Math.floor((performance.now() - t0) / 1000)), 500);
    return () => window.clearInterval(id);
  }, [running]);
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

  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const notify = (text: string, kind: "ok" | "error" = "ok") => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast({ text, kind });
    toastTimer.current = setTimeout(() => setToast(null), kind === "error" ? 6000 : 2500);
  };

  const refreshLayouts = () => api.layouts().then(setLayouts);
  const refreshRuns = () => api.runs().then(setRuns);
  const refreshMenus = () => api.menus().then((m) => { setMenus(m); return m; });

  // A layout can bring its own visitors (TU hub: survey-based set) and opening hours (TU: until 20:00).
  const [setPersonasExtra, setSetPersonasExtra] = useState<Persona[]>([]);
  useEffect(() => { api.personaSet("tu_hub").then(setSetPersonasExtra).catch(() => setSetPersonasExtra([])); }, []);
  const colourPersonas = useMemo(() => [...personas, ...setPersonasExtra], [personas, setPersonasExtra]);
  useEffect(() => {
    if (!layout) return;
    const close = (layout as Layout & { close_minute?: number }).close_minute;
    setParams((p) => ({ ...p, end_minute: close ?? (p.end_minute > 600 ? 600 : p.end_minute) }));
  }, [layout?.layout_id]);

  useEffect(() => {
    if (!layout) return;
    setMenuId(pickMenuFor(layout.layout_id, menus, layout.default_menu, servesFood(layout)));
  }, [layout?.layout_id, menus.length, servesFood(layout)]);

  useEffect(() => {
    if (!menuId) { setMenu(null); return; }
    api.menu(menuId).then((m) => { setMenu(m); setMenuDay((d) => Math.min(d, Math.max(0, m.days.length - 1))); }).catch(() => setMenu(null));
  }, [menuId]);

  const openLayout = async (id: string) => {
    const raw = await api.layout(id);
    // An older version overwrote a wall's thickness with its length when it was moved or reshaped: walls
    // thicker than 1 m can only come from that, so they go back to 15 cm (saved again with the next Save).
    const fixed = raw.room.features.some((f) => f.type === "wall" && (f.width_m ?? 0) > 1);
    const l = fixed ? { ...raw, room: { ...raw.room, features: raw.room.features.map((f) => (f.type === "wall" && (f.width_m ?? 0) > 1 ? { ...f, width_m: 0.15 } : f)) } } : raw;
    setLayout(l);
    setSavedJson(JSON.stringify(raw));
    if (fixed) notify("Some walls were several metres thick (an old editing bug); they are back to 15 cm. Save to keep it.");
    setHistory([]);
    setFuture([]);
    setSelection(null);
    // Run settings that override a layout (how busy, ceiling panels, absorption) belong to that layout.
    setParams((p) => ({ ...p, demand_scale: null, ceiling_baffles: null, absorption_gamma: null }));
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
        if (ls.length) await openLayout((ls.find((l) => l.layout_id === "tu_mensa") ?? ls.find((l) => l.layout_id === "bht_mensa"))?.layout_id ?? ls[0].layout_id);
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

  // The latest layout, read by update/beginEdit so the state updaters stay pure
  // (React StrictMode runs updaters twice in development).
  const layoutRef = useRef<Layout | null>(null);
  layoutRef.current = layout;
  const pushHistory = () => {
    const prev = layoutRef.current;
    if (prev) setHistory((h) => (h[h.length - 1] === prev ? h : [...h.slice(-79), prev]));
    setFuture([]);
  };
  const update = useCallback((l0: Layout) => {
    pushHistory();
    const l = layoutRef.current ? moveGroups(layoutRef.current, l0) : l0;
    layoutRef.current = l;
    setLayout(l);
  }, []);
  const beginEdit = useCallback(() => pushHistory(), []);

  // Furniture plan by time of day: with a time slot picked, the Architect view shows the furniture as it stands then,
  // and moving or turning a piece changes only that slot (furniturePlan.viewEditToPlan).
  const [planSlot, setPlanSlot] = useState<number | null>(null);
  useEffect(() => setPlanSlot(null), [layout?.layout_id]);
  const planOn = planSlot != null && !!layout?.schedule?.[planSlot];
  const view = useMemo(() => (layout && planOn ? slotView(layout, planSlot!) : layout), [layout, planOn, planSlot]);
  const viewRef = useRef<Layout | null>(null);
  viewRef.current = view;
  const planRef = useRef<number | null>(null);
  planRef.current = planOn ? planSlot : null;
  /** An edit made on what the canvas shows: in a time slot it becomes that slot's placements, else the layout. */
  const toBase = useCallback((l: Layout): Layout | null => {
    const k = planRef.current, base = layoutRef.current;
    if (k == null || !base) return l;
    const out = viewEditToPlan(base, k, l);
    if (!out) notify("In a time slot you can move, turn, store, lay down or stand up furniture. To add or delete it, or change the room, pick Layout.", "error");
    return out;
  }, []);
  const commit = useCallback((l: Layout) => { const b = toBase(l); if (b) update(b); }, [toBase, update]);
  const preview = useCallback((l: Layout) => {
    const b = toBase(l);
    if (b) { layoutRef.current = b; setLayout(b); }
  }, [toBase]);
  const undo = useCallback(() => {
    if (!history.length || !layout) return;
    setFuture((f) => [layout, ...f].slice(0, 80));
    setLayout(history[history.length - 1]);
    setHistory(history.slice(0, -1));
  }, [history, layout]);
  const redo = useCallback(() => {
    if (!future.length || !layout) return;
    setHistory((h) => [...h, layout]);
    setLayout(future[0]);
    setFuture(future.slice(1));
  }, [future, layout]);

  const library = useMemo(() => buildLibrary(presets, custom), [presets, custom]);

  const placeEntry = (entry: LibEntry, x?: number, y?: number) => {
    if (!layout) return;
    let px = x, py = y;
    if (px == null || py == null) {
      const c = centerRef.current;
      const xs = layout.room.vertices_m.map((v) => v[0]), ys = layout.room.vertices_m.map((v) => v[1]);
      px = c?.x ?? (Math.min(...xs) + Math.max(...xs)) / 2;
      py = c?.y ?? (Math.min(...ys) + Math.max(...ys)) / 2;
    }
    const placed = entry.make({ layout, x: px, y: py });
    if ("items" in placed) {           // an arrangement of several pieces (modular sofa or cross)
      update({ ...layout, items: [...layout.items, ...placed.items] });
      setSelection({ kind: "item", id: placed.items[0].id });
    } else if ("item" in placed) {
      update({ ...layout, items: [...layout.items, placed.item] });
      setSelection({ kind: "item", id: placed.item.id });
    } else {
      update({ ...layout, room: { ...layout.room, features: [...layout.room.features, placed.feature] } });
      setSelection({ kind: "feature", id: placed.feature.id });
    }
    setTool("select");
    setRightTab("props");
    setTab("design");
  };

  const drawShape = (o: Outline, closed: boolean) => {
    if (!layout) return;
    if (tool === "wall" || drawAs === "curtain" || drawAs === "wall") {
      const wall = tool === "wall" || drawAs === "wall";
      const id = nextFeatureId(layout, wall ? "WL" : "CT");
      const co: Outline = o.kind === "ellipse" ? smoothPoints(o, 12) : { ...o, open: !closed };
      const f = withFeatureOutline(wall ? { id, type: "wall", label: "Wall", width_m: 0.15 } : { id, type: "curtain", label: "Curtain", acoustic_loss_db: 10 }, co);
      update({ ...layout, room: { ...layout.room, features: [...layout.room.features, f] } });
      setSelection({ kind: "feature", id });
      setRightTab("props");
      setTool("select");
      return;
    }
    if (o.kind === "polygon" && o.points.length < 3) return;
    if (drawAs === "room") {
      const ro: Outline = smoothPoints(o, 12);
      update({ ...layout, room: withRoomOutline(layout.room, ro) });
      setSelection(null);
      setTool("walls");
      notify("Room outline replaced. Ctrl+Z undoes it.");
      return;
    }
    const id = nextFeatureId(layout, "Z");
    const base = {
      calm: { zone_kind: "calm" as const, label: "Calm area" },
      loud: { zone_kind: "loud" as const, label: "Loud area" },
      floor: { label: "Floor area", color: FINISHES[0].color },
      solid: { label: "Solid area", solid: true, color: FINISHES[5].color },
    }[drawAs];
    const f = withFeatureOutline({ id, type: "zone", ...base }, o);
    update({ ...layout, room: { ...layout.room, features: [...layout.room.features, f] } });
    setSelection({ kind: "feature", id });
    setRightTab("props");
    setTool("select");
  };

  const chooseTool = (t: Tool) => {
    setTool(t);
    if (t === "walls") setSelection(null);
    else if (selection?.kind === "vertex" && !selection.owner) setSelection(null);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const layout = viewRef.current;
      if (tab !== "design" || !layout) return;
      const update = commit;
      const tag = (e.target as HTMLElement).tagName;
      if (["INPUT", "TEXTAREA", "SELECT"].includes(tag)) return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "z") { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
      if (mod && e.key.toLowerCase() === "y") { e.preventDefault(); redo(); return; }
      if ((tool === "polygon" || tool === "wall") && ["Escape", "Enter", "Backspace", "Delete"].includes(e.key)) return;
      if (!mod && !e.altKey) {
        const hit = TOOLS.find((x) => x.key.toLowerCase() === e.key.toLowerCase());
        if (hit) { chooseTool(hit.t); return; }
      }
      if (e.key === "Escape") {
        if (selection?.kind === "vertex" && selection.owner) setSelection({ kind: "feature", id: selection.owner });
        else setSelection(null);
        if (tool !== "select") setTool("select");
        return;
      }
      const del = e.key === "Delete" || e.key === "Backspace";
      const arrow = e.key.startsWith("Arrow") ? ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, number[]>)[e.key] : null;
      if (selection?.kind === "vertex") {
        const k = +selection.id;
        const o = getOutline(layout, selection.owner);
        if (!o || o.kind !== "polygon" || !o.points[k]) return;
        const v = o.points;
        if (del && v.length > (o.open ? 2 : 3)) {
          e.preventDefault();
          update(setOutline(layout, selection.owner, { ...o, points: v.filter((_, i) => i !== k), radii: o.radii?.filter((_, i) => i !== k) }));
          setSelection(selection.owner ? { kind: "feature", id: selection.owner } : null);
        } else if (arrow) {
          e.preventDefault();
          const st = e.altKey ? 0.01 : 0.1;
          update(setOutline(layout, selection.owner, { ...o, points: v.map((q, i) => (i === k ? [round(q[0] + arrow[0] * st, 2), round(q[1] + arrow[1] * st, 2)] : q)) as [number, number][] }));
        }
        return;
      }
      if (selection?.kind === "feature") {
        const f = layout.room.features.find((x) => x.id === selection.id);
        if (!f) return;
        const put = (nf: typeof f) => update({ ...layout, room: { ...layout.room, features: layout.room.features.map((x) => (x.id === f.id ? nf : x)) } });
        if (del) {
          e.preventDefault();
          update({ ...layout, room: { ...layout.room, features: layout.room.features.filter((x) => x.id !== f.id) } });
          setSelection(null);
        } else if (arrow && f.x != null && f.y != null) {
          e.preventDefault();
          const st = e.altKey ? 0.1 : 0.5;
          put(moveFeature(f, arrow[0] * st, arrow[1] * st));
        } else if (e.key.toLowerCase() === "r") {
          if (f.type === "zone" && f.outline) put(withFeatureOutline(f, rotateOutline(f.outline, e.shiftKey ? 15 : 90)));
          else if (f.rotation_deg != null) put({ ...f, rotation_deg: ((f.rotation_deg ?? 0) + (e.shiftKey ? 15 : 90)) % 360 });
        } else if (mod && e.key.toLowerCase() === "d") {
          e.preventDefault();
          const id = nextFeatureId(layout, f.id.replace(/\d+$/, "") || "X");
          update({ ...layout, room: { ...layout.room, features: [...layout.room.features, { ...moveFeature(clone(f), 0.5, 0.5), id }] } });
          setSelection({ kind: "feature", id });
        }
        return;
      }
      if (selection?.kind !== "item") return;
      const it = layout.items.find((i) => i.id === selection.id);
      if (!it) return;
      const patch = (p: Partial<typeof it>) => update({ ...layout, items: layout.items.map((i) => (i.id === it.id ? { ...i, ...p } : i)) });
      if (del) {
        e.preventDefault();
        update({ ...layout, items: layout.items.filter((i) => i.id !== it.id) });
        setSelection(null);
      } else if (e.key.toLowerCase() === "r") {
        patch({ rotation_deg: (it.rotation_deg + (e.shiftKey ? 15 : 90)) % 360 });
      } else if (mod && e.key.toLowerCase() === "d") {
        e.preventDefault();
        const id = nextId(layout);
        update({ ...layout, items: [...layout.items, { ...clone(it), id, x_m: it.x_m + 0.5, y_m: it.y_m + 0.5 }] });
        setSelection({ kind: "item", id });
      } else if (arrow) {
        e.preventDefault();
        const st = e.altKey ? 0.1 : 0.5;
        patch({ x_m: round(it.x_m + arrow[0] * st), y_m: round(it.y_m + arrow[1] * st) });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [tab, layout, selection, update, commit, undo, redo, tool]);

  const save = async (asNew = false) => {
    if (!layout) return;
    let l = layout;
    if (asNew) {
      const name = await dialog.prompt({ title: "Save as a new layout", label: "Name", value: `${layout.name ?? layout.layout_id} (copy)`, ok: "Save" });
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
    if (validation && validation.n_errors > 0 && !(await dialog.confirm({
      title: "Simulate with layout problems?",
      body: `${validation.n_errors} problem${validation.n_errors === 1 ? "" : "s"}, such as overlapping furniture, may make the results less realistic.`,
      ok: "Simulate anyway",
    }))) return;
    setRunning(true);
    const simulated = clone(layout);
    const t0 = performance.now();
    try {
      const r = await api.simulate(simulated, { ...params, menu_day: menuDay }, menu);
      const total = (performance.now() - t0) / 1000;
      setResult(r);
      if (!r.food) setPeriod("day");      // without a lunch rush the whole day is the interesting period
      setResultLayout(simulated);
      setResultSel(null);
      setTab(r.playback ? "live" : "results");
      refreshRuns();
      // total wait vs time spent simulating on the server: a big gap means the wait is outside the simulation
      notify(r.from_cache
        ? `Same settings as an earlier run: result reused (${total.toFixed(1)} s)`
        : `Simulated ${r.n_seeds} days in ${total.toFixed(1)} s (simulation ${r.runtime_s} s, the rest is sending and saving)`);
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
      if (!r.food) setPeriod("day");      // without a lunch rush the whole day is the interesting period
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
  useUnsavedWarning(dirty);
  const periods: Period[] = [...(result && result.params.end_minute > 390 ? ["morning", "lunch", "extended"] as Period[] : ["morning", "lunch"] as Period[]), "day"];
  const PERIOD_LABEL: Record<Period, string> = { morning: "Morning 08:00–11:00", lunch: "Lunch 11:00–14:30", extended: `Afternoon 14:30–${minToClock(result?.params.end_minute ?? 600)}`, day: `Whole day 08:00–${minToClock(result?.params.end_minute ?? 600)}` };
  const selectedItemMetrics = result && resultSel?.kind === "item" ? result.items[resultSel.id] : undefined;

  const legend = useMemo(() => {
    if (tab !== "results" || !result) return null;
    const when = PERIOD_LABEL[period];
    if (resultOverlay === "occupancy")
      return <RampLegend title={`Seats taken · ${when}`} low="empty" high="always full" colors={[0, 0.35, 0.7, 1].map(greens)}
        note="Share of the period each table's seats are in use (mean over simulated days)." />;
    if (resultOverlay === "acoustic")
      return (
        <>
          <NoiseLegend title={`Noise · ${when}`} note="Numbers on tables: average level heard there (dB)." />
          <SymbolLegend swatch={<i className="sw exit-swatch" />}>People who left because it was too loud (bigger dot = more per day)</SymbolLegend>
        </>
      );
    if (resultOverlay === "traffic") {
      const vals = result.grid.traffic?.[period];
      const top = vals ? p95(vals) : 1;
      return <RampLegend title={`People walking · ${when}`} low="few" high={`${Math.round(top)}+ per m² per hour`} colors={[0, 0.33, 0.66, 1].map((t) => rgbCss(trafficRgb(t)))}
        note="Walking between door, counters, cashier, seat and dish return, and moving up in queues." />;
    }
    if (resultOverlay === "both")
      return (
        <>
          <NoiseLegend title={`Noise · ${when}`} />
          <RampLegend title="People walking (purple on top)" low="few" high="many" colors={[0.1, 0.4, 0.7, 1].map((t) => { const c = trafficOverlayRgba(t); return `rgba(${c[0]},${c[1]},${c[2]},${c[3]})`; })} />
        </>
      );
    if (resultOverlay === "queues")
      return (
        <>
          <SymbolLegend swatch={<i className="sw pill" style={{ background: "#fff", border: "1px solid #c9cdd3" }} />}>Longest queue / people the marked queue area holds (lunch). Points that never had a queue are not marked.</SymbolLegend>
          <SymbolLegend swatch={<i className="sw pill" style={{ background: "#be3634" }} />}>Queue spills into the walkway</SymbolLegend>
        </>
      );
    if (resultOverlay === "balking")
      return <RampLegend title="Gave up · people per day" low="few" high="many" colors={[0.15, 0.5, 0.8, 1].map(purples)}
        note="Shown at the seat they wanted but found full or too loud (mean over simulated days)." />;
    return null;
  }, [tab, result, resultOverlay, period]);

  if (!layout)
    return (
      <div className="loading">
        {toast ? <div className={`toast ${toast.kind}`}>{toast.text}</div> : "Loading…"}
      </div>
    );

  const kpiCards = result && (
    <div className="kpis">
      {["served_rate_pct", "noise_exit_rate_pct", "quiet_enough_pct", "hours_of_use", "study_cocreation_hours",
        ...(!result.flow_enabled ? ["call_hours"]
          : servesFood(resultLayout ?? layout) ? ["mean_food_wait_min", "peak_queue_overflow_people"]
          : ["mean_purchase_wait_min"])].map((key) => KPI_DEFS.find((d) => d.key === key)!).filter((k) => result.kpis[k.key]).map((k) => {
        const s = result.kpis[k.key];
        return (
          <div key={k.key} className="kpi" title={`${k.label}${k.better === "none" ? "." : `: ${k.better === "low" ? "lower" : "higher"} is better.`} ± is the 95 % confidence interval across simulated days.`}>
            <div className="kpi-label">{k.label}</div>
            <div className="kpi-val">{s?.mean == null ? "–" : s.mean.toFixed(k.digits)}<span>{k.unit}</span></div>
            <div className="kpi-foot">
              {s?.ci95 ? <span>± {s.ci95.toFixed(k.digits)}</span> : <span>&nbsp;</span>}
              {k.better !== "none" && <span className="kpi-better" aria-label={k.better === "low" ? "lower is better" : "higher is better"}>{k.better === "low" ? "↓ better" : "↑ better"}</span>}
            </div>
          </div>
        );
      })}
    </div>
  );

  const isSampleId = (id: string) => ["tu_mensa", "tu_hackathon", "tu_empty"].includes(id) || id.startsWith("bht");
  const isSaved = layouts.find((l) => l.layout_id === layout.layout_id)?.source === "saved";
  const vBadge = validation ? (validation.n_errors ? "err" : validation.n_warnings ? "warn" : "ok") : "pending";
  const vText = validation
    ? validation.n_errors || validation.n_warnings
      ? [validation.n_errors && `${validation.n_errors} error${validation.n_errors > 1 ? "s" : ""}`, validation.n_warnings && `${validation.n_warnings} warning${validation.n_warnings > 1 ? "s" : ""}`].filter(Boolean).join(" · ")
      : "No issues"
    : "Checking…";
  const menuItem = (label: string, icon: IconName, fn: () => void | Promise<void>, danger = false) => (
    <button role="menuitem" className={danger ? "danger" : ""} onClick={() => { setMenuOpen(false); fn(); }}><Icon name={icon} />{label}</button>
  );

  return (
    <div className="app">
      <header className="appbar">
        <div className="appbar-left">
          <span className="appbar-product">Mensa Co-Creation</span>
          <select className="layout-select" value={layouts.some((l) => l.layout_id === layout.layout_id) ? layout.layout_id : ""} aria-label="Open layout"
            onChange={async (e) => {
              const id = e.target.value;   // read before waiting: the select snaps back to the open layout
              if (dirty && !(await dialog.confirm({ title: "Discard unsaved changes?", body: "Your changes to this layout have not been saved.", ok: "Discard", danger: true }))) return;
              openLayout(id);
            }}>
            {!layouts.some((l) => l.layout_id === layout.layout_id) && <option value="">{layout.name ?? layout.layout_id} (unsaved)</option>}
            {layouts.map((l) => <option key={l.layout_id} value={l.layout_id}>{l.name}{l.source === "sample" ? " · sample" : ""}</option>)}
          </select>
          {dirty && <span className="dirty-dot" title="Unsaved changes" aria-label="Unsaved changes" />}
        </div>
        <nav className="tabs" aria-label="Sections">
          {(["design", "live", "results", "compare", "menu", "personas"] as Tab[]).map((t) => (
            <button key={t} className={tab === t ? "on" : ""} aria-current={tab === t ? "page" : undefined}
              onClick={() => { setTab(t); if (t === "compare") refreshRuns(); }}>
              {TAB_LABEL[t]}
            </button>
          ))}
        </nav>
        <div className="appbar-right">
          <button className={dirty ? "btn primary" : "btn"} onClick={() => save(false)}><Icon name="save" /> Save</button>
          <div className="menu-wrap">
            <button className="icon-btn" aria-haspopup="menu" aria-expanded={menuOpen} aria-label="More actions" onClick={() => setMenuOpen(!menuOpen)}><Icon name="more" /></button>
            {menuOpen && (
              <>
                <div className="menu-scrim" onClick={() => setMenuOpen(false)} />
                <div className="menu" role="menu">
                  {menuItem("Save as…", "copy", () => save(true))}
                  {menuItem("New empty layout", "file", async () => {
                    if (dirty && !(await dialog.confirm({ title: "Discard unsaved changes?", body: "Your changes to this layout have not been saved.", ok: "Discard", danger: true }))) return;
                    const t = templates[0];
                    if (!t) { notify("No room templates loaded from the backend", "error"); return; }
                    const l: Layout = { layout_id: `layout_${Date.now().toString(36)}`, name: "New layout", room: clone(t.room), items: [] };
                    setLayout(l); setSavedJson(""); setHistory([]); setFuture([]); setSelection(null); setTab("design");
                  })}
                  <div className="menu-sep" />
                  {menuItem("Import JSON…", "upload", () => fileRef.current?.click())}
                  {menuItem("Export JSON", "download", () => download(`${layout.layout_id}.json`, JSON.stringify(layout, null, 2)))}
                  {isSaved && <div className="menu-sep" />}
                  {isSaved && menuItem(isSampleId(layout.layout_id) ? "Reset to original" : "Delete layout", "trash", async () => {
                    const sample = isSampleId(layout.layout_id);
                    if (!(await dialog.confirm(sample
                      ? { title: "Go back to the original plan?", body: `Your changes to "${layout.name ?? layout.layout_id}" will be thrown away.`, ok: "Reset", danger: true }
                      : { title: "Delete this layout?", body: `"${layout.name ?? layout.layout_id}" will be deleted. This cannot be undone.`, ok: "Delete", danger: true }))) return;
                    try {
                      await api.deleteLayout(layout.layout_id);
                      const ls = await api.layouts();
                      setLayouts(ls);
                      if (sample) await openLayout(layout.layout_id);
                      else if (ls.length) await openLayout((ls.find((l) => l.layout_id === "tu_mensa") ?? ls[0]).layout_id);
                      notify(sample ? "Back to the original plan" : "Deleted");
                    } catch (e: any) {
                      notify(`Could not delete: ${e.message}`, "error");
                    }
                  }, true)}
                </div>
              </>
            )}
          </div>
          <input ref={fileRef} type="file" accept=".json,application/json" hidden
            onChange={(e) => { const f = e.target.files?.[0]; if (f) importJson(f); e.target.value = ""; }} />
        </div>
      </header>

      {tab === "design" && (
        <main className="architect">
          <aside className="pane left">
            <div className="pane-title">Library</div>
            <Library entries={library} onPlace={(e) => placeEntry(e)}
              onSaveCustom={(p) => { setCustom([...custom, p]); notify(`Added "${p.label}" to the library`); }}
              onDeleteCustom={(id) => setCustom(custom.filter((c) => c.preset_id !== id))} />
          </aside>
          <section className="stage">
            <div className="stage-bar">
              {["rect", "ellipse", "polygon"].includes(tool) ? (
                <div className="bar-group">
                  <span className="bar-label">Draw as</span>
                  <div className="seg" role="radiogroup" aria-label="Draw as">
                    {DRAW_AS.map((d) => (
                      <button key={d.k} role="radio" aria-checked={drawAs === d.k} title={d.title} className={drawAs === d.k ? "on" : ""} onClick={() => setDrawAs(d.k)}>{d.label}</button>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="bar-group">
                  <label className="time-slider" title="Furniture can change use over the day; this shows the plan at that time">
                    <Icon name="clock" />
                    <b>{minToClock(minute)}</b>
                    <input type="range" min={0} max={((layout as Layout & { close_minute?: number }).close_minute ?? 600) - 1} step={5} value={minute} onChange={(e) => setMinute(parseInt(e.target.value))} aria-label="Time of day shown on the plan" />
                  </label>
                </div>
              )}
              <div className="bar-group">
                <button className="icon-btn" onClick={undo} disabled={!history.length} title="Undo (Ctrl+Z)" aria-label="Undo"><Icon name="undo" /></button>
                <button className="icon-btn" onClick={redo} disabled={!future.length} title="Redo (Ctrl+Shift+Z)" aria-label="Redo"><Icon name="redo" /></button>
                <button className={`status ${vBadge}`} onClick={() => setShowIssues(!showIssues)} aria-expanded={showIssues} title="Show the layout check">
                  <Icon name={vBadge === "ok" ? "check" : vBadge === "pending" ? "clock" : "alert"} size={14} />{vText}
                </button>
                <button className="btn primary" onClick={runSim} disabled={running || !layout.items.length}>
                  <Icon name="play" size={14} />{running ? `Simulating… ${runSecs} s` : "Simulate"}
                </button>
              </div>
            </div>
            <PlanBar layout={layout} slot={planOn ? planSlot : null} onSlot={setPlanSlot} onChange={update} />
            <StageBar layout={layout} onChange={update} />
            <div className="canvas">
              <div className="toolrail" role="toolbar" aria-label="Tools" aria-orientation="vertical">
                {TOOLS.map((x, i) => (
                  <span key={x.t} className="rail-slot">
                    {(i === 2 || i === 5) && <span className="rail-sep" />}
                    <button className={tool === x.t ? "on" : ""} aria-pressed={tool === x.t} aria-label={`${x.label} (${x.key})`} onClick={() => chooseTool(x.t)}>
                      <Icon name={x.icon} size={18} />
                      <span className="rail-tip">{x.label}<kbd>{x.key}</kbd></span>
                    </button>
                  </span>
                ))}
              </div>
              <Floorplan layout={view!} selection={selection} onSelect={setSelection} onBeginEdit={beginEdit} onPreview={preview}
                editable tool={tool} onDrawShape={drawShape} centerRef={centerRef}
                onDropEntry={(id, x, y) => { const e = library.find((q) => q.id === id); if (e) placeEntry(e, x, y); }}
                overlay={("none" as OverlayMode)} period={period} validation={validation} result={null} minute={minute} />
              <div className="canvas-hint">{TOOL_HINT[tool]}</div>
            </div>
            {showIssues && (
              <div className="issues">
                <div className="issues-head">
                  <b>Layout check</b>
                  <span className="muted">{(validation?.issues ?? []).length ? "Click an issue to select the element." : "Nothing overlaps and power reaches where it is needed."}</span>
                  <button className="icon-btn" onClick={() => setShowIssues(false)} aria-label="Close"><Icon name="close" /></button>
                </div>
                <div className="validation-list">
                  {(validation?.issues ?? []).slice(0, 60).map((is, i) => (
                    <button key={i} className={`issue ${is.severity}`} onClick={() => {
                      if (is.item_ids[0]) setSelection({ kind: "item", id: is.item_ids[0] });
                      else if (is.feature_ids[0]) setSelection({ kind: "feature", id: is.feature_ids[0] });
                      setRightTab("props");
                    }}>
                      <Icon name={is.severity === "error" ? "alert" : "info"} size={14} />{is.message}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </section>
          <aside className="pane right">
            <div className="pane-tabs" role="tablist">
              <button role="tab" aria-selected={rightTab === "props"} className={rightTab === "props" ? "on" : ""} onClick={() => setRightTab("props")}>Properties</button>
              <button role="tab" aria-selected={rightTab === "sim"} className={rightTab === "sim" ? "on" : ""} onClick={() => setRightTab("sim")}>Simulation</button>
            </div>
            {rightTab === "props" ? (
              <>
                {planOn && <PlanPanel layout={layout} slot={planSlot!} selection={selection} onChange={update} />}
                <Inspector layout={view!} selection={selection} validation={planOn ? null : validation} templates={templates}
                  onChange={commit} onSelect={setSelection} onTool={chooseTool} />
              </>
            ) : (
            <div className="sim-panel">
              <p className="insp-note">
                Visitors arrive from 08:00 (croissants and coffee); hot food starts at 11:00. Each visitor takes a tray, queues for food,
                pays, picks up cutlery, finds a seat, eats, studies or talks, returns the tray and leaves.
              </p>
              <label className="num"><span>Visitor volume × (this layout: {layout.demand_scale ?? 1})</span>
                <input type="number" step={0.25} min={0.1} value={params.demand_scale ?? layout.demand_scale ?? 1}
                  onChange={(e) => setParams({ ...params, demand_scale: parseFloat(e.target.value) || null })} />
              </label>
              <div className="grid2">
                <label className="num"><span>Repetitions (days)</span>
                  <input type="number" min={1} max={200} value={params.n_seeds} onChange={(e) => setParams({ ...params, n_seeds: Math.max(1, parseInt(e.target.value || "1")) })} />
                </label>
                <label className="num"><span>Closes at</span>
                  <select value={params.end_minute} onChange={(e) => setParams({ ...params, end_minute: parseInt(e.target.value) })}>
                    <option value={390}>14:30</option>
                    <option value={600}>18:00 (open for study)</option>
                    <option value={720}>20:00 (TU hub opening hours)</option>
                  </select>
                </label>
              </div>
              {servesFood(layout) ? <div className="grid2">
                <label className="num"><span>Food served</span>
                  <select value={menuId ?? ""} onChange={(e) => setMenuId(e.target.value || null)}>
                    <option value="">Fixed offering per counter</option>
                    {menus.map((m) => <option key={m.menu_id} value={m.menu_id}>{m.name}</option>)}
                  </select>
                </label>
                <label className="num"><span>Day</span>
                  <select value={menuDay} disabled={!menu} onChange={(e) => setMenuDay(parseInt(e.target.value))}>
                    {(menu?.days ?? []).map((d, k) => <option key={k} value={k}>{d.weekday} {d.date}</option>)}
                  </select>
                </label>
              </div> : <p className="muted small">No food counters here: people buy from the coffee and snack machines (cash, coins or card).</p>}
              {menu && <button className="link" onClick={() => setTab("menu")}>See or edit what each counter serves</button>}
              <label className="check">
                <input type="checkbox" checked={params.ceiling_baffles ?? layout.room.ceiling_baffles}
                  onChange={(e) => setParams({ ...params, ceiling_baffles: e.target.checked })} /> Sound-absorbing ceiling panels
              </label>
              <details className="insp-more">
                <summary>Advanced settings</summary>
                <div className="grid2">
                  <label className="num"><span>Base seed</span>
                    <input type="number" value={params.base_seed} onChange={(e) => setParams({ ...params, base_seed: parseInt(e.target.value || "0") })} />
                  </label>
                  <label className="num"><span>Sound absorption γ</span>
                    <input type="number" step={0.1} min={0.5} max={4} value={params.absorption_gamma ?? layout.room.absorption_gamma}
                      onChange={(e) => { const v = parseFloat(e.target.value); setParams({ ...params, absorption_gamma: Number.isFinite(v) && v > 0 ? v : null }); }} />
                  </label>
                </div>
                <label className="num"><span>Telemetry file</span>
                  <select value={params.telemetry} onChange={(e) => setParams({ ...params, telemetry: e.target.value as SimParams["telemetry"] })}>
                    <option value="first_seed">First day only</option>
                    <option value="all">All days (large)</option>
                    <option value="none">None</option>
                  </select>
                </label>
                <label className="check">
                  <input type="checkbox" checked={params.playback ?? true} onChange={(e) => setParams({ ...params, playback: e.target.checked })} /> Record the first day for the live view
                </label>
                <label className="check" title="How much noise visitors put up with was not measured: the same days are run again with every visitor type tolerating 5 dB less and more, and Results shows the range">
                  <input type="checkbox" checked={params.robustness ?? true} onChange={(e) => setParams({ ...params, robustness: e.target.checked })} /> Check how much the results depend on noise tolerance (±5 dB)
                </label>
              </details>
              <button className="btn primary wide big" onClick={runSim} disabled={running || !layout.items.length}>
                <Icon name="play" size={14} />{running ? `Simulating… ${runSecs} s` : "Run simulation"}
              </button>
            </div>
            )}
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
                        <button key={pp} className={period === pp ? "on" : ""} onClick={() => setPeriod(pp)} title={PERIOD_LABEL[pp]}>
                          {pp === "day" ? "Whole day" : PERIOD_LABEL[pp].split(" ")[0]}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <div className="plan-wrap results-plan">
                  {legend && <div className="map-legend-float">{legend}</div>}
                  {resultLayout ? (
                    <Floorplan layout={resultLayout} selection={resultSel} onSelect={setResultSel} editable={false}
                      overlay={resultOverlay} period={period} validation={null} result={result} minute={period === "morning" ? 60 : period === "lunch" ? 240 : 450} />
                  ) : <div className="empty">Layout snapshot for this run is not available.</div>}
                </div>
                <RunNotes result={result} />
                <TimeSeriesChart result={result} personas={colourPersonas} food={servesFood(resultLayout ?? layout)} />
                {result.food && <FoodResults food={result.food} personas={colourPersonas} personaKpis={result.persona_kpis} />}
              </section>
              <aside className="right">
                {selectedItemMetrics && resultLayout ? (
                  <div className="inspector">
                    <h3>{resultLayout.items.find((i) => i.id === resultSel!.id)?.label} <span className="muted small">{resultSel!.id}</span></h3>
                    <dl className="metric-list">
                      {Object.entries(selectedItemMetrics).map(([k, v]) => {
                        const d = ITEM_METRIC[k] ?? (k.startsWith("util_") ? { label: `Seats taken (${k.slice(5)})`, unit: "%" } : k.startsWith("mean_db_") ? { label: `Noise (${k.slice(8)})`, unit: "dB" } : { label: k.replace(/_/g, " "), unit: "" });
                        return <div key={k}><dt>{d.label}</dt><dd>{v == null ? "–" : <>{v}<span className="unit">{d.unit}</span></>}</dd></div>;
                      })}
                    </dl>
                  </div>
                ) : <div className="muted small pad">Click a furniture item for its metrics.</div>}
                {result.servers && Object.keys(result.servers).length > 0 && (
                  <>
                    <h3>Service points <span className="muted small">lunch 11:00–14:30</span></h3>
                    <ul className="stat-list">
                      {Object.entries(result.servers).map(([fid, sv]) => {
                        // a queue that is too long for a minute is no problem; one that stays too long is
                        const over = (sv.minutes_over_capacity ?? 0) >= 10;
                        return (
                          <li key={fid}>
                            <div className="stat-name" title={sv.label}>{sv.label}{sv.slot && result.food ? <span className="muted"> · counter {sv.slot}</span> : null}</div>
                            <div className="stat-chips">
                              <span className={over ? "bad" : ""} title="Longest queue / people the marked queue area holds"><b>{Math.round(sv.peak_queue)}</b> / {sv.queue_capacity} longest queue</span>
                              <span><b>{Math.round(sv.utilization_lunch_pct)}</b>% busy</span>
                              <span><b>{Math.round(sv.served_people)}</b> served</span>
                              {over && <span className="bad"><b>{Math.round(sv.minutes_over_capacity)}</b> min a day too long</span>}
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  </>
                )}
                <h3>Who had a good day? <span className="muted small">per persona</span></h3>
                <div className="outcome-key small muted"><i className="oc-stay" />stayed as planned <i className="oc-loud" />left: too loud <i className="oc-gave" />gave up</div>
                <ul className="stat-list">
                  {result.persona_kpis.map((pk, i) => {
                    const db = pk.mean_experienced_db;
                    const tooLoud = db != null && db > pk.noise_limit_db;
                    return (
                      <li key={pk.persona_id}>
                        <div className="stat-name" title={pk.name}>
                          <i className="dot" style={{ background: colourPersonas.find((p) => p.persona_id === pk.persona_id)?.color ?? PERSONA_FALLBACK[i % 8] }} /> {pk.name}
                        </div>
                        <div className="outcome" role="img" aria-label={`${(100 - pk.balk_pct - pk.noise_exit_pct).toFixed(0)} % stayed as planned, ${pk.noise_exit_pct.toFixed(0)} % left because it was too loud, ${pk.balk_pct.toFixed(0)} % gave up`}>
                          <i className="oc-stay" style={{ width: `${Math.max(0, 100 - pk.balk_pct - pk.noise_exit_pct)}%` }} />
                          <i className="oc-loud" style={{ width: `${pk.noise_exit_pct}%` }} />
                          <i className="oc-gave" style={{ width: `${pk.balk_pct}%` }} />
                        </div>
                        <div className="stat-chips">
                          <span><b>{pk.visitors.toFixed(0)}</b> visitors</span>
                          <span className={pk.balk_pct > 10 ? "bad" : ""}><b>{pk.balk_pct.toFixed(1)}</b>% gave up</span>
                          <span className={pk.noise_exit_pct > 25 ? "bad" : ""}><b>{pk.noise_exit_pct.toFixed(1)}</b>% left: too loud</span>
                          <span className={tooLoud ? "bad" : ""} title={`Average level they heard, against the most they put up with (${pk.noise_limit_db} dB)`}>
                            <i className="dot" style={{ background: db != null ? noiseCss(db) : "#eee" }} /><b>{db ?? "–"}</b> / {pk.noise_limit_db} dB
                          </span>
                          {result.flow_enabled && pk.mean_purchase_wait_min != null && <span><b>{pk.mean_purchase_wait_min}</b> min wait</span>}
                        </div>
                      </li>
                    );
                  })}
                </ul>
                <details className="all-numbers">
                  <summary>All numbers</summary>
                  <dl className="metric-list">
                    {Object.entries(result.kpis).map(([k, s]) => {
                      const d = KPI_DEFS.find((x) => x.key === k);
                      const digits = d?.digits ?? 1;
                      return (
                        <div key={k}>
                          <dt>{d?.label ?? k.replace(/_/g, " ")}</dt>
                          <dd>{s.mean == null ? "–" : <>{s.mean.toFixed(digits)}<span className="unit">{d?.unit ?? ""}</span>{s.ci95 ? <span className="ci"> ± {s.ci95.toFixed(digits)}</span> : null}</>}</dd>
                        </div>
                      );
                    })}
                  </dl>
                  <p className="muted small">± is the 95 % confidence interval across the simulated days.</p>
                </details>
                {result.validation.n_errors > 0 && (
                  <div className="issue error small">This layout had {result.validation.n_errors} validation error(s) when simulated.</div>
                )}
              </aside>
            </div>
          </main>
        ) : (
          <div className="empty">No results yet. Open <b>Architect</b> and press <b>Simulate</b>.</div>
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
            <LiveView result={result} layout={resultLayout} personas={colourPersonas} onMinute={setLiveMinute} />
            {result.dashboard && <div className="live-summary"><DaySummary dashboard={result.dashboard} minute={liveMinute} />
              {(result.warnings ?? []).map((x) => <div key={x.persona_id} className="issue warning" role="note">{x.message}</div>)}</div>}
          </main>
        ) : (
          <div className="empty">Nothing to show yet. Open <b>Architect</b> and press <b>Simulate</b>.</div>
        )
      )}

      {tab === "compare" && <main className="padded"><Scorecard runs={runs} refresh={refreshRuns} onOpen={openRun} /></main>}

      {/* Kept mounted so unsaved menu, persona and staff edits survive switching tabs */}
      {(
        <main className="padded" hidden={tab !== "menu"}>
          <MenuEditor menus={menus} menu={menu} day={menuDay} layout={layout} notify={notify}
            onSelect={setMenuId} onDay={setMenuDay}
            onSaved={async (m) => { await refreshMenus(); setMenuId(m.menu_id); setMenu(m); }}
            onDeleted={async () => { const ms = await refreshMenus(); setMenuId(pickMenuFor(layout.layout_id, ms, layout.default_menu, servesFood(layout))); }} />
        </main>
      )}

      {(
        <main className="padded" hidden={tab !== "personas"}>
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

/**
 * Pieces of one arrangement (a modular sofa or cross share a group_id) move together: when one of them moves, the
 * others move by the same amount; when one is turned, the whole arrangement turns around its middle.
 */
function moveGroups(prev: Layout, next: Layout): Layout {
  const before = new Map(prev.items.map((it) => [it.id, it]));
  const gid = (it: Item) => (it as Item & { group_id?: string }).group_id;
  for (const it of next.items) {
    const g = gid(it), was = before.get(it.id);
    if (!g || !was || gid(was) !== g) continue;
    const dx = it.x_m - was.x_m, dy = it.y_m - was.y_m, dr = it.rotation_deg - was.rotation_deg;
    if (Math.abs(dx) < 1e-9 && Math.abs(dy) < 1e-9 && Math.abs(dr) < 1e-9) continue;
    const mates = next.items.filter((o) => o.id !== it.id && gid(o) === g && before.has(o.id));
    if (!mates.length || mates.some((o) => { const b = before.get(o.id)!; return o.x_m !== b.x_m || o.y_m !== b.y_m || o.rotation_deg !== b.rotation_deg; })) continue;
    // centre of the arrangement before the change, shifted with the moved piece
    const all = [was, ...mates.map((o) => before.get(o.id)!)];
    const cx = all.reduce((a, o) => a + o.x_m, 0) / all.length + dx, cy = all.reduce((a, o) => a + o.y_m, 0) / all.length + dy;
    const rad = (dr * Math.PI) / 180, c = Math.cos(rad), s = Math.sin(rad);
    const moved = new Map<string, Item>();
    for (const o of mates) {
      const b = before.get(o.id)!;
      let x = b.x_m + dx, y = b.y_m + dy;
      if (dr) { const rx = x - cx, ry = y - cy; x = cx + rx * c - ry * s; y = cy + rx * s + ry * c; }
      moved.set(o.id, { ...o, x_m: Math.round(x * 1000) / 1000, y_m: Math.round(y * 1000) / 1000, rotation_deg: (b.rotation_deg + dr + 360) % 360 });
    }
    if (dr) {   // the turned piece itself also swings around the middle
      const rx = was.x_m + dx - cx, ry = was.y_m + dy - cy;
      moved.set(it.id, { ...it, x_m: Math.round((cx + rx * c - ry * s) * 1000) / 1000, y_m: Math.round((cy + rx * s + ry * c) * 1000) / 1000 });
    }
    return { ...next, items: next.items.map((o) => moved.get(o.id) ?? o) };
  }
  return next;
}

export default function App() {
  return (
    <DialogProvider>
      <AdvancedApp />
    </DialogProvider>
  );
}

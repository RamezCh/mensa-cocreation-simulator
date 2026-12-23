import { memo, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { Feature, HeatLayer, Item, Layout, OverlayMode, Period, Selection, SimResult, Validation, Vec } from "../types";
import "./floorplan-view.css";
import { ellipseOutline, featureOutline, getOutline, isOpen, moveFeature, outlinePolygon, rectOutline, setOutline, svgPath, wavyPath, withFeatureOutline, type Outline } from "../shapes";
import { heatCanvas } from "../live3d/heat";
import { AREA_TONES, LIB_MIME } from "../library";
import { Icon } from "../icons";
import { QUEUE_FEATURES, queueGeom, queueSpot, activeMode, bbox, chairsAt, chairSpots, seatPlace, sofaBack, stagePlan, greens, noiseCss, noiseRgb, purples, p95, rectCorners, seatingStyle, seatsNow, trafficOverlayRgba, trafficRgb, round, snap, STATION_COLOR, STATION_LABEL } from "../util";

interface Props {
  layout: Layout;
  selection: Selection;
  onSelect: (s: Selection) => void;
  onBeginEdit?: () => void;
  onPreview?: (l: Layout) => void;
  editable: boolean;
  /** Active canvas tool (Architect mode). Defaults to "select". */
  tool?: Tool;
  onDrawShape?: (o: Outline, closed: boolean) => void;
  onDropEntry?: (entryId: string, x: number, y: number) => void;
  /** Receives the centre of the visible area, for placing things "in the middle of the view". */
  centerRef?: { current: { x: number; y: number } | null };
  overlay: OverlayMode;
  period: Period;
  validation: Validation | null;
  result: SimResult | null;
  minute: number;

  liveDots?: LiveDot[];
  /** Live playback: dots that move every frame. Only the dots layer re-renders when they change. */
  liveSource?: LiveDotsSource;
  liveDb?: number[] | null;

  heatLayers?: HeatLayer[] | null;

  chairExtra?: number[] | null;
  /** what is on the stage right now (live view) */
  onStage?: { title: string; kind: "talk" | "music"; audience: number[] } | null;
  /** places people sit on now, per item: a chair that is lent out is one nobody sits on */
  chairsTaken?: Map<number, Set<number>> | null;
  joinedBoxes?: [number, number, number, number][] | null;
  /** outlines with a short label on the plan: furniture plan changes ("moves at 15:00", "just moved"), stacks */
  marks?: PlanMark[] | null;
}

export type PlanMark = { x: number; y: number; w: number; d: number; rot: number; label?: string; tone: "soon" | "moved" | "stack" };

export type Tool = "select" | "pan" | "rect" | "ellipse" | "polygon" | "wall" | "walls";

export type LiveDot = { k: string; x: number; y: number; c: string; r?: number; tip?: string; shape?: "chair" };

/** A tiny store for the moving dots of the live view. The live view sets new dots every frame;
 *  only <LiveDotsLayer> listens, so the rest of the floor plan (walls, furniture, labels) stays put. */
export class LiveDotsSource {
  private dots: LiveDot[] = [];
  private subs = new Set<() => void>();
  set(d: LiveDot[]) { this.dots = d; this.subs.forEach((f) => f()); }
  get = () => this.dots;
  subscribe = (f: () => void) => { this.subs.add(f); return () => { this.subs.delete(f); }; };
}

function LiveDotsLayer({ source }: { source: LiveDotsSource }) {
  const dots = useSyncExternalStore(source.subscribe, source.get);
  return (
    <g className="live-people" pointerEvents="none">
      {dots.map((d) => d.shape === "chair"
        ? <rect key={d.k} x={d.x - 0.22} y={d.y - 0.22} width={0.44} height={0.44} rx={0.06} fill={d.c} className="carried-chair" />
        : <circle key={d.k} cx={d.x} cy={d.y} r={d.r ?? 0.2} fill={d.c} className="person" />)}
    </g>
  );
}
const DRAW_TOOLS: Tool[] = ["rect", "ellipse", "polygon", "wall"];
/** Tools that draw point by point (a pen): the polygon and the wall line. */
const PEN_TOOLS: Tool[] = ["polygon", "wall"];

const LABEL_MIN_PX = 9;
const CHAR_W = 0.64;
const LABEL_MAX_PX = 16;
const ZOOM_MIN = 0.5;
const ZOOM_MAX = 8;
const NICE_LENGTHS = [0.5, 1, 2, 5, 10, 20, 50];

type Box = { x: number; y: number; w: number; h: number };

function fitLabel(text: string, w: number, h: number, ppm: number): { lines: string[]; fs: number } | null {
  if (!text || w <= 0 || h <= 0 || ppm <= 0) return null;
  const words = text.split(/\s+/).filter(Boolean);
  const cands = [text];
  const plain = text.replace(/\s*\(.*?\)\s*/g, " ").trim();
  if (plain && plain !== text) cands.push(plain);
  const lettersOnly = words.map((x) => x.replace(/[^\p{L}\p{N}]/gu, "")).filter(Boolean);
  if (words.length > 1 && lettersOnly[0] && lettersOnly[0].length >= 3) cands.push(lettersOnly[0]);
  for (const t of cands) {
    let best = { lines: [t], fs: Math.min(h * 0.42, (w * 0.88) / (Math.max(1, [...t].length) * CHAR_W)) };
    const ws = t.split(/\s+/).filter(Boolean);
    if (ws.length > 1) {
      let bi = 1, bd = Infinity;
      for (let i = 1; i < ws.length; i++) {
        const diff = Math.abs(ws.slice(0, i).join(" ").length - ws.slice(i).join(" ").length);
        if (diff < bd) { bd = diff; bi = i; }
      }
      const l1 = ws.slice(0, bi).join(" "), l2 = ws.slice(bi).join(" ");
      const fs2 = Math.min(h * 0.33, (w * 0.88) / (Math.max([...l1].length, [...l2].length) * CHAR_W));
      if (fs2 > best.fs) best = { lines: [l1, l2], fs: fs2 };
    }
    const fs = Math.min(best.fs, LABEL_MAX_PX / ppm);
    if (fs * ppm >= LABEL_MIN_PX) return { lines: best.lines, fs };
  }
  return null;
}

function FitText({ text, w, h, ppm, cls = "flabel", transform }: { text: string; w: number; h: number; ppm: number; cls?: string; transform?: string }) {
  const r = fitLabel(text, w, h, ppm);
  if (!r) return null;
  const lh = r.fs * 1.12;
  const y0 = -((r.lines.length - 1) * lh) / 2 + r.fs * 0.35;
  return (
    <text className={cls} style={{ fontSize: `${r.fs}px` }} transform={transform} pointerEvents="none">
      {r.lines.map((l, i) => <tspan key={i} x={0} y={y0 + i * lh}>{l}</tspan>)}
    </text>
  );
}

function visibleBox(w: number, d: number, angDeg: number) {
  const a = (angDeg * Math.PI) / 180, c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
  return { w: c * w + s * d, h: s * w + c * d };
}

function insidePoly(poly: [number, number][], px: number, py: number) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

function onItem(it: Item, px: number, py: number, m = 0.12) {
  const dx = px - it.x_m, dy = py - it.y_m;
  if (it.shape === "circle") return Math.hypot(dx, dy) < it.dimensions_m.width / 2 + m;
  const t = (-it.rotation_deg * Math.PI) / 180;
  const lx = dx * Math.cos(t) - dy * Math.sin(t), ly = dx * Math.sin(t) + dy * Math.cos(t);
  return Math.abs(lx) < it.dimensions_m.width / 2 + m && Math.abs(ly) < it.dimensions_m.depth / 2 + m;
}

function heatImage(layer: HeatLayer) {
  const canvas = heatCanvas(layer);
  return canvas && { href: canvas.toDataURL(), ...layer };
}

type BoxT = { cx: number; cy: number; w: number; d: number; ang: number; circle: boolean; rotatable: boolean; axes: "both" | "w" };
type Target = { kind: "item" | "feature"; id: string };
type Drag =
  | { kind: "item" | "feature"; id: string; dx: number; dy: number; moved: boolean }
  | { kind: "handle"; target: Target; h: string; box: BoxT; moved: boolean }
  | { kind: "vertex"; index: number; owner?: string; moved: boolean }
  | { kind: "draw"; tool: "rect" | "ellipse"; x0: number; y0: number; x1: number; y1: number }
  | null;

const HANDLE_DIR: Record<string, [number, number]> = {
  e: [1, 0], w: [-1, 0], n: [0, -1], s: [0, 1], ne: [1, -1], nw: [-1, -1], se: [1, 1], sw: [-1, 1],
};

function itemBox(it: Item): BoxT {
  const circle = it.shape === "circle";
  return { cx: it.x_m, cy: it.y_m, w: it.dimensions_m.width, d: circle ? it.dimensions_m.width : it.dimensions_m.depth,
    ang: circle ? 0 : it.rotation_deg, circle, rotatable: !circle, axes: "both" };
}

function applyItemBox(it: Item, b: BoxT): Item {
  return { ...it, x_m: round(b.cx, 2), y_m: round(b.cy, 2), rotation_deg: b.circle ? it.rotation_deg : round(((b.ang % 360) + 360) % 360, 1),
    dimensions_m: { ...it.dimensions_m, width: round(b.w, 2), depth: round(b.circle ? b.w : b.d, 2) } };
}

function featureBox(f: Feature, poly: [number, number][]): BoxT | null {
  if (f.x == null || f.y == null) return null;
  const wall = () => nearestEdge(poly, f.x!, f.y!).angle;
  const base = { cx: f.x, cy: f.y, circle: false, rotatable: true, axes: "both" as const };
  switch (f.type) {
    case "food_line":
      return { ...base, w: f.width_m ?? 4, d: f.depth_m ?? 1, ang: f.rotation_deg ?? wall() };
    case "dish_return":
      return { ...base, w: f.width_m ?? 3, d: f.depth_m ?? 0.8, ang: f.rotation_deg ?? wall() };
    case "station":
      return { ...base, w: f.width_m ?? 1.6, d: f.depth_m ?? 0.8, ang: f.rotation_deg ?? wall() };
    case "food_counter":
      return { ...base, w: f.width_m ?? 3, d: f.depth_m ?? 1, ang: wall(), rotatable: false };
    case "elevator":
      return { ...base, w: f.width_m ?? 2, d: f.depth_m ?? 2.2, ang: f.rotation_deg ?? 0 };
    case "cashier_lane":
      return { ...base, w: f.width_m ?? 1.2, d: f.length_m ?? 8, ang: f.rotation_deg ?? 0 };
    case "stairs": {
      if (f.capacity_ppm) {
        const r = f.radius_m ?? (f.width_m ?? 2.8) / 2;
        return { ...base, w: 2 * r, d: 2 * r, ang: 0, circle: true, rotatable: false };
      }
      return { ...base, w: f.width_m ?? 3, d: f.depth_m ?? 4, ang: f.rotation_deg ?? 0 };
    }
    case "zone": {
      const o = featureOutline(f);
      if (!o || o.kind !== "ellipse") return null;
      return { ...base, cx: o.cx, cy: o.cy, w: 2 * o.rx, d: 2 * o.ry, ang: 0, rotatable: false };
    }
    case "column": {
      const r = f.radius_m ?? 0.3;
      return { ...base, w: 2 * r, d: 2 * r, ang: 0, circle: true, rotatable: false };
    }
    case "entry_door":
      return { ...base, w: f.width_m ?? 1.2, d: 0.36, ang: wall(), rotatable: false, axes: "w" };
    case "tray_station": {
      const w = f.width_m ?? 0.6;
      return { ...base, w, d: w, ang: 0, rotatable: false };
    }
  }
  return null;
}

function applyFeatureBox(f: Feature, b: BoxT, rotated: boolean): Feature {
  const x = round(b.cx, 2), y = round(b.cy, 2), w = round(b.w, 2), d = round(b.d, 2);
  const rot = round(((b.ang % 360) + 360) % 360, 1);
  switch (f.type) {
    case "food_line":
    case "dish_return":
    case "station":
      return { ...f, x, y, width_m: w, depth_m: d, ...(rotated || f.rotation_deg != null ? { rotation_deg: rot } : {}) };
    case "food_counter":
      return { ...f, x, y, width_m: w, depth_m: d };
    case "elevator":
      return { ...f, x, y, width_m: w, depth_m: d, rotation_deg: rot };
    case "cashier_lane":
      return { ...f, x, y, width_m: w, length_m: d, rotation_deg: rot };
    case "stairs":
      return b.circle ? { ...f, x, y, radius_m: round(w / 2, 2), width_m: w, depth_m: w } : { ...f, x, y, width_m: w, depth_m: d, rotation_deg: rot };
    case "zone":
      return withFeatureOutline(f, ellipseOutline(x, y, w / 2, d / 2));
    case "column":
      return { ...f, x, y, radius_m: round(w / 2, 2) };
    case "entry_door":
      return { ...f, x, y, width_m: w };
    case "tray_station":
      return { ...f, x, y, width_m: w, depth_m: w };
  }
  return f;
}

function resizeBox(b: BoxT, h: string, wx: number, wy: number, step: number, rotStep: number): BoxT {
  if (h === "rot") {
    let a = (Math.atan2(wy - b.cy, wx - b.cx) * 180) / Math.PI + 90;
    a = Math.round(a / rotStep) * rotStep;
    return { ...b, ang: ((a % 360) + 360) % 360 };
  }
  if (h === "r") {
    const r = Math.max(0.1, snap(Math.hypot(wx - b.cx, wy - b.cy), step));
    return { ...b, w: 2 * r, d: 2 * r };
  }
  const [sx, sy] = HANDLE_DIR[h];
  const t = (b.ang * Math.PI) / 180, c = Math.cos(t), s = Math.sin(t);
  const dx = wx - b.cx, dy = wy - b.cy;
  const lx = dx * c + dy * s, ly = -dx * s + dy * c;
  const min = 0.1;
  let w = b.w, d = b.d, cxl = 0, cyl = 0;
  if (sx) {
    const ax = (-sx * b.w) / 2;
    w = Math.max(min, snap(sx * (lx - ax), step));
    cxl = ax + (sx * w) / 2;
  }
  if (sy) {
    const ay = (-sy * b.d) / 2;
    d = Math.max(min, snap(sy * (ly - ay), step));
    cyl = ay + (sy * d) / 2;
  }
  return { ...b, w, d, cx: b.cx + cxl * c - cyl * s, cy: b.cy + cxl * s + cyl * c };
}

function polyArea2(poly: [number, number][]) {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x1, y1] = poly[i], [x2, y2] = poly[(i + 1) % poly.length];
    a += x1 * y2 - x2 * y1;
  }
  return a;
}

function nearestEdge(poly: [number, number][], x: number, y: number) {
  let best = { i: 0, d: Infinity };
  for (let i = 0; i < poly.length; i++) {
    const [x1, y1] = poly[i];
    const [x2, y2] = poly[(i + 1) % poly.length];
    const dx = x2 - x1,
      dy = y2 - y1;
    const L2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / L2));
    const d = Math.hypot(x - (x1 + t * dx), y - (y1 + t * dy));
    if (d < best.d) best = { i, d };
  }
  const [x1, y1] = poly[best.i];
  const [x2, y2] = poly[(best.i + 1) % poly.length];
  return { angle: (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI, ...best };
}


function Floorplan(p: Props) {
  const live = !!(p.liveDots || p.liveSource);
  const svgRef = useRef<SVGSVGElement>(null);
  const wallMaskId = `wall-openings-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const [drag, setDrag] = useState<Drag>(null);
  const tool: Tool = p.tool ?? "select";
  const wallEdit = tool === "walls";
  const drawing = DRAW_TOOLS.includes(tool);
  const [pen, setPen] = useState<Vec[]>([]);
  const [hover, setHover] = useState<Vec | null>(null);
  const [dropping, setDropping] = useState(false);
  const layoutRef = useRef(p.layout);
  layoutRef.current = p.layout;

  const room = p.layout.room;
  const poly = room.vertices_m as [number, number][];
  const bb = bbox(poly);
  const pad = Math.max(1.2, 0.06 * Math.max(bb.x1 - bb.x0, bb.y1 - bb.y0));
  const fit: Box = { x: bb.x0 - pad, y: bb.y0 - pad, w: bb.x1 - bb.x0 + 2 * pad, h: bb.y1 - bb.y0 + 2 * pad };
  const fitKey = `${fit.x.toFixed(2)}|${fit.y.toFixed(2)}|${fit.w.toFixed(2)}|${fit.h.toFixed(2)}`;
  const [view, setView] = useState<Box | null>(null);
  const [sizePx, setSizePx] = useState<{ w: number; h: number }>({ w: 800, h: 600 });
  const viewRef = useRef<Box>(fit);
  const cur = view ?? fit;
  viewRef.current = cur;
  const vb = [cur.x, cur.y, cur.w, cur.h];
  const ppm = Math.min(sizePx.w / cur.w, sizePx.h / cur.h);
  const zoom = fit.w / cur.w;
  const spaceRef = useRef(false);
  const gesture = useRef<{ pts: Map<number, { x: number; y: number }>; start?: { view: Box; cx: number; cy: number; dist: number; mx: number; my: number } }>({ pts: new Map() });

  const fitRef = useRef(fit);
  if (!wallEdit) fitRef.current = fit;
  useEffect(() => { if (!wallEdit) setView(null); }, [fitKey]);
  useEffect(() => { setView(null); }, [p.layout.layout_id]);
  useEffect(() => { if (wallEdit && !view) setView(fitRef.current); }, [wallEdit]);
  useEffect(() => { setPen([]); setHover(null); }, [tool]);
  if (p.centerRef) p.centerRef.current = { x: cur.x + cur.w / 2, y: cur.y + cur.h / 2 };

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const measure = () => setSizePx({ w: svg.clientWidth || 800, h: svg.clientHeight || 600 });
    const ro = new ResizeObserver(measure);
    ro.observe(svg);
    measure();
    const down = (e: KeyboardEvent) => { if (e.code === "Space") spaceRef.current = true; };
    const up = (e: KeyboardEvent) => { if (e.code === "Space") spaceRef.current = false; };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => { ro.disconnect(); window.removeEventListener("keydown", down); window.removeEventListener("keyup", up); };
  }, []);

  const zoomAt = (factor: number, wx: number, wy: number, from?: Box) => {
    const v = from ?? viewRef.current;
    const nz = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, (fit.w / v.w) * factor));
    const nw = fit.w / nz, nh = fit.h / nz;
    const nx = wx - ((wx - v.x) * nw) / v.w, ny = wy - ((wy - v.y) * nh) / v.h;
    setView(Math.abs(nz - 1) < 1e-3 ? null : { x: nx, y: ny, w: nw, h: nh });
  };
  const zoomCenter = (factor: number) => {
    const v = viewRef.current;
    zoomAt(factor, v.x + v.w / 2, v.y + v.h / 2);
  };

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const pt = svg.createSVGPoint();
      pt.x = e.clientX;
      pt.y = e.clientY;
      const w = pt.matrixTransform(svg.getScreenCTM()!.inverse());
      zoomAt(Math.exp(-e.deltaY * 0.0015), w.x, w.y);
    };
    svg.addEventListener("wheel", wheel, { passive: false });
    return () => svg.removeEventListener("wheel", wheel);
  });

  const panStart = (e: React.PointerEvent) => {
    const g = gesture.current;
    g.pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    const ps = [...g.pts.values()];
    const cx = ps.reduce((a, q) => a + q.x, 0) / ps.length, cy = ps.reduce((a, q) => a + q.y, 0) / ps.length;
    const dist = ps.length > 1 ? Math.hypot(ps[0].x - ps[1].x, ps[0].y - ps[1].y) : 0;
    const w = toWorld({ clientX: cx, clientY: cy });
    g.start = { view: viewRef.current, cx, cy, dist, mx: w.x, my: w.y };
  };
  const panMove = (e: React.PointerEvent) => {
    const g = gesture.current;
    if (!g.start || !g.pts.has(e.pointerId)) return;
    g.pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const ps = [...g.pts.values()];
    const s = g.start;
    const scale = 1 / Math.max(1e-6, ppm);
    if (ps.length > 1 && s.dist > 0) {
      const dist = Math.hypot(ps[0].x - ps[1].x, ps[0].y - ps[1].y);
      zoomAt(dist / s.dist, s.mx, s.my, s.view);
      return;
    }
    const dx = (e.clientX - s.cx) * scale, dy = (e.clientY - s.cy) * scale;
    if (Math.abs(dx) + Math.abs(dy) < 1e-6) return;
    setView({ ...s.view, x: s.view.x - dx, y: s.view.y - dy });
  };
  const panEnd = (e: React.PointerEvent) => {
    const g = gesture.current;
    g.pts.delete(e.pointerId);
    if (g.pts.size === 0) g.start = undefined;
    else {
      const ps = [...g.pts.values()];
      const w = toWorld({ clientX: ps[0].x, clientY: ps[0].y });
      g.start = { view: viewRef.current, cx: ps[0].x, cy: ps[0].y, dist: 0, mx: w.x, my: w.y };
    }
  };

  const issuesByItem = useMemo(() => {
    const m: Record<string, "error" | "warning"> = {};
    for (const is of p.validation?.issues ?? [])
      for (const id of [...is.item_ids, ...is.feature_ids]) if (m[id] !== "error") m[id] = is.severity;
    return m;
  }, [p.validation]);


  const toWorld = (e: { clientX: number; clientY: number }) => {
    const svg = svgRef.current!;
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const w = pt.matrixTransform(svg.getScreenCTM()!.inverse());
    return { x: w.x, y: w.y };
  };

  const canEdit = p.editable && !live && !p.result;
  const handleScale = 1 / Math.max(1e-6, ppm);

  const startHandle = (e: React.PointerEvent, target: Target, h: string, box: BoxT) => {
    if (spaceRef.current || e.button === 1 || tool === "pan") return;
    e.stopPropagation();
    (e.target as Element).setPointerCapture?.(e.pointerId);
    setDrag({ kind: "handle", target, h, box, moved: false });
  };

  const outlinePts = (L: Layout, owner?: string): Vec[] | null => {
    const o = getOutline(L, owner);
    return o && o.kind === "polygon" ? o.points : null;
  };
  const setPts = (L: Layout, owner: string | undefined, pts: Vec[], radii?: number[]): Layout => {
    const o = getOutline(L, owner);
    if (!o || o.kind !== "polygon") return L;
    return setOutline(L, owner, { ...o, points: pts, radii: radii ?? o.radii });
  };

  const startVertex = (e: React.PointerEvent, index: number, owner?: string) => {
    if (spaceRef.current || e.button === 1) return;
    e.stopPropagation();
    p.onSelect({ kind: "vertex", id: String(index), owner });
    (e.target as Element).setPointerCapture?.(e.pointerId);
    setDrag({ kind: "vertex", index, owner, moved: false });
  };

  const insertVertex = (e: React.PointerEvent, after: number, owner?: string) => {
    if (spaceRef.current || e.button === 1) return;
    e.stopPropagation();
    const L = layoutRef.current;
    const o = getOutline(L, owner);
    if (!o || o.kind !== "polygon") return;
    const v = o.points;
    const a = v[after], b = v[(after + 1) % v.length];
    const mid: Vec = [round((a[0] + b[0]) / 2, 2), round((a[1] + b[1]) / 2, 2)];
    const radii = v.map((_, k) => o.radii?.[k] ?? 0);
    radii.splice(after + 1, 0, 0);
    p.onBeginEdit?.();
    p.onPreview?.(setPts(L, owner, [...v.slice(0, after + 1), mid, ...v.slice(after + 1)], radii));
    p.onSelect({ kind: "vertex", id: String(after + 1), owner });
    (e.target as Element).setPointerCapture?.(e.pointerId);
    setDrag({ kind: "vertex", index: after + 1, owner, moved: true });
  };

  const removeVertex = (index: number, owner?: string) => {
    const L = layoutRef.current;
    const o = getOutline(L, owner);
    if (!o || o.kind !== "polygon" || o.points.length <= (o.open ? 2 : 3)) return;
    p.onBeginEdit?.();
    p.onPreview?.(setPts(L, owner, o.points.filter((_, k) => k !== index), o.radii ? o.radii.filter((_, k) => k !== index) : undefined));
    p.onSelect(owner ? { kind: "feature", id: owner } : null);
  };

  /** Corners and lines a new or moved point can snap to: room corners and edges, wall and curtain points and lines. */
  const snapTargets = (L: Layout, skipOwner?: string): { pts: Vec[]; segs: [Vec, Vec][] } => {
    const pts: Vec[] = [], segs: [Vec, Vec][] = [];
    const add = (v: Vec[], closed: boolean) => {
      pts.push(...v);
      for (let i = 0; i < v.length - (closed ? 0 : 1); i++) segs.push([v[i], v[(i + 1) % v.length]]);
    };
    const room = L.room.vertices_m as Vec[];
    if (room?.length && skipOwner !== "") add(room, true);
    for (const f of L.room.features) {
      if ((f.type !== "wall" && f.type !== "curtain") || f.id === skipOwner) continue;
      const o = featureOutline(f);
      if (o?.kind === "polygon") add(o.points as Vec[], !o.open);
    }
    return { pts, segs };
  };
  /** Snap a point: to a nearby corner first, then onto a nearby wall or room edge, else to the 10 cm grid. */
  const magnet = (x: number, y: number, T: { pts: Vec[]; segs: [Vec, Vec][] }): { q: Vec; hit: boolean } => {
    const tol = 10 / Math.max(1e-6, ppm);
    let best: Vec | null = null, bd = tol;
    for (const c of T.pts) { const d = Math.hypot(c[0] - x, c[1] - y); if (d < bd) { bd = d; best = [c[0], c[1]]; } }
    if (best) return { q: best, hit: true };
    bd = tol * 0.8;
    for (const [a, b] of T.segs) {
      const dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy;
      if (L2 < 1e-9) continue;
      const u = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / L2));
      const px = a[0] + u * dx, py = a[1] + u * dy, d = Math.hypot(px - x, py - y);
      if (d < bd) { bd = d; best = [round(px, 3), round(py, 3)]; }
    }
    return best ? { q: best, hit: true } : { q: [x, y], hit: false };
  };
  const [snapHit, setSnapHit] = useState(false);
  /** Grid snap (10 cm, Alt = 1 cm) plus magnetism to room corners, walls and the first pen point. */
  const snapPoint = (x: number, y: number, alt: boolean): Vec => {
    const st = alt ? 0.01 : 0.1;
    const q: Vec = [round(snap(x, st), 2), round(snap(y, st), 2)];
    if (alt) return q;
    const T = snapTargets(layoutRef.current);
    if (pen.length) T.pts.unshift(pen[0]);
    const m = magnet(x, y, T);
    return m.hit ? m.q : q;
  };
  const constrain = (from: Vec, x: number, y: number): [number, number] => {
    const L = Math.hypot(x - from[0], y - from[1]);
    const a = Math.round(Math.atan2(y - from[1], x - from[0]) / (Math.PI / 4)) * (Math.PI / 4);
    return [from[0] + L * Math.cos(a), from[1] + L * Math.sin(a)];
  };
  const penPoint = (e: { clientX: number; clientY: number; shiftKey: boolean; altKey: boolean }): Vec => {
    let { x, y } = toWorld(e);
    const last = pen[pen.length - 1];
    if (e.shiftKey && last) [x, y] = constrain(last, x, y);
    else if (last && !e.altKey) {
      // lines within 4 degrees of straight across or up and down snap straight (walls are mostly square)
      const a = Math.atan2(y - last[1], x - last[0]), r = Math.round(a / (Math.PI / 2)) * (Math.PI / 2);
      if (Math.abs(a - r) < (4 * Math.PI) / 180) [x, y] = Math.abs(Math.cos(r)) > 0.5 ? [x, last[1]] : [last[0], y];
    }
    const T = snapTargets(layoutRef.current);
    if (pen.length) T.pts.unshift(pen[0]);
    const m = e.altKey ? { q: [x, y] as Vec, hit: false } : magnet(x, y, T);
    if (m.hit !== snapHit) setSnapHit(m.hit);
    if (m.hit) return m.q;
    const st = e.altKey ? 0.01 : 0.1;
    return [round(snap(x, st), 2), round(snap(y, st), 2)];
  };
  const finishPen = (pts: Vec[] = pen, closed = false) => {
    // a double-click lands its first click as a point too: drop points closer than 5 cm to the one before
    const clean = pts.filter((q, i) => i === 0 || Math.hypot(q[0] - pts[i - 1][0], q[1] - pts[i - 1][1]) > 0.05);
    if (clean.length > 3 && Math.hypot(clean[0][0] - clean[clean.length - 1][0], clean[0][1] - clean[clean.length - 1][1]) < 1e-6) clean.pop();
    setPen([]);
    setHover(null);
    if (clean.length >= 3 || (clean.length === 2 && !closed)) p.onDrawShape?.({ kind: "polygon", points: clean, radii: [] }, closed);
  };

  const startDraw = (e: React.PointerEvent) => {
    if (PEN_TOOLS.includes(tool)) {
      const q = penPoint(e);
      if (pen.length >= 3 && Math.hypot(q[0] - pen[0][0], q[1] - pen[0][1]) * ppm < 10) { finishPen(pen, true); return; }
      const last = pen[pen.length - 1];
      if (!last || Math.hypot(q[0] - last[0], q[1] - last[1]) > 1e-6) setPen([...pen, q]);
      return;
    }
    const q = snapPoint(toWorld(e).x, toWorld(e).y, e.altKey);
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    setDrag({ kind: "draw", tool: tool as "rect" | "ellipse", x0: q[0], y0: q[1], x1: q[0], y1: q[1] });
  };

  useEffect(() => {
    if (!PEN_TOOLS.includes(tool)) return;
    const key = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement).tagName;
      if (["INPUT", "TEXTAREA", "SELECT"].includes(tag)) return;
      if (e.key === "Enter") { e.preventDefault(); finishPen(); }
      else if (e.key === "Escape") { setPen([]); setHover(null); }
      else if (e.key === "Backspace" || e.key === "Delete") { e.preventDefault(); setPen((q) => q.slice(0, -1)); }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });

  const startDrag = (e: React.PointerEvent, kind: "item" | "feature", id: string, ox: number, oy: number) => {
    if (spaceRef.current || e.button === 1 || tool === "pan" || drawing) return;
    e.stopPropagation();
    p.onSelect({ kind, id });
    if (!p.editable) return;
    if (kind === "item") {
      const it = p.layout.items.find((i) => i.id === id);
      if (it && !it.properties.is_moveable) return;
    }
    const w = toWorld(e);
    (e.target as Element).setPointerCapture?.(e.pointerId);
    setDrag({ kind, id, dx: w.x - ox, dy: w.y - oy, moved: false });
  };

  // Set once per drag, so a burst of pointer events before React re-renders
  // can't open two undo steps for the same drag.
  const editBegun = useRef(false);
  useEffect(() => {
    if (!drag) { editBegun.current = false; return; }
    const beginOnce = () => {
      if (editBegun.current) return;
      editBegun.current = true;
      p.onBeginEdit?.();
      if (drag.kind !== "draw") setDrag({ ...drag, moved: true });
    };
    const move = (e: PointerEvent) => {
      const w = toWorld(e);
      if (drag.kind === "draw") {
        let [x1, y1] = snapPoint(w.x, w.y, e.altKey);
        if (e.shiftKey) {
          const s = Math.max(Math.abs(x1 - drag.x0), Math.abs(y1 - drag.y0));
          x1 = drag.x0 + Math.sign(x1 - drag.x0 || 1) * s;
          y1 = drag.y0 + Math.sign(y1 - drag.y0 || 1) * s;
        }
        if (x1 !== drag.x1 || y1 !== drag.y1) setDrag({ ...drag, x1: round(x1, 2), y1: round(y1, 2) });
        return;
      }
      if (drag.kind === "vertex" || drag.kind === "handle") {
        const L = layoutRef.current;
        if (!drag.moved) beginOnce();
        if (drag.kind === "vertex") {
          const base = outlinePts(L, drag.owner);
          if (!base) return;
          const v = base.map((q) => [q[0], q[1]] as Vec);
          const k = drag.index;
          if (!v[k]) return;
          const st = e.altKey ? 0.01 : 0.1;
          let nx = round(snap(w.x, st), 2), ny = round(snap(w.y, st), 2);
          if (!e.altKey) {
            const tol = 8 / Math.max(1e-6, ppm);
            for (const nb of [v[(k + v.length - 1) % v.length], v[(k + 1) % v.length]]) {
              if (Math.abs(w.x - nb[0]) < tol) nx = nb[0];
              if (Math.abs(w.y - nb[1]) < tol) ny = nb[1];
            }
            // a wall's end point locks onto other walls and the room outline, so walls meet cleanly
            const m = magnet(w.x, w.y, snapTargets(L, drag.owner ?? ""));
            if (m.hit) [nx, ny] = m.q;
          }
          if (v[k][0] === nx && v[k][1] === ny) return;
          v[k] = [nx, ny];
          p.onPreview?.(setPts(L, drag.owner, v));
          return;
        }
        if (drag.h === "x1" || drag.h === "x2") {
          const st = e.altKey ? 0.01 : 0.1;
          const nx = round(snap(w.x, st), 2), ny = round(snap(w.y, st), 2);
          const end = drag.h === "x1" ? { x1: nx, y1: ny } : { x2: nx, y2: ny };
          p.onPreview?.({ ...L, room: { ...L.room, features: L.room.features.map((f) => (f.id === drag.target.id ? { ...f, ...end } : f)) } });
          return;
        }
        const nb = resizeBox(drag.box, drag.h, w.x, w.y, e.altKey ? 0.01 : 0.05, e.altKey ? 1 : 15);
        if (drag.target.kind === "item") {
          p.onPreview?.({ ...L, items: L.items.map((i) => (i.id === drag.target.id ? applyItemBox(i, nb) : i)) });
        } else {
          p.onPreview?.({ ...L, room: { ...L.room, features: L.room.features.map((f) => (f.id === drag.target.id ? applyFeatureBox(f, nb, drag.h === "rot") : f)) } });
        }
        return;
      }
      const step = e.altKey ? 0.1 : 0.5;
      const nx = round(snap(w.x - drag.dx, step), 2);
      const ny = round(snap(w.y - drag.dy, step), 2);
      const L = layoutRef.current;
      if (!drag.moved) beginOnce();
      if (drag.kind === "item") {
        const it = L.items.find((i) => i.id === drag.id);
        if (!it || (it.x_m === nx && it.y_m === ny)) return;
        p.onPreview?.({ ...L, items: L.items.map((i) => (i.id === drag.id ? { ...i, x_m: nx, y_m: ny } : i)) });
      } else {
        const f = L.room.features.find((ff) => ff.id === drag.id);
        if (!f || f.type === "window_wall" || (f.x === nx && f.y === ny)) return;
        const mx = nx - (f.x ?? 0), my = ny - (f.y ?? 0);
        p.onPreview?.({
          ...L,
          room: { ...L.room, features: L.room.features.map((ff) => (ff.id === drag.id ? { ...moveFeature(ff, mx, my), x: nx, y: ny } : ff)) },
        });
      }
    };
    const up = () => {
      if (drag.kind === "draw") {
        const w = Math.abs(drag.x1 - drag.x0), h = Math.abs(drag.y1 - drag.y0);
        if (w >= 0.2 && h >= 0.2)
          p.onDrawShape?.(drag.tool === "rect"
            ? rectOutline(drag.x0, drag.y0, drag.x1, drag.y1)
            : ellipseOutline(round((drag.x0 + drag.x1) / 2, 2), round((drag.y0 + drag.y1) / 2, 2), round(w / 2, 2), round(h / 2, 2)), true);
      }
      setDrag(null);
    };
    // The gesture was interrupted (touch scroll, pen lifted out of range, alert):
    // end the drag where it is and don't create a half-drawn shape.
    const cancel = () => setDrag(null);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
    };

  }, [drag]);

  const metrics = p.result?.items ?? {};
  const showResults = p.result && ["occupancy", "acoustic", "traffic", "both", "balking", "queues"].includes(p.overlay);

  const gridLines: JSX.Element[] = [];
  for (let x = Math.ceil(bb.x0); x <= bb.x1; x++)
    gridLines.push(<line key={`gx${x}`} x1={x} y1={bb.y0} x2={x} y2={bb.y1} className={x % 5 === 0 ? "grid5" : "grid1"} />);
  for (let y = Math.ceil(bb.y0); y <= bb.y1; y++)
    gridLines.push(<line key={`gy${y}`} x1={bb.x0} y1={y} x2={bb.x1} y2={y} className={y % 5 === 0 ? "grid5" : "grid1"} />);

  const heatImgs = useMemo(() => {
    let layers: HeatLayer[] = [];
    if (p.heatLayers !== undefined) layers = p.heatLayers ?? [];
    else if (p.result) {
      const g = p.result.grid;
      const both = p.overlay === "both";
      if ((p.overlay === "acoustic" || both) && g.layers[p.period])
        layers.push({ ...g, values: g.layers[p.period], color: (v) => noiseRgb(v), opacity: both ? 0.55 : 0.8 });
      if ((p.overlay === "traffic" || both) && g.traffic?.[p.period]) {
        const top = p95(g.traffic[p.period]);
        const vals = g.traffic[p.period].map((row) => row.map((v) => (v != null && v > (both ? 0.12 : 0.04) * top ? v : null)));
        layers.push({ ...g, ...(g.traffic_grid ?? {}), values: vals, opacity: 0.75,
          color: (v) => (both ? trafficOverlayRgba(Math.sqrt(Math.min(1, v / top))) : trafficRgb(Math.sqrt(Math.min(1, v / top)))) });
      }
    }
    return layers.map(heatImage).filter((x): x is NonNullable<ReturnType<typeof heatImage>> => !!x);
  }, [p.heatLayers, p.result, p.overlay, p.period]);

  const chairLayer = useMemo(() => {
    const items = p.layout.items;
    const out: JSX.Element[] = [];
    items.forEach((it, idx) => {
      const style = seatingStyle(it);
      if (style === "none") return;
      const n = seatsNow(it, p.minute, p.chairExtra?.[idx] ?? 0);
      if (style === "benches") {
        const { width: w, depth: d } = it.dimensions_m;
        const horiz = w >= d, L = horiz ? w : d, D = horiz ? d : w;
        out.push(
          <g key={`b${it.id}`} transform={`translate(${it.x_m} ${it.y_m}) rotate(${it.rotation_deg + (horiz ? 0 : 90)})`} className="bench-seat">
            <rect x={-L / 2} y={-D / 2 - 0.5} width={L} height={0.36} rx={0.04} />
            <rect x={-L / 2} y={D / 2 + 0.14} width={L} height={0.36} rx={0.04} />
          </g>,
        );
        const base = Math.max(0, ...it.modes.map((m) => m.seat_capacity));
        const ex = p.chairExtra?.[idx] ?? 0;
        if (ex <= 0) return;
        chairsAt(it, ex, p.chairsTaken?.get(idx)).filter((k) => k >= base).map((k) => seatPlace(items, idx, k, room)).forEach(([x, y], k) => out.push(<rect key={`be${it.id}${k}`} x={x - 0.2} y={y - 0.2} width={0.4} height={0.4} rx={0.07} className="chair moved" />));
        return;
      }
      const base = Math.max(0, ...it.modes.map((m) => m.seat_capacity));
      // while playing back, a table's own chairs keep their place and pulled-up ones stand where people sit on them
      const seats = p.chairExtra ? chairsAt(it, p.chairExtra[idx] ?? 0, p.chairsTaken?.get(idx)).map((k) => ({ k, at: seatPlace(items, idx, k, room) }))
        : chairSpots(it, n).map((at, k) => ({ k, at }));
      seats.forEach(({ k, at: [x, y] }) => {
        if (!insidePoly(poly, x, y)) return;
        if (items.some((o) => o !== it && onItem(o, x, y))) return;
        const moved = k >= base;
        out.push(style === "stools"
          ? <circle key={`c${it.id}${k}`} cx={x} cy={y} r={0.17} className={`stool ${moved ? "moved" : ""}`} />
          : <rect key={`c${it.id}${k}`} x={x - 0.2} y={y - 0.2} width={0.4} height={0.4} rx={0.07}
              transform={`rotate(${it.rotation_deg} ${x} ${y})`} className={`chair ${moved ? "moved" : ""}`} />);
      });
    });
    return out;

  }, [p.layout.items, p.chairExtra, p.chairsTaken, Math.floor(p.minute / 5), room.vertices_m]);

  function renderFeature(f: Feature) {
    const sel = p.selection?.kind === "feature" && p.selection.id === f.id;
    const cls = `feature ${sel ? "selected" : ""} ${issuesByItem[f.id] ?? ""}`;
    const down = (e: React.PointerEvent) => startDrag(e, "feature", f.id, f.x ?? 0, f.y ?? 0);
    switch (f.type) {
      case "window_wall":
        return (
          <g key={f.id} className={cls} onPointerDown={(e) => { e.stopPropagation(); p.onSelect({ kind: "feature", id: f.id }); }}>
            <line x1={f.x1} y1={f.y1} x2={f.x2} y2={f.y2} className="window" />
            <title>{`${f.id} · window wall`}</title>
          </g>
        );
      case "entry_door": {
        const e0 = nearestEdge(poly, f.x!, f.y!);
        const e = f.rotation_deg != null ? { ...e0, angle: f.rotation_deg } : e0;
        if (f.swing) {
          const w = f.width_m ?? 0.9, s = f.swing;
          const hinges = f.hinge === "both" ? [[-w / 2, w / 2], [w / 2, w / 2]] : f.hinge === "end" ? [[w / 2, w]] : [[-w / 2, w]];
          return (
            <g key={f.id} className={`${cls} swing-door`} onPointerDown={down} transform={`translate(${f.x} ${f.y}) rotate(${e.angle})`}>
              <rect x={-w / 2} y={-0.12} width={w} height={0.24} className="door-hit" />
              {hinges.map(([hx, L], k) => {
                const dir = hx < 0 ? 1 : -1;
                return (
                  <g key={k}>
                    <line x1={hx} y1={0} x2={hx} y2={s * L} className="door-leaf" />
                    <path d={`M ${hx} ${s * L} A ${L} ${L} 0 0 ${(s > 0) === (dir > 0) ? 0 : 1} ${hx + dir * L} 0`} className="door-arc" />
                  </g>
                );
              })}
              <title>{`${f.label ?? f.id}${f.role === "internal" ? " · door inside the building" : f.role ? ` · ${f.role === "both" ? "entrance and exit" : f.role}` : ""}, ${w.toFixed(2)} m`}</title>
            </g>
          );
        }
        const w = f.width_m ?? 1.2;
        return (
          <g key={f.id} className={cls} onPointerDown={down} transform={`translate(${f.x} ${f.y}) rotate(${e.angle})`}>
            <rect x={-w / 2} y={-0.18} width={w} height={0.36} className={`door ${f.role ?? ""}`} />
            <text y={0.75} className="flabel" transform={`rotate(${-e.angle} 0 0.75)`}>{f.role === "entrance" ? "IN" : f.role === "exit" ? "OUT" : "DOOR"}</text>
            <title>{`${f.label ?? f.id} · ${f.role === "entrance" ? "entrance only" : f.role === "exit" ? "exit only" : "door"}, ${w} m wide`}</title>
          </g>
        );
      }
      case "food_counter": {
        const e = nearestEdge(poly, f.x!, f.y!);
        const w = f.width_m ?? 3,
          d = f.depth_m ?? 1;
        return (
          <g key={f.id} className={cls} onPointerDown={down} transform={`translate(${f.x} ${f.y}) rotate(${e.angle})`}>
            <rect x={-w / 2} y={-d / 2} width={w} height={d} className="counter" />
            <text className="flabel" transform={`rotate(${-e.angle})`} y={0.1}>{`${f.noise_db ?? 70} dB`}</text>
            <title>{`${f.id} · food / dish-return counter, ${f.noise_db ?? 70} dB while active`}</title>
          </g>
        );
      }
      case "power_outlet":
        return (
          <g key={f.id} className={cls} onPointerDown={down}>
            <circle cx={f.x} cy={f.y} r={0.22} className="outlet" />
            <line x1={f.x! - 0.06} x2={f.x! - 0.06} y1={f.y! - 0.07} y2={f.y! + 0.07} className="outlet-pin" />
            <line x1={f.x! + 0.06} x2={f.x! + 0.06} y1={f.y! - 0.07} y2={f.y! + 0.07} className="outlet-pin" />
            <title>{`${f.id} · power outlet (3 m reach)`}</title>
          </g>
        );
      case "column":
        return (
          <g key={f.id} className={cls} onPointerDown={down}>
            {f.width_m
              ? <rect x={f.x! - f.width_m / 2} y={f.y! - f.width_m / 2} width={f.width_m} height={f.width_m} className="column" />
              : <circle cx={f.x} cy={f.y} r={f.radius_m ?? 0.3} className="column" />}
            <title>{`${f.id} · structural column`}</title>
          </g>
        );
      case "food_line":
      case "dish_return": {
        const ang = f.rotation_deg ?? nearestEdge(poly, f.x!, f.y!).angle;
        const w = f.width_m ?? (f.type === "food_line" ? 4 : 3),
          d = f.depth_m ?? (f.type === "food_line" ? 1 : 0.8);
        const isFood = f.type === "food_line";
        const txt = isFood ? (f.label ?? `${f.id} · ${f.offering ?? "main"}`) : (f.label ?? "Dish return");
        const vertical = Math.abs(Math.abs(ang % 180) - 90) < 1;
        return (
          <g key={f.id} className={cls} onPointerDown={down} transform={`translate(${f.x} ${f.y}) rotate(${ang})`}>
            <rect x={-w / 2} y={-d / 2} width={w} height={d} className={isFood ? `foodline off-${f.offering ?? "main"}` : "dishreturn"} />
            <FitText text={txt} {...visibleBox(w, d, vertical ? 90 : 0)} ppm={ppm}
              transform={vertical ? `rotate(${ang > 0 ? 0 : 180})` : `rotate(${-ang})`} />
            <title>{isFood
              ? `${f.id} · food line (${f.offering ?? "main"}), ${f.service_s_per_person ?? 21} s/person, queue area ${f.queue_capacity ?? 6} people`
              : `${f.id} · tray & dish return conveyor, ${f.service_s_per_person ?? 6} s/person`}</title>
          </g>
        );
      }
      case "cashier_lane": {
        const w = f.width_m ?? 1.2,
          L = f.length_m ?? 8,
          rot = f.rotation_deg ?? 0;
        const side = f.side_station ?? true;
        const sideL = side ? Math.min(1.6, L * 0.2) : 0;
        const gap = side ? Math.min(0.8, L * 0.1) : 0;
        const cashL = Math.min(1.0, L * 0.15);
        const qL = L - sideL - gap - cashL;
        const y0 = -L / 2;
        return (
          <g key={f.id} className={cls} onPointerDown={down} transform={`translate(${f.x} ${f.y}) rotate(${rot})`}>
            <rect x={-w / 2} y={y0} width={w} height={L} className="lane" />
            {side && <rect x={-w / 2} y={y0} width={w} height={sideL} className="lane-side" />}
            <rect x={-w / 2} y={y0 + sideL + gap} width={w} height={qL} className="lane-queue" />
            <rect x={-w / 2} y={L / 2 - cashL} width={w} height={cashL} className="lane-cash" />
            {f.queue_side_deg != null && (() => {
              const d = ((f.queue_side_deg - rot) * Math.PI) / 180;
              const o = w / 2 + 0.35;
              const lx = Math.cos(d) * o, ly = Math.sin(d) * o;
              return Math.abs(lx) > Math.abs(ly)
                ? <line x1={lx} y1={y0 + 0.2} x2={lx} y2={L / 2 - 0.4} className="lane-walk" />
                : null;
            })()}
            <g transform={`rotate(${-rot})`} pointerEvents="none">
              <text className="flabel" y={L / 2 - cashL / 2 + 0.1} fontSize={0.26}>€</text>
            </g>
            <title>{`${f.label ?? f.id} · cashier lane: ${side ? "salad/pasta/fruit/yoghurt/cake station → gap → " : ""}queue (${f.queue_capacity ?? 8} people) → cashier, ${f.service_s_per_person ?? 20} s/person`}</title>
          </g>
        );
      }
      case "station": {
        const ang = f.rotation_deg ?? nearestEdge(poly, f.x!, f.y!).angle;
        const w = f.width_m ?? 1.6, d = f.depth_m ?? 0.8;
        const k = f.station_kind ?? "dessert";
        return (
          <g key={f.id} className={cls} onPointerDown={down} transform={`translate(${f.x} ${f.y}) rotate(${ang})`}>
            <rect x={-w / 2} y={-d / 2} width={w} height={d} className="station" fill={STATION_COLOR[k] ?? "#eee"} rx={0.1} />
            <FitText text={f.label ?? STATION_LABEL[k] ?? k} {...visibleBox(w, d, ang)} ppm={ppm} transform={`rotate(${-ang})`} />
            <title>{`${f.id} · self-service station: ${STATION_LABEL[k] ?? k}, ${f.service_s_per_person ?? 12} s/person`}</title>
          </g>
        );
      }
      case "elevator": {
        const w = f.width_m ?? 2, d = f.depth_m ?? 2.2;
        return (
          <g key={f.id} className={cls} onPointerDown={down} transform={`translate(${f.x} ${f.y}) rotate(${f.rotation_deg ?? 0})`}>
            <rect x={-w / 2} y={-d / 2} width={w} height={d} className="elevator" />
            <line x1={0} y1={-d / 2} x2={0} y2={d / 2} className="elevator-door" />
            <text className="flabel" y={0.12} fontSize={0.34} transform={`rotate(${-(f.rotation_deg ?? 0)})`}>LIFT</text>
            <title>{`${f.id} · ${f.label ?? "elevator"} — step-free access`}</title>
          </g>
        );
      }
      case "wall": {
        const o = featureOutline(f);
        const pts = f.vertices_m && f.vertices_m.length >= 2 ? f.vertices_m : o ? outlinePolygon(o) : [];
        const closed = !!o && !isOpen(o);
        return (
          <g key={f.id} className={`${cls} inner-wall`} onPointerDown={down}>
            <path d={svgPath(pts, closed)} className="curtain-hit" />
            <path d={svgPath(pts, closed)} className="inner-wall-line" style={{ strokeWidth: f.width_m ?? 0.15 }} />
            <title>{`${f.label ?? "Wall"} · ${(f.width_m ?? 0.15).toFixed(2)} m thick; blocks walking and about ${f.acoustic_loss_db ?? 10} dB of sound`}</title>
          </g>
        );
      }
      case "curtain": {
        const o = featureOutline(f);
        const pts = f.vertices_m && f.vertices_m.length >= 2 ? f.vertices_m : o ? outlinePolygon(o) : [];
        const closed = !!o && !isOpen(o);
        return (
          <g key={f.id} className={`${cls} curtain`} onPointerDown={down}>
            <path d={svgPath(pts, closed)} className="curtain-hit" />
            <path d={wavyPath(pts, closed)} className="curtain-line" />
            <title>{`${f.label ?? "Curtain"} · people can push through but prefer to go around; about ${f.acoustic_loss_db ?? 10} dB less sound through it`}</title>
          </g>
        );
      }
      case "zone": {
        const kind = f.zone_kind;
        const o = featureOutline(f);
        const pts = f.vertices_m && f.vertices_m.length >= 3 ? f.vertices_m : o ? outlinePolygon(o) : [];
        const tone = f.solid ? AREA_TONES.solid : kind ? AREA_TONES[kind] : AREA_TONES.floor;
        const fill = (f.solid || !kind) && f.color ? f.color : tone.fill;
        const tip = f.solid ? "solid: people walk around it" : kind === "calm" ? "calm area: quiet study, no calls"
          : kind === "loud" ? "loud area: group work, calls and talking allowed" : "floor finish only, no effect on people";
        return (
          <g key={f.id} className={`${cls} area ${f.solid ? "solid" : kind ?? "floor"}`} onPointerDown={down}>
            <path d={svgPath(pts)} className="area-shape" fill={fill} stroke={tone.stroke} />
            {f.solid && <path d={svgPath(pts)} fill="url(#hatch-solid)" pointerEvents="none" />}
            <title>{`${f.label ?? f.id} · ${tip}`}</title>
          </g>
        );
      }
      case "tray_station": {
        const w = f.width_m ?? 0.6;
        return (
          <g key={f.id} className={cls} onPointerDown={down}>
            <rect x={f.x! - w / 2} y={f.y! - w / 2} width={w} height={w} className="trays" />
            {!room.features.some((o) => o.type === "tray_station" && o.id !== f.id && Math.hypot((o.x ?? 0) - f.x!, (o.y ?? 0) - f.y!) < 0.9 && (o.x ?? 0) < f.x!) && (
              <text x={f.x} y={f.y! - w / 2 - 0.12} className="flabel" fontSize={0.24} pointerEvents="none"
                style={{ textAnchor: room.features.some((o) => o.type === "tray_station" && o.id !== f.id && Math.hypot((o.x ?? 0) - f.x!, (o.y ?? 0) - f.y!) < 0.9) ? "start" : "middle" }}>TRAYS</text>
            )}
            <title>{`${f.id} · ${f.label ?? "tray cart"} — step 1: take a tray`}</title>
          </g>
        );
      }
      case "stairs": {
        if (f.capacity_ppm) {
          const r = f.radius_m ?? (f.width_m ?? 2.8) / 2;
          const spokes = Array.from({ length: 12 }, (_, k) => (k * Math.PI) / 6);
          return (
            <g key={f.id} className={cls} onPointerDown={down} transform={`translate(${f.x} ${f.y})`}>
              <circle r={r} className="spiral-stair" />
              {spokes.map((a, k) => (
                <line key={k} x1={Math.cos(a) * r * 0.22} y1={Math.sin(a) * r * 0.22} x2={Math.cos(a) * r} y2={Math.sin(a) * r} className="spiral-step" />
              ))}
              <circle r={r * 0.22} className="spiral-core" />
              <path d={`M ${r * 0.62} ${-r * 0.1} l ${r * 0.12} ${r * 0.2} l ${r * 0.1} ${-r * 0.2}`} className="spiral-arrow" />
              <g transform={`translate(0 ${r * 0.55})`}>
                <FitText text={f.label ?? "Spiral stairs (to street)"} w={r * 1.5} h={r * 0.55} ppm={ppm} cls="flabel stair-label" />
              </g>
              <title>{`${f.label ?? "Spiral stairs"} · shared by people going up and down, about ${Math.round(f.capacity_ppm)} people per minute one way${f.rise_m ? `, ${f.rise_m} m up from the street` : ""}`}</title>
            </g>
          );
        }
        const w = f.width_m ?? 3,
          d = f.depth_m ?? 4,
          rot = f.rotation_deg ?? 0;
        const steps: JSX.Element[] = [];
        for (let k = 1; k < Math.floor(d / 0.4); k++) steps.push(<line key={k} x1={-w / 2} x2={w / 2} y1={-d / 2 + k * 0.4} y2={-d / 2 + k * 0.4} className="stair-step" />);
        const role = f.role ?? "both";

        const arrow = (sign: number) => {
          if (f.landing_x == null && f.landing_y == null) return sign > 0 ? "↑" : "↓";
          const dx = sign * ((f.landing_x ?? f.x!) - f.x!), dy = sign * ((f.landing_y ?? f.y!) - f.y!);
          return Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? "→" : "←") : dy >= 0 ? "↓" : "↑";
        };
        return (
          <g key={f.id} className={cls} onPointerDown={down} transform={`translate(${f.x} ${f.y}) rotate(${rot})`}>
            <rect x={-w / 2} y={-d / 2} width={w} height={d} className={`stairs ${role}`} />
            {steps}
            <g transform={`rotate(${-rot})`} pointerEvents="none">
              <text className="flabel stair-label" y={0.1} fontSize={0.36}>{role === "entrance" ? `IN ${arrow(1)}` : role === "exit" ? `OUT ${arrow(-1)}` : "STAIRS"}</text>
            </g>
            <title>{`${f.id} · ${f.label ?? "stairs"} (${role})`}</title>
          </g>
        );
      }
    }
  }

  /** Dark text on light fills, white on dark ones. */
  const inkFor = (css: string) => {
    const m = css.match(/\d+(\.\d+)?/g);
    if (!m) return undefined;
    const [r, g, b] = m.slice(0, 3).map(Number).map((c) => { const x = c / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.25 ? "#ffffff" : undefined;
  };
  const maxBalk = Math.max(1, ...Object.values(metrics).map((m) => m?.balk_desired ?? 0));

  function itemFill(it: Item): { fill: string; label?: string; ink?: string } {
    const m = metrics[it.id];
    const seating = it.modes.some((mm) => mm.seat_capacity > 0);
    if (p.liveDb) {
      const idx = p.layout.items.indexOf(it);
      const db = p.liveDb[idx];
      if (db == null || !seating) return { fill: "#ececec" };
      return { fill: noiseCss(db) };
    }
    if (showResults && m) {
      if (p.overlay === "occupancy") {
        const u = m[`util_${p.period}`];
        if (!seating || u == null) return { fill: "#e6e6e6" };
        const f = greens(u / 100);
        return { fill: f, label: `${Math.round(u)}%`, ink: inkFor(f) };
      }
      if (p.overlay === "acoustic") {
        const db = m[`mean_db_${p.period}`];
        if (db == null || !seating) return { fill: "#e6e6e6" };
        const f = noiseCss(db);
        return { fill: f, label: `${Math.round(db)}`, ink: inkFor(f) };
      }
      if (p.overlay === "balking") {
        const b = m.balk_desired ?? 0;
        if (!seating) return { fill: "#e6e6e6" };
        if (b < 0.05) return { fill: "#f7f6f2" };
        const f = purples(0.15 + 0.85 * Math.sqrt(b / maxBalk));
        return { fill: f, label: b >= 10 ? `${Math.round(b)}` : `${round(b, 1)}`, ink: inkFor(f) };
      }
      if (p.overlay === "queues" || p.overlay === "traffic" || p.overlay === "both") return { fill: seating ? "rgba(255,255,255,0.75)" : "#e6e6e6" };
    }
    if (it.color) return { fill: it.color };
    if (it.properties.is_call_pod) return { fill: "#d9c8ef" };
    if (it.dimensions_m.height >= 1.4) return { fill: "#5b6573" };
    if (it.properties.has_writable_surface) return { fill: "#fff4cc" };
    if (it.modes.some((mm) => mm.allowed_tasks.includes("socialize")) && !it.modes.some((mm) => mm.allowed_tasks.includes("solo_study")))
      return { fill: "#ffe3cc" };
    return { fill: "#f3e9dc" };
  }

  function softSeat(it: Item) {
    const { width: w, depth: d, height: h } = it.dimensions_m;
    const cap = Math.max(0, ...it.modes.map((m) => m.seat_capacity));
    if (it.shape === "circle" || h >= 1.4 || it.properties.is_call_pod || cap <= 0 || seatingStyle(it) !== "none" || it.decor) return null;
    if (cap === 1 && Math.max(w, d) <= 0.6) return null;
    const horiz = w >= d, L = horiz ? w : d, D = horiz ? d : w;
    const bench = (it.label || "").toLowerCase().includes("bench");
    const backSign = sofaBack(it, p.layout.items, p.layout.room);
    const back = bench ? 0 : Math.min(0.2, D * 0.25);
    const arm = bench ? 0 : Math.min(0.14, L * 0.12);
    const seatY0 = backSign < 0 ? -D / 2 + back : -D / 2;
    const seatD = D - back;
    const n = Math.max(1, cap);
    const g: JSX.Element[] = [];
    if (back) g.push(<rect key="b" x={-L / 2} y={backSign < 0 ? -D / 2 : D / 2 - back} width={L} height={back} className="seat-back" />);
    if (arm) {
      g.push(<rect key="a1" x={-L / 2} y={seatY0} width={arm} height={seatD} className="seat-back" />);
      g.push(<rect key="a2" x={L / 2 - arm} y={seatY0} width={arm} height={seatD} className="seat-back" />);
    }
    const inner = L - 2 * arm;
    for (let k = 0; k < n; k++)
      g.push(<rect key={`c${k}`} x={-L / 2 + arm + (inner * k) / n + 0.03} y={seatY0 + 0.04} width={inner / n - 0.06} height={seatD - 0.08} rx={0.06} className="seat-cushion" />);
    return <g transform={horiz ? undefined : "rotate(90)"} pointerEvents="none">{g}</g>;
  }

  function decor(it: Item) {
    const { width: w, depth: d } = it.dimensions_m;
    if (it.decor === "stage") {
      const [nx, ny] = it.modules ?? [Math.max(1, Math.round(w / 0.445)), Math.max(1, Math.round(d / 0.445))];
      const g: JSX.Element[] = [];
      for (let k = 1; k < nx; k++) g.push(<line key={`x${k}`} x1={-w / 2 + (w * k) / nx} x2={-w / 2 + (w * k) / nx} y1={-d / 2} y2={d / 2} className="stage-grid" />);
      for (let k = 1; k < ny; k++) g.push(<line key={`y${k}`} y1={-d / 2 + (d * k) / ny} y2={-d / 2 + (d * k) / ny} x1={-w / 2} x2={w / 2} className="stage-grid" />);
      if (p.onStage) {
        // drawn in the plan's coordinates, so undo the piece's own place and angle
        const P = stagePlan(it, p.onStage.audience.map((i) => p.layout.items[i]).filter(Boolean)), a = -P.front, sx = Math.sin(a) * P.screenW / 2, sy = Math.cos(a) * P.screenW / 2;
        g.push(<g key="on" transform={`rotate(${-it.rotation_deg}) translate(${-it.x_m} ${-it.y_m})`}>
          {p.onStage.kind === "talk" && <line x1={P.screen[0] - sx} y1={P.screen[1] - sy} x2={P.screen[0] + sx} y2={P.screen[1] + sy} className="stage-screen" />}
          {(p.onStage.kind === "music" ? [P.playA, P.playB] : [P.talkA]).map(([x, y], k) => <circle key={k} cx={x} cy={y} r={0.2} className="stage-person" />)}
          <text x={P.stage[0]} y={P.stage[1] + 0.09} className="stage-title">{p.onStage.title || p.onStage.kind}</text>
        </g>);
      }
      return <g pointerEvents="none">{g}</g>;
    }
    if (it.decor === "table_tennis") {
      const long = d >= w;
      return (
        <g pointerEvents="none" className="tt">
          <rect x={-w / 2 + 0.03} y={-d / 2 + 0.03} width={w - 0.06} height={d - 0.06} className="tt-edge" />
          {long ? <line x1={-w / 2} x2={w / 2} y1={0} y2={0} className="tt-net" /> : <line y1={-d / 2} y2={d / 2} x1={0} x2={0} className="tt-net" />}
          {long ? <line y1={-d / 2} y2={d / 2} x1={0} x2={0} className="tt-mid" /> : <line x1={-w / 2} x2={w / 2} y1={0} y2={0} className="tt-mid" />}
        </g>
      );
    }
    if (it.decor === "modular_chair") {
      // seen from above: the seat cushion and the 1.8 m high back wrapping two sides like an L
      const t = Math.min(w, d) * 0.16;
      return (
        <g pointerEvents="none">
          <path d={`M ${-w / 2} ${d / 2} L ${-w / 2} ${-d / 2} L ${w / 2} ${-d / 2} L ${w / 2} ${-d / 2 + t} L ${-w / 2 + t} ${-d / 2 + t} L ${-w / 2 + t} ${d / 2} Z`}
            className="mc-back" />
          {/* on a result map or with live noise colours the seat shows the value's colour, like every other seat */}
          {!showResults && !p.liveDb && <rect x={-w / 2 + t + 0.04} y={-d / 2 + t + 0.04} width={w - t - 0.08} height={d - t - 0.08} rx={0.05} className="mc-seat" />}
        </g>
      );
    }
    if (it.decor === "modular_table") {
      // a modular chair laid down, seen from above: the big L side is the desk top; the small L side stands on the
      // floor along one long edge (dark strip, the closed side); the other long side is open for the legs (chairs there)
      const long = w >= d, L = long ? w : d, S = long ? d : w, t = S * 0.16;
      const g = (
        <g pointerEvents="none">
          <rect x={-L / 2} y={-S / 2} width={L} height={S} rx={0.03} className="mc-back" />
          <rect x={-L / 2 + 0.04} y={-S / 2 + 0.04} width={L - 0.08} height={S - t - 0.04} rx={0.03} className="mc-top" />
        </g>
      );
      return long ? g : <g transform="rotate(90)">{g}</g>;
    }
    if (it.decor === "table_soccer") {
      // pitch with a halfway line and the player rods across it (rods run along the short side)
      const long = w >= d, L = long ? w : d, S = long ? d : w;
      const rods = [-0.375, -0.25, -0.125, 0, 0.125, 0.25, 0.375].filter((f) => f !== 0).map((f) => f * L * 0.95);
      const line = (k: string, a: number, cls: string) => long
        ? <line key={k} x1={a} x2={a} y1={-S / 2} y2={S / 2} className={cls} />
        : <line key={k} y1={a} y2={a} x1={-S / 2} x2={S / 2} className={cls} />;
      return (
        <g pointerEvents="none" className="tt">
          <rect x={-w / 2 + 0.05} y={-d / 2 + 0.05} width={w - 0.1} height={d - 0.1} className="tt-edge" />
          {line("half", 0, "tt-mid")}
          {rods.map((r, i) => line(`r${i}`, r, "tt-net"))}
        </g>
      );
    }
    return null;
  }

  function renderItem(it: Item) {
    const { width: w, depth: d, height: h } = it.dimensions_m;
    const sel = p.selection?.kind === "item" && p.selection.id === it.id;
    const issue = issuesByItem[it.id];
    const { fill, label, ink } = itemFill(it);
    const mode = activeMode(it, p.minute);
    const tall = h >= 1.4;
    const quiet = !!it.decor || (Math.max(w, d) <= 0.6 && (mode?.seat_capacity ?? 0) <= 1);
    const marks = quiet ? [] : [it.properties.has_power && "power", it.properties.has_writable_surface && "write"].filter(Boolean) as string[];
    const m = metrics[it.id];
    const tip = [
      `${it.label || it.id} (${it.id})`,
      `${w}×${d}×${h} m`,
      mode ? `mode @${p.minute}: ${mode.name}, ${mode.seat_capacity} seats [${mode.allowed_tasks.join(", ")}]` : "no active mode",
      m ? `util morning ${m.util_morning ?? "–"}% · lunch ${m.util_lunch ?? "–"}%` : "",
      m ? `mean dB morning ${m.mean_db_morning} · lunch ${m.mean_db_lunch} · exits ${m.noise_exits} · balks ${m.balk_desired}` : "",
    ].filter(Boolean).join("\n");
    const minSide = it.shape === "circle" ? w * 0.8 : Math.min(w, d);
    const fsRaw = Math.min(LABEL_MAX_PX / ppm, minSide * 0.36);
    let fs = fsRaw * ppm >= LABEL_MIN_PX ? fsRaw : 0;
    if (label) {
      // result values (84%, 63 dB) are what the map is for: fit them to the table's width instead
      const vb = visibleBox(w, d, it.rotation_deg);
      const fit = Math.min(LABEL_MAX_PX / ppm, minSide * 0.55, (vb.w * 0.9) / (Math.max(2, label.length) * 0.6 * 1.15));
      fs = fit * ppm >= 7.5 ? fit : 0;
    }
    return (
      <g key={it.id} transform={`translate(${it.x_m} ${it.y_m}) rotate(${it.rotation_deg})`}
        className={`item ${sel ? "selected" : ""} ${issue ?? ""} ${tall ? "tall" : ""} ${!it.properties.is_moveable ? "fixed" : ""}`}
        onPointerDown={(e) => startDrag(e, "item", it.id, it.x_m, it.y_m)}>
        {it.shape === "circle" ? (
          <circle cx={0} cy={0} r={w / 2} fill={fill} />
        ) : (
          <rect x={-w / 2} y={-d / 2} width={w} height={d} fill={fill} rx={it.properties.is_call_pod ? 0.15 : 0.04} />
        )}
        {tall && it.decor !== "modular_chair" && <rect x={-w / 2} y={-d / 2} width={w} height={d} fill="url(#hatch)" pointerEvents="none" />}
        {decor(it)}
        {softSeat(it)}
        <g transform={`rotate(${-it.rotation_deg})`} pointerEvents="none">
          {p.liveDb || fs === 0 ? null : label ? (
            <text className="ilabel strong" y={fs * 0.35} fontSize={fs * 1.15} style={ink ? { fill: ink, stroke: "none" } : undefined}>{label}</text>
          ) : (
            <>
              {mode && mode.seat_capacity > 0 && !quiet && <text className="ilabel" y={marks.length ? -fs * 0.1 : fs * 0.35} fontSize={fs}>{mode.seat_capacity}</text>}
              {marks.length > 0 && (
                <g transform={`translate(${-((marks.length - 1) * fs * 0.45)} ${mode && mode.seat_capacity > 0 ? fs * 0.62 : 0}) scale(${fs * 0.034})`} className="item-marks">
                  {marks.map((m, k) => (
                    <g key={m} transform={`translate(${k * 26} 0)`}>
                      {m === "power"
                        ? <path d="M2 -9 L-5 2 L0 2 L-2 9 L5 -2 L0 -2 Z" className="mark-power" />
                        : <path d="M-6 6 L-5 2 L3 -6 L6 -3 L-2 5 Z" className="mark-write" />}
                    </g>
                  ))}
                </g>
              )}
            </>
          )}
        </g>
        <title>{tip}</title>
      </g>
    );
  }

  const markers: JSX.Element[] = [];
  const placedPills: { x0: number; y0: number; x1: number; y1: number }[] = [];
  /** Move a label up until it no longer overlaps an earlier one. */
  const placePill = (cx: number, y: number, w: number, h: number) => {
    let top = y;
    for (let k = 0; k < 12; k++) {
      const hit = placedPills.find((r) => cx - w / 2 < r.x1 && cx + w / 2 > r.x0 && top < r.y1 && top + h > r.y0);
      if (!hit) break;
      top = hit.y0 - h - 0.06;
    }
    placedPills.push({ x0: cx - w / 2, y0: top, x1: cx + w / 2, y1: top + h });
    return top;
  };
  if (p.overlay === "queues" && p.result?.servers) {
    for (const f of room.features) {
      const m = p.result.servers[f.id];
      if (!m || f.x == null || f.y == null) continue;

      let qx = f.x,
        qy = f.y;
      if (f.type !== "cashier_lane") {
        const qg = queueGeom(f, poly);
        [qx, qy] = queueSpot(qg, 1);
      }
      const over = m.peak_queue > m.queue_capacity;
      const peak = Math.round(m.peak_queue);
      if (peak === 0) continue;
      const fsq = 11 / ppm;
      const txt = `${peak} / ${m.queue_capacity}`;
      const pw = (txt.length * 0.62 + 1.2) * fsq, ph = fsq * 1.75;
      const r = Math.min(1.4, 0.18 + 0.12 * Math.sqrt(m.peak_queue));
      markers.push(
        <g key={`q${f.id}`} className={`queue-pill ${over ? "over" : ""} ${peak === 0 ? "idle" : ""}`}>
          <circle cx={qx} cy={qy} r={r} className="queue-area" />
          {(() => {
            const top = placePill(qx, qy - r - ph - 0.05, pw, ph);
            return (
              <>
                <rect x={qx - pw / 2} y={top} width={pw} height={ph} rx={ph / 2} />
                <text x={qx} y={top + ph / 2 + fsq * 0.36} fontSize={fsq}>{txt}</text>
              </>
            );
          })()}
          <title>{`${m.label}: peak queue ${m.peak_queue} people (marked area holds ${m.queue_capacity}), mean ${m.mean_queue_lunch} at lunch, utilisation ${m.utilization_lunch_pct}%, served ${m.served_people}/day${m.minutes_over_capacity ? `, ${m.minutes_over_capacity} min over capacity` : ""}`}</title>
        </g>,
      );
    }
  }
  if (showResults && p.overlay === "acoustic")
    for (const it of p.layout.items) {
      const ex = metrics[it.id]?.noise_exits ?? 0;
      if (ex > 0.05)
        markers.push(
          <circle key={`ex${it.id}`} cx={it.x_m + 0.45} cy={it.y_m - 0.3} r={Math.min(0.32, 0.08 + 0.07 * Math.sqrt(ex))} className="exit-marker">
            <title>{`${ex} early noise exits / day (people, mean over seeds)`}</title>
          </circle>,
        );
    }
  if (showResults && p.overlay === "balking") {
    const db = p.result?.door_balks ?? 0;
    if (db > 0.05)
      for (const f of room.features.filter((ff) => ff.type === "entry_door" && ff.role !== "internal")) {
        const fsq = 11 / ppm, txt = `${round(db, 1)} at the door`;
        const pw = (txt.length * 0.56 + 1.2) * fsq, ph = fsq * 1.75;
        const cx = (f.x ?? 0) - 1.6, cy = f.y ?? 0;
        markers.push(
          <g key={`door${f.id}`} className="balk-pill">
            <rect x={cx - pw / 2} y={cy - ph / 2} width={pw} height={ph} rx={ph / 2} />
            <text x={cx} y={cy + fsq * 0.36} fontSize={fsq}>{txt}</text>
            <title>{`${db} visitors / day found no furniture allowing their task at all`}</title>
          </g>,
        );
      }
  }

  const editLayer = (() => {
    if (!canEdit) return null;
    const hs = 9 * handleScale;
    const out: JSX.Element[] = [];
    const outlineHandles = (owner?: string) => {
      const pts = outlinePts(p.layout, owner);
      if (!pts) return null;
      const open = isOpen(getOutline(p.layout, owner));
      const ccw = polyArea2(pts) > 0;
      const vsel = p.selection?.kind === "vertex" && p.selection.owner === owner ? +p.selection.id : -1;
      const word = owner ? "point" : "corner";
      if (owner) {
        const f = room.features.find((x) => x.id === owner);
        const flat = f?.vertices_m ?? outlinePolygon({ kind: "polygon", points: pts, open });
        out.push(<path key="outl" d={svgPath(pts, !open)} className="shape-guide" />);
        if (f?.type !== "curtain" && f?.type !== "wall") out.push(<path key="flat" d={svgPath(flat)} className="sel-outline" />);
      }
      pts.forEach((a, i) => {
        if (open && i === pts.length - 1) return;
        const b = pts[(i + 1) % pts.length];
        const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
        if (L * ppm > 48) {
          const nxv = (b[1] - a[1]) / (L || 1), nyv = -(b[0] - a[0]) / (L || 1);
          const o = (ccw ? 1 : -1) * 13 * handleScale;
          let ang = (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
          if (ang > 90) ang -= 180;
          if (ang < -90) ang += 180;
          out.push(
            <text key={`len${i}`} className="wall-len" style={{ fontSize: `${11 * handleScale}px` }}
              transform={`translate(${mx - nxv * o} ${my - nyv * o}) rotate(${ang})`} y={4 * handleScale}>{`${L.toFixed(2)} m`}</text>,
          );
        }
        if (L * ppm > 22)
          out.push(
            <circle key={`mid${i}`} cx={mx} cy={my} r={hs * 0.5} className="wall-mid" onPointerDown={(e) => insertVertex(e, i, owner)}>
              <title>{`Drag to add a ${word} here`}</title>
            </circle>,
          );
      });
      pts.forEach((a, i) =>
        out.push(
          <circle key={`v${i}`} cx={a[0]} cy={a[1]} r={hs * 0.7} className={`wall-vertex ${owner ? "pt" : ""} ${i === vsel ? "sel" : ""}`}
            onPointerDown={(e) => startVertex(e, i, owner)} onDoubleClick={(e) => { e.stopPropagation(); removeVertex(i, owner); }}>
            <title>{`${word[0].toUpperCase() + word.slice(1)} ${i + 1}: ${a[0].toFixed(2)}, ${a[1].toFixed(2)} m — drag to move, double-click to remove`}</title>
          </circle>,
        ),
      );
      return <g className="edit-layer">{out}</g>;
    };
    if (wallEdit) return outlineHandles();
    if (tool !== "select") return null;
    {
      const s0 = p.selection;
      const owner = s0?.kind === "vertex" ? s0.owner : s0?.kind === "feature" ? s0.id : undefined;
      const f = owner ? room.features.find((x) => x.id === owner) : undefined;
      if (f && (f.type === "zone" || f.type === "curtain" || f.type === "wall")) {
        const o = featureOutline(f);
        if (o?.kind === "polygon") return outlineHandles(owner);
      }
    }
    const sel = p.selection;
    if (!sel || sel.kind === "vertex") return null;
    let box: BoxT | null = null;
    if (sel.kind === "item") {
      const it = p.layout.items.find((i) => i.id === sel.id);
      if (it && it.properties.is_moveable) box = itemBox(it);
    } else {
      const f = room.features.find((ff) => ff.id === sel.id);
      if (f && f.type === "window_wall" && f.x1 != null) {
        const ends: [string, number, number][] = [["x1", f.x1!, f.y1!], ["x2", f.x2!, f.y2!]];
        return (
          <g className="edit-layer">
            {ends.map(([k, x, y]) => (
              <rect key={k} x={x - hs / 2} y={y - hs / 2} width={hs} height={hs} className="handle"
                onPointerDown={(e) => {
                  e.stopPropagation();
                  (e.target as Element).setPointerCapture?.(e.pointerId);
                  setDrag({ kind: "handle", target: { kind: "feature", id: f.id }, h: k, box: { cx: x, cy: y, w: 0, d: 0, ang: 0, circle: false, rotatable: false, axes: "both" }, moved: false });
                }} />
            ))}
          </g>
        );
      }
      if (f) box = featureBox(f, poly);
    }
    if (!box) return null;
    const target: Target = { kind: sel.kind, id: sel.id };
    const { w, d } = box;
    if (box.circle) {
      const b = box;
      return (
        <g className="edit-layer">
          <circle cx={b.cx} cy={b.cy} r={w / 2} className="sel-outline" />
          <circle cx={b.cx + w / 2} cy={b.cy} r={hs * 0.6} className="handle" onPointerDown={(e) => startHandle(e, target, "r", b)}>
            <title>Drag to change the size</title>
          </circle>
        </g>
      );
    }
    const b = box;
    const hids = b.axes === "w" ? ["e", "w"] : Object.keys(HANDLE_DIR);
    const rotY = -d / 2 - 26 * handleScale;
    return (
      <g className="edit-layer" transform={`translate(${b.cx} ${b.cy}) rotate(${b.ang})`}>
        <rect x={-w / 2} y={-d / 2} width={w} height={d} className="sel-outline" />
        {b.rotatable && <line x1={0} y1={-d / 2} x2={0} y2={rotY} className="rot-stem" />}
        {b.rotatable && (
          <circle cx={0} cy={rotY} r={hs * 0.6} className="handle rot" onPointerDown={(e) => startHandle(e, target, "rot", b)}>
            <title>Drag to turn (15° steps, hold Alt for free)</title>
          </circle>
        )}
        {hids.map((h) => {
          const [sx, sy] = HANDLE_DIR[h];
          return (
            <rect key={h} x={(sx * w) / 2 - hs / 2} y={(sy * d) / 2 - hs / 2} width={hs} height={hs}
              className={`handle h-${h}`} onPointerDown={(e) => startHandle(e, target, h, b)}>
              <title>Drag to resize (5 cm steps, hold Alt for 1 cm)</title>
            </rect>
          );
        })}
        <g transform={`rotate(${-b.ang})`} pointerEvents="none">
          <text className="dim-label" style={{ fontSize: `${11 * handleScale}px` }} y={(Math.abs(Math.cos((b.ang * Math.PI) / 180)) * d + Math.abs(Math.sin((b.ang * Math.PI) / 180)) * w) / 2 + 16 * handleScale}>
            {`${w.toFixed(2)} × ${d.toFixed(2)} m`}
          </text>
        </g>
      </g>
    );
  })();

  const scaleLen = NICE_LENGTHS.filter((L) => L * ppm <= 150).pop() ?? NICE_LENGTHS[0];

  const draft = (() => {
    const fs = 11 * handleScale;
    if (drag?.kind === "draw") {
      const x0 = Math.min(drag.x0, drag.x1), y0 = Math.min(drag.y0, drag.y1);
      const w = Math.abs(drag.x1 - drag.x0), h = Math.abs(drag.y1 - drag.y0);
      return (
        <g className="draft" pointerEvents="none">
          {drag.tool === "rect"
            ? <rect x={x0} y={y0} width={w} height={h} className="draft-shape" />
            : <ellipse cx={x0 + w / 2} cy={y0 + h / 2} rx={w / 2} ry={h / 2} className="draft-shape" />}
          <text x={x0 + w / 2} y={y0 + h + 16 * handleScale} className="dim-label" style={{ fontSize: `${fs}px` }}>{`${w.toFixed(2)} × ${h.toFixed(2)} m`}</text>
        </g>
      );
    }
    if (PEN_TOOLS.includes(tool) && (pen.length || hover)) {
      const pts = hover ? [...pen, hover] : pen;
      const last = pen[pen.length - 1];
      const closing = !!hover && pen.length >= 3 && Math.hypot(hover[0] - pen[0][0], hover[1] - pen[0][1]) * ppm < 10;
      return (
        <g className="draft" pointerEvents="none">
          {pts.length >= 3 && tool === "polygon" && <path d={svgPath(pts)} className="draft-fill" />}
          <polyline points={pts.map((q) => q.join(",")).join(" ")} className={`draft-line ${tool === "wall" ? "draft-wall" : ""}`}
            style={tool === "wall" ? { strokeWidth: 0.15 } : undefined} />
          {hover && snapHit && <circle cx={hover[0]} cy={hover[1]} r={8 * handleScale} className="snap-ring" />}
          {pen.map((q, i) => <circle key={i} cx={q[0]} cy={q[1]} r={(i === 0 && closing ? 6 : 4) * handleScale} className={`draft-pt ${i === 0 ? "first" : ""}`} />)}
          {hover && last && (
            <text x={(hover[0] + last[0]) / 2} y={(hover[1] + last[1]) / 2 - 8 * handleScale} className="dim-label" style={{ fontSize: `${fs}px` }}>
              {`${Math.hypot(hover[0] - last[0], hover[1] - last[1]).toFixed(2)} m`}
            </text>
          )}
          {hover && !pen.length && <circle cx={hover[0]} cy={hover[1]} r={3 * handleScale} className="draft-pt" />}
        </g>
      );
    }
    return null;
  })();

  return (
    <div className={`fp-wrap ${dropping ? "dropping" : ""}`}
      onDragOver={(e) => {
        if (!p.onDropEntry || !e.dataTransfer.types.includes(LIB_MIME)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
        if (!dropping) setDropping(true);
      }}
      onDragLeave={(e) => { if (!(e.currentTarget as Element).contains(e.relatedTarget as Node)) setDropping(false); }}
      onDrop={(e) => {
        setDropping(false);
        const id = e.dataTransfer.getData(LIB_MIME);
        if (!id || !p.onDropEntry) return;
        e.preventDefault();
        const w = toWorld(e);
        p.onDropEntry(id, w.x, w.y);
      }}>
    <svg ref={svgRef} className={`floorplan tool-${canEdit ? tool : "none"} ${wallEdit && canEdit ? "walls-mode" : ""}`} viewBox={vb.join(" ")} preserveAspectRatio="xMidYMid meet"
      style={{ aspectRatio: `${fit.w} / ${fit.h}` }} role="img"
      aria-label={`Floorplan of ${p.layout.name ?? p.layout.layout_id}: ${p.layout.items.length} furniture items${p.overlay !== "none" ? `, ${p.overlay} overlay` : ""}`}
      onPointerDown={(e) => {
        if (canEdit && drawing && e.button === 0 && !spaceRef.current) { startDraw(e); return; }
        if (e.button !== 1 && !spaceRef.current && tool !== "pan") p.onSelect(null);
        panStart(e);
      }}
      onPointerMove={(e) => {
        if (canEdit && PEN_TOOLS.includes(tool)) setHover(penPoint(e));
        panMove(e);
      }}
      onPointerLeave={() => { if (PEN_TOOLS.includes(tool)) setHover(null); }}
      onDoubleClick={() => { if (canEdit && PEN_TOOLS.includes(tool)) finishPen(); }}
      onPointerUp={panEnd} onPointerCancel={panEnd}>
      <defs>
        <pattern id="hatch" width="0.25" height="0.25" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <line x1="0" y1="0" x2="0" y2="0.25" stroke="rgba(255,255,255,0.35)" strokeWidth="0.08" />
        </pattern>
        <pattern id="hatch-solid" width="0.2" height="0.2" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <line x1="0" y1="0" x2="0" y2="0.2" stroke="rgba(60,56,52,0.22)" strokeWidth="0.03" />
        </pattern>
        {/* Heat maps stay inside the room */}
        <clipPath id={`${wallMaskId}-room`}><polygon points={poly.map((v) => v.join(",")).join(" ")} /></clipPath>
        {/* Door openings are cut out of the walls and windows (not painted over), so the heat maps show through them */}
        <mask id={wallMaskId} maskUnits="userSpaceOnUse" x={-1000} y={-1000} width={2000} height={2000}>
          <rect x={-1000} y={-1000} width={2000} height={2000} fill="white" />
          {room.features.filter((f) => f.type === "entry_door" && f.swing && f.x != null).map((f) => {
            const e0 = nearestEdge(poly, f.x!, f.y!);
            const ang = f.rotation_deg != null ? f.rotation_deg : e0.angle;
            const w = f.width_m ?? 0.9;
            return <line key={f.id} x1={-w / 2} x2={w / 2} y1={0} y2={0} stroke="black" strokeWidth={0.3}
              transform={`translate(${f.x} ${f.y}) rotate(${ang})`} />;
          })}
        </mask>
      </defs>
      <polygon points={poly.map((v) => v.join(",")).join(" ")} className="room-floor" />
      <g>{gridLines}</g>
      <g clipPath={`url(#${wallMaskId}-room)`}>
        {heatImgs.map((im, k) => (
          <image key={k} href={im.href} x={im.x0} y={im.y0} width={im.nx * im.cell} height={im.ny * im.cell}
            preserveAspectRatio="none" style={{ imageRendering: "auto" }} pointerEvents="none" />
        ))}
      </g>
      <g mask={`url(#${wallMaskId})`}>
      {room.open_edges?.length ? (() => {
        const onSeg = (q: [number, number], s: number[]) => {
          const [x1, y1, x2, y2] = s, dx = x2 - x1, dy = y2 - y1, L2 = dx * dx + dy * dy || 1;
          const t = Math.max(0, Math.min(1, ((q[0] - x1) * dx + (q[1] - y1) * dy) / L2));
          return Math.hypot(q[0] - (x1 + t * dx), q[1] - (y1 + t * dy)) < 0.012;
        };
        const walls: string[] = [], open: JSX.Element[] = [];
        let run: [number, number][] = [];
        const flush = () => { if (run.length > 1) walls.push(run.map((v) => v.join(",")).join(" ")); run = []; };
        const start = poly.findIndex((a, i) => { const b = poly[(i + 1) % poly.length]; return room.open_edges!.some((s) => onSeg(a, s) && onSeg(b, s)); });
        for (let k = 0; k < poly.length; k++) {
          const i = ((start < 0 ? 0 : start + 1) + k) % poly.length;
          const a = poly[i], b = poly[(i + 1) % poly.length];
          if (room.open_edges!.some((s) => onSeg(a, s) && onSeg(b, s))) {
            flush();
            open.push(<line key={`oe${i}`} x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} className="room-open-edge" />);
          } else {
            if (!run.length) run.push(a);
            run.push(b);
          }
        }
        flush();
        if (start < 0) return <polygon points={poly.map((v) => v.join(",")).join(" ")} className="room-wall" />;
        return <>{walls.map((w, k) => <polyline key={k} points={w} className="room-wall" />)}{open}</>;
      })() : <polygon points={poly.map((v) => v.join(",")).join(" ")} className="room-wall" />}
      </g>
      {room.features.filter((f) => f.type === "zone").map(renderFeature)}
      <g mask={`url(#${wallMaskId})`}>{room.features.filter((f) => f.type === "wall" || f.type === "window_wall").map(renderFeature)}</g>
      {room.features.filter((f) => !["power_outlet", "tray_station", "zone", "wall", "window_wall"].includes(f.type)).map(renderFeature)}
      {room.features.filter((f) => f.type === "tray_station").map(renderFeature)}
      {p.editable && !showResults && !live && (
        <g className="queue-guides" pointerEvents="none">
          {room.features.filter((f) => QUEUE_FEATURES.includes(f.type) && f.x != null).map((f) => {
            const qg = queueGeom(f, poly);
            const n = Math.min(f.queue_capacity ?? (f.type === "food_line" ? 6 : 4), 12);
            const sel = p.selection?.kind === "feature" && p.selection.id === f.id;
            const pts = Array.from({ length: n }, (_, k) => queueSpot(qg, k));
            const [ax, ay] = pts[Math.min(1, n - 1)];
            const ang = (Math.atan2(-qg.dir[1], -qg.dir[0]) * 180) / Math.PI;
            return (
              <g key={`q${f.id}`} className={`qguide ${sel ? "sel" : ""}`}>
                <polyline points={pts.map((q) => q.join(",")).join(" ")} />
                {pts.map(([x, y], k) => <circle key={k} cx={x} cy={y} r={0.17} />)}
                <path d="M 0.28 0 L -0.12 -0.18 L -0.12 0.18 Z" transform={`translate(${(pts[0][0] + ax) / 2} ${(pts[0][1] + ay) / 2}) rotate(${ang})`} />
              </g>
            );
          })}
        </g>
      )}
      <g className="chairs" pointerEvents="none">{chairLayer}</g>
      {p.layout.items.map(renderItem)}
      {!live && room.features.filter((f) => f.type === "power_outlet").map(renderFeature)}
      {markers}
      {room.features.filter((f) => f.type === "zone" && f.x != null && (f.zone_kind || f.label)
        && !(canEdit && ((p.selection?.kind === "feature" && p.selection.id === f.id) || (p.selection?.kind === "vertex" && p.selection.owner === f.id)))).map((f) => {
        const zw = f.width_m ?? (f.radius_m ? 2 * f.radius_m : 4), zd = f.depth_m ?? (f.radius_m ? 2 * f.radius_m : 4);
        const name = f.label ?? (f.zone_kind === "calm" ? "Calm area" : f.zone_kind === "loud" ? "Loud area" : "");
        if (!name) return null;
        if (!f.zone_kind)
          return (
            <g key={`zt${f.id}`} transform={`translate(${f.label_at?.[0] ?? f.x} ${f.label_at?.[1] ?? f.y})`} pointerEvents="none">
              <FitText text={name} w={zw * 0.8} h={Math.min(0.9, zd * 0.5)} ppm={ppm} cls={`area-label ${f.solid ? "solid" : "floor"}`} />
            </g>
          );
        // one line, sitting on the area's lower edge, so it doesn't cover the furniture inside
        const lh = Math.min(0.8, zd * 0.3), r = fitLabel(name, zw * 0.8, lh, ppm);
        if (!r) return null;
        const tw = Math.max(...r.lines.map((l) => [...l].length)) * CHAR_W * r.fs + r.fs * 1.6;
        const th = r.lines.length * r.fs * 1.12 + 0.16;
        const cy = f.y! + zd / 2;
        return (
          <g key={`zt${f.id}`} transform={`translate(${f.x} ${cy})`} pointerEvents="none" className="zone-tag">
            <rect x={-tw / 2} y={-th / 2} width={tw} height={th} rx={th / 2} className={`zone-pill ${f.zone_kind}`} />
            <circle cx={-tw / 2 + r.fs * 0.75} cy={0} r={r.fs * 0.22} className={`zone-dot ${f.zone_kind}`} />
            <g transform={`translate(${r.fs * 0.4} 0)`}>
              <FitText text={name} w={zw * 0.8} h={lh} ppm={ppm} cls={`zone-label ${f.zone_kind}`} />
            </g>
          </g>
        );
      })}
      {p.joinedBoxes?.map(([x0, y0, x1, y1], i) => (
        <rect key={`jb${i}`} x={x0 - 0.08} y={y0 - 0.08} width={x1 - x0 + 0.16} height={y1 - y0 + 0.16} rx={0.12}
          className="joined-tables" pointerEvents="none" />
      ))}
      {p.marks?.map((m, i) => (
        <g key={`mk${i}`} pointerEvents="none" transform={`translate(${m.x} ${m.y})`}>
          <rect x={-m.w / 2 - 0.1} y={-m.d / 2 - 0.1} width={m.w + 0.2} height={m.d + 0.2} rx={0.1}
            transform={`rotate(${m.rot})`} className={`plan-mark ${m.tone}`} />
          {m.label && <text className={`plan-mark-label ${m.tone}`} y={-Math.max(m.w, m.d) / 2 - 0.22} fontSize={0.28}>{m.label}</text>}
        </g>
      ))}
      {editLayer}
      {draft}
      {p.liveSource && <LiveDotsLayer source={p.liveSource} />}
      {p.liveDots && (
        <g className="live-people" pointerEvents="none">
          {p.liveDots.map((d) => (
            <circle key={d.k} cx={d.x} cy={d.y} r={d.r ?? 0.2} fill={d.c} className="person" />
          ))}
        </g>
      )}
    </svg>
    <div className="fp-zoom" role="group" aria-label="Zoom">
      <button type="button" aria-label="Zoom in" title="Zoom in" onClick={() => zoomCenter(1.4)}><Icon name="plus" /></button>
      <span className="fp-zoom-pct" aria-live="polite">{Math.round(zoom * 100)}%</span>
      <button type="button" aria-label="Zoom out" title="Zoom out" onClick={() => zoomCenter(1 / 1.4)}><Icon name="minus" /></button>
      <button type="button" aria-label="Fit to screen" title="Fit to screen" className="fp-fit" onClick={() => setView(null)}><Icon name="fit" /></button>
    </div>
    <div className="fp-scale" aria-label={`Scale: the bar is ${scaleLen} m long`}>
      <div className="fp-scale-bar" style={{ width: `${scaleLen * ppm}px` }} />
      <span>{scaleLen} m</span>
    </div>
    </div>
  );
}

export { rectCorners };

/** Memoised: in the live view the floor plan only re-renders when the minute changes, not every frame. */
export default memo(Floorplan);

import { useEffect, useMemo, useRef, useState } from "react";
import type { Feature, HeatLayer, Item, Layout, OverlayMode, Period, Selection, SimResult, Validation } from "../types";
import "./floorplan-view.css";
import { QUEUE_FEATURES, queueGeom, queueSpot, activeMode, bbox, chairSpots, greens, heat, heatRgb, loudness, p95, rectCorners, seatingStyle, seatsNow, trafficOverlayRgba, trafficRgb, round, snap, STATION_COLOR, STATION_LABEL } from "../util";

interface Props {
  layout: Layout;
  selection: Selection;
  onSelect: (s: Selection) => void;
  onBeginEdit?: () => void;
  onPreview?: (l: Layout) => void;
  editable: boolean;
  wallEdit?: boolean;
  overlay: OverlayMode;
  period: Period;
  validation: Validation | null;
  result: SimResult | null;
  minute: number;

  liveDots?: { k: string; x: number; y: number; c: string; r?: number; tip?: string }[];
  liveDb?: number[] | null;

  heatLayers?: HeatLayer[] | null;

  chairExtra?: number[] | null;
  joinedBoxes?: [number, number, number, number][] | null;
}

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
  {
    const canvas = document.createElement("canvas");
    canvas.width = layer.nx;
    canvas.height = layer.ny;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    const img = ctx.createImageData(layer.nx, layer.ny);
    const a = Math.round(255 * (layer.opacity ?? 0.72));
    for (let j = 0; j < layer.ny; j++)
      for (let i = 0; i < layer.nx; i++) {
        const v = layer.values[j]?.[i];
        if (v == null) continue;
        const c = layer.color(v);
        img.data.set([c[0], c[1], c[2], c.length > 3 ? Math.round(255 * (c as number[])[3]) : a], (j * layer.nx + i) * 4);
      }
    ctx.putImageData(img, 0, 0);
    return { href: canvas.toDataURL(), ...layer };
  }
}

const DB_MIN = 45;
const DB_MAX = 75;

type BoxT = { cx: number; cy: number; w: number; d: number; ang: number; circle: boolean; rotatable: boolean; axes: "both" | "w" };
type Target = { kind: "item" | "feature"; id: string };
type Drag =
  | { kind: "item" | "feature"; id: string; dx: number; dy: number; moved: boolean }
  | { kind: "handle"; target: Target; h: string; box: BoxT; moved: boolean }
  | { kind: "vertex"; index: number; moved: boolean }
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
    case "zone":
      if (f.radius_m) return { ...base, w: 2 * f.radius_m, d: 2 * f.radius_m, ang: 0, circle: true, rotatable: false };
      return { ...base, w: f.width_m ?? 4, d: f.depth_m ?? 4, ang: 0, rotatable: false };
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
      return b.circle ? { ...f, x, y, radius_m: round(w / 2, 2) } : { ...f, x, y, width_m: w, depth_m: d, radius_m: undefined };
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

function useEgressImage(validation: Validation | null) {
  return useMemo(() => {
    const g = validation?.egress?.grid;
    if (!g) return null;
    const canvas = document.createElement("canvas");
    canvas.width = g.nx;
    canvas.height = g.ny;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    const img = ctx.createImageData(g.nx, g.ny);
    for (let j = 0; j < g.ny; j++) {
      const row = g.rows[j];
      for (let i = 0; i < g.nx; i++) {
        const k = (j * g.nx + i) * 4;
        const c = row.charCodeAt(i) - 48;
        if (c === 2) {
          img.data.set([34, 160, 90, 150], k);
        } else if (c === 1) {
          img.data.set([245, 166, 35, 90], k);
        }
      }
    }
    ctx.putImageData(img, 0, 0);
    return { href: canvas.toDataURL(), ...g };
  }, [validation]);
}

export default function Floorplan(p: Props) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [drag, setDrag] = useState<Drag>(null);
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
  if (!p.wallEdit) fitRef.current = fit;
  useEffect(() => { if (!p.wallEdit) setView(null); }, [fitKey]);
  useEffect(() => { setView(null); }, [p.layout.layout_id]);
  useEffect(() => { if (p.wallEdit && !view) setView(fitRef.current); }, [p.wallEdit]);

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

  const egressImg = useEgressImage(p.overlay === "egress" ? p.validation : null);

  const toWorld = (e: { clientX: number; clientY: number }) => {
    const svg = svgRef.current!;
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const w = pt.matrixTransform(svg.getScreenCTM()!.inverse());
    return { x: w.x, y: w.y };
  };

  const canEdit = p.editable && !p.liveDots && !p.result;
  const handleScale = 1 / Math.max(1e-6, ppm);

  const startHandle = (e: React.PointerEvent, target: Target, h: string, box: BoxT) => {
    if (spaceRef.current || e.button === 1) return;
    e.stopPropagation();
    (e.target as Element).setPointerCapture?.(e.pointerId);
    setDrag({ kind: "handle", target, h, box, moved: false });
  };

  const setVertices = (L: Layout, v: [number, number][]) =>
    ({ ...L, room: { ...L.room, shape: "custom_polygon" as const, vertices_m: v } });

  const startVertex = (e: React.PointerEvent, index: number) => {
    if (spaceRef.current || e.button === 1) return;
    e.stopPropagation();
    p.onSelect({ kind: "vertex", id: String(index) });
    (e.target as Element).setPointerCapture?.(e.pointerId);
    setDrag({ kind: "vertex", index, moved: false });
  };

  const insertVertex = (e: React.PointerEvent, after: number) => {
    if (spaceRef.current || e.button === 1) return;
    e.stopPropagation();
    const L = layoutRef.current;
    const v = L.room.vertices_m as [number, number][];
    const a = v[after], b = v[(after + 1) % v.length];
    const mid: [number, number] = [round((a[0] + b[0]) / 2, 2), round((a[1] + b[1]) / 2, 2)];
    p.onBeginEdit?.();
    p.onPreview?.(setVertices(L, [...v.slice(0, after + 1), mid, ...v.slice(after + 1)]));
    p.onSelect({ kind: "vertex", id: String(after + 1) });
    (e.target as Element).setPointerCapture?.(e.pointerId);
    setDrag({ kind: "vertex", index: after + 1, moved: true });
  };

  const removeVertex = (index: number) => {
    const L = layoutRef.current;
    const v = L.room.vertices_m as [number, number][];
    if (v.length <= 3) return;
    p.onBeginEdit?.();
    p.onPreview?.(setVertices(L, v.filter((_, k) => k !== index)));
    p.onSelect(null);
  };

  const startDrag = (e: React.PointerEvent, kind: "item" | "feature", id: string, ox: number, oy: number) => {
    if (spaceRef.current || e.button === 1) return;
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

  useEffect(() => {
    if (!drag) return;
    const move = (e: PointerEvent) => {
      const w = toWorld(e);
      if (drag.kind === "vertex" || drag.kind === "handle") {
        const L = layoutRef.current;
        if (!drag.moved) {
          p.onBeginEdit?.();
          setDrag({ ...drag, moved: true });
        }
        if (drag.kind === "vertex") {
          const v = (L.room.vertices_m as [number, number][]).map((q) => [q[0], q[1]] as [number, number]);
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
          }
          if (v[k][0] === nx && v[k][1] === ny) return;
          v[k] = [nx, ny];
          p.onPreview?.(setVertices(L, v));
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
      if (!drag.moved) {
        p.onBeginEdit?.();
        setDrag({ ...drag, moved: true });
      }
      if (drag.kind === "item") {
        const it = L.items.find((i) => i.id === drag.id);
        if (!it || (it.x_m === nx && it.y_m === ny)) return;
        p.onPreview?.({ ...L, items: L.items.map((i) => (i.id === drag.id ? { ...i, x_m: nx, y_m: ny } : i)) });
      } else {
        const f = L.room.features.find((ff) => ff.id === drag.id);
        if (!f || f.type === "window_wall" || (f.x === nx && f.y === ny)) return;
        const mx = nx - (f.x ?? 0), my = ny - (f.y ?? 0);
        const moved = (ff: Feature): Feature => ({
          ...ff, x: nx, y: ny,
          ...(ff.type === "stairs" && ff.landing_x != null ? { landing_x: round(ff.landing_x + mx, 2) } : {}),
          ...(ff.type === "stairs" && ff.landing_y != null ? { landing_y: round(ff.landing_y + my, 2) } : {}),
        });
        p.onPreview?.({
          ...L,
          room: { ...L.room, features: L.room.features.map((ff) => (ff.id === drag.id ? moved(ff) : ff)) },
        });
      }
    };
    const up = () => setDrag(null);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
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
        layers.push({ ...g, values: g.layers[p.period], color: (v) => heatRgb((v - DB_MIN) / (DB_MAX - DB_MIN)), opacity: both ? 0.5 : 0.72 });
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
        if (n <= base) return;

        const ends = chairSpots({ ...it, dimensions_m: { ...it.dimensions_m, width: horiz ? w : 0.01, depth: horiz ? 0.01 : d } }, 2);
        ends.slice(0, n - base).forEach(([x, y], k) => out.push(<rect key={`be${it.id}${k}`} x={x - 0.2} y={y - 0.2} width={0.4} height={0.4} rx={0.07} className="chair moved" />));
        return;
      }
      const base = Math.max(0, ...it.modes.map((m) => m.seat_capacity));
      chairSpots(it, n).forEach(([x, y], k) => {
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

  }, [p.layout.items, p.chairExtra, Math.floor(p.minute / 5), room.vertices_m]);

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
        const e = nearestEdge(poly, f.x!, f.y!);
        const w = f.width_m ?? 1.2;
        return (
          <g key={f.id} className={cls} onPointerDown={down} transform={`translate(${f.x} ${f.y}) rotate(${e.angle})`}>
            <rect x={-w / 2} y={-0.18} width={w} height={0.36} className="door" />
            <text y={0.75} className="flabel" transform={`rotate(${-e.angle} 0 0.75)`}>DOOR</text>
            <title>{`${f.id} · entry door ${w} m`}</title>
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
            <text x={f.x} y={(f.y ?? 0) + 0.09} className="outlet-icon">⚡</text>
            <title>{`${f.id} · power outlet (3 m reach)`}</title>
          </g>
        );
      case "column":
        return (
          <g key={f.id} className={cls} onPointerDown={down}>
            <circle cx={f.x} cy={f.y} r={f.radius_m ?? 0.3} className="column" />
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
            <text className="flabel" y={0.12} fontSize={0.34} transform={`rotate(${-(f.rotation_deg ?? 0)})`}>LIFT ⇅</text>
            <title>{`${f.id} · ${f.label ?? "elevator"} — step-free access (not used for fire egress)`}</title>
          </g>
        );
      }
      case "zone": {
        const r = f.radius_m;
        const kind = f.zone_kind;
        const zw = r ? 2 * r : f.width_m ?? 4, zd = r ? 2 * r : f.depth_m ?? 4;
        const name = kind === "calm" ? `🌿 ${f.label ?? "Calm area"}` : kind === "loud" ? `🔊 ${f.label ?? "Loud area"}` : "";
        const tip = kind === "calm" ? "Calm area: quiet study, no calls" : kind === "loud" ? "Loud area: group work, calls and talking allowed"
          : "floor finish only, no effect on simulation";
        return (
          <g key={f.id} className={cls} onPointerDown={down}>
            {r ? <circle cx={f.x} cy={f.y} r={r} className={`zone ${kind ?? ""}`} />
              : <rect x={f.x! - zw / 2} y={f.y! - zd / 2} width={zw} height={zd} className={`zone ${kind ?? ""}`} rx={kind ? 0.25 : 0} />}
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
            <title>{`${f.id} · ${f.label ?? "stairs"} (${role}) — egress target`}</title>
          </g>
        );
      }
    }
  }

  function itemFill(it: Item): { fill: string; label?: string } {
    const m = metrics[it.id];
    const seating = it.modes.some((mm) => mm.seat_capacity > 0);
    if (p.liveDb) {
      const idx = p.layout.items.indexOf(it);
      const db = p.liveDb[idx];
      if (db == null || !seating) return { fill: "#ececec" };
      return { fill: loudness((db - 50) / 22) };
    }
    if (showResults && m) {
      if (p.overlay === "occupancy") {
        const u = m[`util_${p.period}`];
        if (!seating || u == null) return { fill: "#e6e6e6" };
        return { fill: greens(u / 100), label: `${Math.round(u)}%` };
      }
      if (p.overlay === "acoustic") {
        const db = m[`mean_db_${p.period}`];
        return { fill: "rgba(255,255,255,0.55)", label: db != null ? `${db}` : undefined };
      }
      if (p.overlay === "balking" || p.overlay === "queues" || p.overlay === "traffic" || p.overlay === "both") return { fill: seating ? "rgba(255,255,255,0.75)" : "#e6e6e6" };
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
    if (it.shape === "circle" || h >= 1.4 || it.properties.is_call_pod || cap <= 0 || seatingStyle(it) !== "none") return null;
    const horiz = w >= d, L = horiz ? w : d, D = horiz ? d : w;
    const bench = (it.label || "").toLowerCase().includes("bench");
    const t = (it.rotation_deg * Math.PI) / 180;
    const nrm = horiz ? [-Math.sin(t), Math.cos(t)] : [Math.cos(t), Math.sin(t)];
    const pa: [number, number] = [it.x_m - nrm[0] * D / 2, it.y_m - nrm[1] * D / 2];
    const pb: [number, number] = [it.x_m + nrm[0] * D / 2, it.y_m + nrm[1] * D / 2];
    const backSign = distToRoomEdge(pa) <= distToRoomEdge(pb) ? -1 : 1;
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

  function distToRoomEdge(pt: [number, number]) {
    const poly = p.layout.room.vertices_m;
    let best = Infinity;
    for (let i = 0; i < poly.length; i++) {
      const [x1, y1] = poly[i], [x2, y2] = poly[(i + 1) % poly.length];
      const dx = x2 - x1, dy = y2 - y1, L2 = dx * dx + dy * dy || 1;
      const u = Math.max(0, Math.min(1, ((pt[0] - x1) * dx + (pt[1] - y1) * dy) / L2));
      best = Math.min(best, Math.hypot(pt[0] - (x1 + u * dx), pt[1] - (y1 + u * dy)));
    }
    return best;
  }

  function renderItem(it: Item) {
    const { width: w, depth: d, height: h } = it.dimensions_m;
    const sel = p.selection?.kind === "item" && p.selection.id === it.id;
    const issue = issuesByItem[it.id];
    const { fill, label } = itemFill(it);
    const mode = activeMode(it, p.minute);
    const tall = h >= 1.4;
    const icons = `${it.properties.has_power ? "⚡" : ""}${it.properties.has_writable_surface ? "✎" : ""}${it.properties.circular_repo_item ? "♻" : ""}`;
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
    const fs = fsRaw * ppm >= LABEL_MIN_PX ? fsRaw : 0;
    return (
      <g key={it.id} transform={`translate(${it.x_m} ${it.y_m}) rotate(${it.rotation_deg})`}
        className={`item ${sel ? "selected" : ""} ${issue ?? ""} ${tall ? "tall" : ""} ${!it.properties.is_moveable ? "fixed" : ""}`}
        onPointerDown={(e) => startDrag(e, "item", it.id, it.x_m, it.y_m)}>
        {it.shape === "circle" ? (
          <circle cx={0} cy={0} r={w / 2} fill={fill} />
        ) : (
          <rect x={-w / 2} y={-d / 2} width={w} height={d} fill={fill} rx={it.properties.is_call_pod ? 0.15 : 0.04} />
        )}
        {tall && <rect x={-w / 2} y={-d / 2} width={w} height={d} fill="url(#hatch)" pointerEvents="none" />}
        {softSeat(it)}
        <g transform={`rotate(${-it.rotation_deg})`} pointerEvents="none">
          {p.liveDb || fs === 0 ? null : label ? (
            <text className="ilabel strong" y={fs * 0.35} fontSize={fs * 1.15}>{label}</text>
          ) : (
            <>
              {mode && mode.seat_capacity > 0 && <text className="ilabel" y={icons ? -fs * 0.1 : fs * 0.35} fontSize={fs}>{mode.seat_capacity}</text>}
              {icons && <text className="ilabel icons" y={mode && mode.seat_capacity > 0 ? fs * 0.95 : fs * 0.35} fontSize={fs * 0.8}>{icons}</text>}
            </>
          )}
        </g>
        <title>{tip}</title>
      </g>
    );
  }

  const markers: JSX.Element[] = [];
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
      const r = Math.min(1.6, 0.25 + 0.14 * Math.sqrt(m.peak_queue));
      markers.push(
        <g key={`q${f.id}`}>
          <circle cx={qx} cy={qy} r={r} fill={heat(m.utilization_lunch_pct / 100)} className={`queue-marker ${over ? "over" : ""}`} />
          <text x={qx} y={qy + 0.11} className="ilabel strong" fontSize={0.3}>{`${Math.round(m.peak_queue)}/${m.queue_capacity}`}</text>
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
          <circle key={`ex${it.id}`} cx={it.x_m + 0.45} cy={it.y_m - 0.3} r={Math.min(0.55, 0.1 + 0.11 * Math.sqrt(ex))} className="exit-marker">
            <title>{`${ex} early noise exits / day (people, mean over seeds)`}</title>
          </circle>,
        );
    }
  if (showResults && p.overlay === "balking") {
    for (const it of p.layout.items) {
      const b = metrics[it.id]?.balk_desired ?? 0;
      if (b > 0.05)
        markers.push(
          <g key={`bk${it.id}`}>
            <circle cx={it.x_m} cy={it.y_m} r={Math.min(0.75, 0.2 + 0.15 * Math.sqrt(b))} className="balk-marker" />
            <text x={it.x_m} y={it.y_m + 0.1} className="ilabel strong white" fontSize={0.28}>{round(b, 1)}</text>
            <title>{`${b} unserved visitors / day wanted this seat (mean over seeds)`}</title>
          </g>,
        );
    }
    const db = p.result?.door_balks ?? 0;
    if (db > 0.05)
      for (const f of room.features.filter((ff) => ff.type === "entry_door"))
        markers.push(
          <g key={`door${f.id}`}>
            <circle cx={(f.x ?? 0) + 0.9} cy={f.y} r={0.25 + 0.25 * Math.sqrt(db)} className="balk-marker" />
            <text x={(f.x ?? 0) + 0.9} y={(f.y ?? 0) + 0.1} className="ilabel strong white" fontSize={0.28}>{round(db, 1)}</text>
            <title>{`${db} visitors / day found no furniture allowing their task at all`}</title>
          </g>,
        );
  }

  const editLayer = (() => {
    if (!canEdit) return null;
    const hs = 9 * handleScale;
    const out: JSX.Element[] = [];
    if (p.wallEdit) {
      const ccw = polyArea2(poly) > 0;
      const vsel = p.selection?.kind === "vertex" ? +p.selection.id : -1;
      poly.forEach((a, i) => {
        const b = poly[(i + 1) % poly.length];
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
            <circle key={`mid${i}`} cx={mx} cy={my} r={hs * 0.5} className="wall-mid" onPointerDown={(e) => insertVertex(e, i)}>
              <title>Drag to add a corner here</title>
            </circle>,
          );
      });
      poly.forEach((a, i) =>
        out.push(
          <circle key={`v${i}`} cx={a[0]} cy={a[1]} r={hs * 0.7} className={`wall-vertex ${i === vsel ? "sel" : ""}`}
            onPointerDown={(e) => startVertex(e, i)} onDoubleClick={(e) => { e.stopPropagation(); removeVertex(i); }}>
            <title>{`Corner ${i + 1}: ${a[0].toFixed(2)}, ${a[1].toFixed(2)} m — drag to move, double-click to remove`}</title>
          </circle>,
        ),
      );
      return <g className="edit-layer">{out}</g>;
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
  return (
    <div className="fp-wrap">
    <svg ref={svgRef} className={`floorplan ${p.wallEdit && canEdit ? "walls-mode" : ""}`} viewBox={vb.join(" ")} preserveAspectRatio="xMidYMid meet"
      style={{ aspectRatio: `${fit.w} / ${fit.h}` }} role="img"
      aria-label={`Floorplan of ${p.layout.name ?? p.layout.layout_id}: ${p.layout.items.length} furniture items${p.overlay !== "none" ? `, ${p.overlay} overlay` : ""}`}
      onPointerDown={(e) => { if (e.button !== 1 && !spaceRef.current) p.onSelect(null); panStart(e); }}
      onPointerMove={panMove} onPointerUp={panEnd} onPointerCancel={panEnd}>
      <defs>
        <pattern id="hatch" width="0.25" height="0.25" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <line x1="0" y1="0" x2="0" y2="0.25" stroke="rgba(255,255,255,0.35)" strokeWidth="0.08" />
        </pattern>
      </defs>
      <polygon points={poly.map((v) => v.join(",")).join(" ")} className="room-floor" />
      <g>{gridLines}</g>
      {heatImgs.map((im, k) => (
        <image key={k} href={im.href} x={im.x0} y={im.y0} width={im.nx * im.cell} height={im.ny * im.cell}
          preserveAspectRatio="none" style={{ imageRendering: "auto" }} pointerEvents="none" />
      ))}
      {egressImg && (
        <image href={egressImg.href} x={egressImg.x0} y={egressImg.y0} width={egressImg.nx * egressImg.cell}
          height={egressImg.ny * egressImg.cell} preserveAspectRatio="none" style={{ imageRendering: "pixelated" }} pointerEvents="none" />
      )}
      <polygon points={poly.map((v) => v.join(",")).join(" ")} className="room-wall" />
      {room.features.filter((f) => f.type === "zone").map(renderFeature)}
      {room.features.filter((f) => !["power_outlet", "tray_station", "zone"].includes(f.type)).map(renderFeature)}
      {room.features.filter((f) => f.type === "tray_station").map(renderFeature)}
      {p.editable && !showResults && !p.liveDots && (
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
      {!p.liveDots && room.features.filter((f) => f.type === "power_outlet").map(renderFeature)}
      {markers}
      {room.features.filter((f) => f.type === "zone" && f.zone_kind && f.x != null).map((f) => {
        const zw = f.radius_m ? 2 * f.radius_m : f.width_m ?? 4, zd = f.radius_m ? 2 * f.radius_m : f.depth_m ?? 4;
        const name = `${f.zone_kind === "calm" ? "🌿" : "🔊"} ${f.label ?? (f.zone_kind === "calm" ? "Calm area" : "Loud area")}`;
        const r = fitLabel(name, zw * 0.85, Math.min(1.2, zd * 0.4), ppm);
        if (!r) return null;
        const tw = Math.max(...r.lines.map((l) => [...l].length)) * CHAR_W * r.fs + 0.3;
        const th = r.lines.length * r.fs * 1.12 + 0.18;
        const cy = f.y! - zd / 2 + th / 2 + 0.12;
        return (
          <g key={`zt${f.id}`} transform={`translate(${f.x} ${cy})`} pointerEvents="none" className="zone-tag">
            <rect x={-tw / 2} y={-th / 2} width={tw} height={th} rx={th / 2} className={`zone-pill ${f.zone_kind}`} />
            <FitText text={name} w={zw * 0.85} h={Math.min(1.2, zd * 0.4)} ppm={ppm} cls={`zone-label ${f.zone_kind}`} />
          </g>
        );
      })}
      {p.joinedBoxes?.map(([x0, y0, x1, y1], i) => (
        <rect key={`jb${i}`} x={x0 - 0.08} y={y0 - 0.08} width={x1 - x0 + 0.16} height={y1 - y0 + 0.16} rx={0.12}
          className="joined-tables" pointerEvents="none" />
      ))}
      {editLayer}
      {p.liveDots && (
        <g className="live-people" pointerEvents="none">
          {p.liveDots.map((d) => (
            <circle key={d.k} cx={d.x} cy={d.y} r={d.r ?? 0.2} fill={d.c} className="person" />
          ))}
        </g>
      )}
    </svg>
    <div className="fp-zoom" role="group" aria-label="Zoom">
      <button type="button" aria-label="Zoom in" onClick={() => zoomCenter(1.4)}>+</button>
      <span className="fp-zoom-pct" aria-live="polite">{Math.round(zoom * 100)}%</span>
      <button type="button" aria-label="Zoom out" onClick={() => zoomCenter(1 / 1.4)}>−</button>
      <button type="button" aria-label="Fit to screen" className="fp-fit" onClick={() => setView(null)}>Fit</button>
    </div>
    <div className="fp-scale" aria-label={`Scale: the bar is ${scaleLen} m long`}>
      <div className="fp-scale-bar" style={{ width: `${scaleLen * ppm}px` }} />
      <span>{scaleLen} m</span>
    </div>
    </div>
  );
}

export { rectCorners };

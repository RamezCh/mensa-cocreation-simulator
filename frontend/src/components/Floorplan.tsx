import { useEffect, useMemo, useRef, useState } from "react";
import type { Feature, HeatLayer, Item, Layout, OverlayMode, Period, Selection, SimResult, Validation } from "../types";
import { QUEUE_FEATURES, queueGeom, queueSpot, activeMode, bbox, chairSpots, greens, heat, heatRgb, loudness, p95, rectCorners, seatingStyle, seatsNow, trafficOverlayRgba, trafficRgb, round, snap, STATION_COLOR, STATION_LABEL } from "../util";

interface Props {
  layout: Layout;
  selection: Selection;
  onSelect: (s: Selection) => void;
  onBeginEdit?: () => void;
  onPreview?: (l: Layout) => void;
  editable: boolean;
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

type Drag = { kind: "item" | "feature"; id: string; dx: number; dy: number; moved: boolean } | null;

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
  const pad = 1.2;
  const vb = [bb.x0 - pad, bb.y0 - pad, bb.x1 - bb.x0 + 2 * pad, bb.y1 - bb.y0 + 2 * pad];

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

  const startDrag = (e: React.PointerEvent, kind: "item" | "feature", id: string, ox: number, oy: number) => {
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
        p.onPreview?.({
          ...L,
          room: { ...L.room, features: L.room.features.map((ff) => (ff.id === drag.id ? { ...ff, x: nx, y: ny } : ff)) },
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
            <text className="flabel" transform={vertical ? `rotate(${ang > 0 ? 0 : 180})` : `rotate(${-ang})`} y={0.1}
              fontSize={Math.min(0.32, d * 0.4, (w * 1.6) / Math.max(4, txt.length))}>{txt}</text>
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
            <text className="flabel" transform={`rotate(${-ang})`} y={0.09} fontSize={Math.min(0.26, w * 0.17)}>{f.label ?? STATION_LABEL[k]}</text>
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
        return (
          <g key={f.id} className={cls} onPointerDown={down}>
            {r ? <circle cx={f.x} cy={f.y} r={r} className="zone" />
              : <rect x={f.x! - (f.width_m ?? 4) / 2} y={f.y! - (f.depth_m ?? 4) / 2} width={f.width_m ?? 4} height={f.depth_m ?? 4} className="zone" />}
            <title>{`${f.id} · ${f.label ?? "zone"} (floor finish only, no effect on simulation)`}</title>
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
    const fs = Math.max(0.16, Math.min(0.32, minSide * 0.32));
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
          {p.liveDb ? null : label ? (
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

  return (
    <svg ref={svgRef} className="floorplan" viewBox={vb.join(" ")} preserveAspectRatio="xMidYMid meet"
      style={{ aspectRatio: `${vb[2]} / ${vb[3]}` }} role="img"
      aria-label={`Floorplan of ${p.layout.name ?? p.layout.layout_id}: ${p.layout.items.length} furniture items${p.overlay !== "none" ? `, ${p.overlay} overlay` : ""}`}
      onPointerDown={() => p.onSelect(null)}>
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
      {p.joinedBoxes?.map(([x0, y0, x1, y1], i) => (
        <rect key={`jb${i}`} x={x0 - 0.08} y={y0 - 0.08} width={x1 - x0 + 0.16} height={y1 - y0 + 0.16} rx={0.12}
          className="joined-tables" pointerEvents="none" />
      ))}
      {p.liveDots && (
        <g className="live-people" pointerEvents="none">
          {p.liveDots.map((d) => (
            <circle key={d.k} cx={d.x} cy={d.y} r={d.r ?? 0.2} fill={d.c} className="person" />
          ))}
        </g>
      )}
      <g transform={`translate(${bb.x0} ${bb.y1 + 0.75})`} className="scalebar">
        <line x1={0} y1={0} x2={5} y2={0} />
        <line x1={0} y1={-0.12} x2={0} y2={0.12} />
        <line x1={5} y1={-0.12} x2={5} y2={0.12} />
        <text x={2.5} y={-0.18}>5 m</text>
      </g>
    </svg>
  );
}

export { rectCorners };

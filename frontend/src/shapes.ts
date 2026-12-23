import type { Feature, Layout, Room, Vec } from "./types";

/**
 * Editable outline of a drawn shape. The simulation only ever sees the flattened polygon
 * (`vertices_m`); the outline is what the editor keeps so that corners stay adjustable.
 */
export type Outline =
  | { kind: "polygon"; points: Vec[]; radii?: number[]; open?: boolean }
  | { kind: "ellipse"; cx: number; cy: number; rx: number; ry: number };

const r3 = (v: number) => Math.round(v * 1000) / 1000;
const r2 = (v: number) => Math.round(v * 100) / 100;

const ARC_STEP = Math.PI / 12;
const ELLIPSE_SEGMENTS = 40;

/** Largest radius a corner can take before its arc would run past half of an adjacent wall. */
export function maxCornerRadius(points: Vec[], i: number): number {
  const n = points.length;
  const P = points[i], A = points[(i + n - 1) % n], B = points[(i + 1) % n];
  const la = Math.hypot(A[0] - P[0], A[1] - P[1]), lb = Math.hypot(B[0] - P[0], B[1] - P[1]);
  if (la < 1e-6 || lb < 1e-6) return 0;
  const cos = ((A[0] - P[0]) * (B[0] - P[0]) + (A[1] - P[1]) * (B[1] - P[1])) / (la * lb);
  const theta = Math.acos(Math.max(-1, Math.min(1, cos)));
  if (theta > Math.PI - 1e-3 || theta < 1e-3) return 0;
  return (Math.min(la, lb) / 2) * Math.tan(theta / 2);
}

function filletCorner(points: Vec[], i: number, r: number): Vec[] {
  const n = points.length;
  const P = points[i], A = points[(i + n - 1) % n], B = points[(i + 1) % n];
  const la = Math.hypot(A[0] - P[0], A[1] - P[1]), lb = Math.hypot(B[0] - P[0], B[1] - P[1]);
  if (r <= 0 || la < 1e-6 || lb < 1e-6) return [P];
  const u: Vec = [(A[0] - P[0]) / la, (A[1] - P[1]) / la];
  const v: Vec = [(B[0] - P[0]) / lb, (B[1] - P[1]) / lb];
  const theta = Math.acos(Math.max(-1, Math.min(1, u[0] * v[0] + u[1] * v[1])));
  if (theta > Math.PI - 1e-3 || theta < 1e-3) return [P];
  const rr = Math.min(r, maxCornerRadius(points, i));
  if (rr <= 1e-3) return [P];
  const t = rr / Math.tan(theta / 2);
  const T1: Vec = [P[0] + u[0] * t, P[1] + u[1] * t];
  const T2: Vec = [P[0] + v[0] * t, P[1] + v[1] * t];
  const bl = Math.hypot(u[0] + v[0], u[1] + v[1]) || 1;
  const bis: Vec = [(u[0] + v[0]) / bl, (u[1] + v[1]) / bl];
  const h = rr / Math.sin(theta / 2);
  const C: Vec = [P[0] + bis[0] * h, P[1] + bis[1] * h];
  const a1 = Math.atan2(T1[1] - C[1], T1[0] - C[0]);
  let d = Math.atan2(T2[1] - C[1], T2[0] - C[0]) - a1;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d <= -Math.PI) d += 2 * Math.PI;
  const steps = Math.max(2, Math.ceil(Math.abs(d) / ARC_STEP));
  const out: Vec[] = [];
  for (let k = 0; k <= steps; k++) {
    const a = a1 + (d * k) / steps;
    out.push([C[0] + rr * Math.cos(a), C[1] + rr * Math.sin(a)]);
  }
  return out;
}

/** Flatten an outline into the polygon the simulation uses (rounded corners become short arcs). */
export function outlinePolygon(o: Outline): Vec[] {
  let pts: Vec[];
  if (o.kind === "ellipse") {
    pts = Array.from({ length: ELLIPSE_SEGMENTS }, (_, k) => {
      const a = (2 * Math.PI * k) / ELLIPSE_SEGMENTS;
      return [o.cx + o.rx * Math.cos(a), o.cy + o.ry * Math.sin(a)] as Vec;
    });
  } else {
    const radii = o.radii ?? [];
    const last = o.points.length - 1;
    pts = o.points.flatMap((p, i) => (o.open && (i === 0 || i === last) ? [p] : filletCorner(o.points, i, radii[i] ?? 0)));
  }
  const out: Vec[] = [];
  for (const p of pts) {
    const q: Vec = [r3(p[0]), r3(p[1])];
    const last = out[out.length - 1];
    if (!last || Math.hypot(last[0] - q[0], last[1] - q[1]) > 2e-3) out.push(q);
  }
  if (!(o.kind === "polygon" && o.open) && out.length > 3 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) <= 2e-3) out.pop();
  return out;
}

export const isOpen = (o: Outline | null | undefined) => !!o && o.kind === "polygon" && !!o.open;

export function polyLength(pts: Vec[], closed = true): number {
  let s = 0;
  for (let i = 0; i < pts.length - (closed ? 0 : 1); i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    s += Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  return s;
}

/** A curtain drawn as a soft wave along its line (the plans draw curtains as wavy lines). */
export function wavyPath(pts: Vec[], closed = false, amp = 0.05, wave = 0.32): string {
  const line = closed && pts.length > 2 ? [...pts, pts[0]] : pts;
  const out: string[] = [];
  let s = 0;
  for (let i = 0; i < line.length - 1; i++) {
    const [x1, y1] = line[i], [x2, y2] = line[i + 1];
    const L = Math.hypot(x2 - x1, y2 - y1);
    if (L < 1e-6) continue;
    const nx = -(y2 - y1) / L, ny = (x2 - x1) / L;
    const n = Math.max(2, Math.ceil(L / 0.04));
    for (let k = i === 0 ? 0 : 1; k <= n; k++) {
      const t = k / n, d = s + t * L;
      const w = amp * Math.sin((2 * Math.PI * d) / wave);
      out.push(`${(x1 + (x2 - x1) * t + nx * w).toFixed(3)} ${(y1 + (y2 - y1) * t + ny * w).toFixed(3)}`);
    }
    s += L;
  }
  return out.length ? `M ${out.join(" L ")}` : "";
}

export function polyBBox(pts: Vec[]) {
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

export function polyArea(pts: Vec[]): number {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % pts.length];
    a += x1 * y2 - x2 * y1;
  }
  return Math.abs(a) / 2;
}

/** The room outline without the parts outside the walls: each run of open (dashed) edges is replaced by a straight line. */
export function indoorPolygon(room: Room): Vec[] {
  const pts = room.vertices_m, open = room.open_edges ?? [], n = pts.length;
  if (!open.length) return pts;
  const on = (p: Vec, [x1, y1, x2, y2]: number[]) => {
    const dx = x2 - x1, dy = y2 - y1, t = Math.max(0, Math.min(1, ((p[0] - x1) * dx + (p[1] - y1) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(p[0] - x1 - t * dx, p[1] - y1 - t * dy) < 0.012;
  };
  const isOpen = pts.map((a, i) => open.some((s) => on(a, s) && on(pts[(i + 1) % n], s)));
  const inside = pts.filter((_, i) => !(isOpen[i] && isOpen[(i + n - 1) % n]));
  return inside.length >= 3 ? inside : pts;
}

export function polyPerimeter(pts: Vec[]): number {
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    s += Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  return s;
}

export function rectOutline(x0: number, y0: number, x1: number, y1: number, radius = 0): Outline {
  const [a, b] = [Math.min(x0, x1), Math.max(x0, x1)];
  const [c, d] = [Math.min(y0, y1), Math.max(y0, y1)];
  return { kind: "polygon", points: [[a, c], [b, c], [b, d], [a, d]], radii: radius ? [radius, radius, radius, radius] : [] };
}

export function ellipseOutline(cx: number, cy: number, rx: number, ry: number): Outline {
  return { kind: "ellipse", cx, cy, rx: Math.max(0.05, rx), ry: Math.max(0.05, ry) };
}

export function translateOutline(o: Outline, dx: number, dy: number): Outline {
  if (o.kind === "ellipse") return { ...o, cx: r2(o.cx + dx), cy: r2(o.cy + dy) };
  return { ...o, points: o.points.map((p) => [r2(p[0] + dx), r2(p[1] + dy)] as Vec) };
}

export function rotateOutline(o: Outline, deg: number): Outline {
  const pts = outlinePolygon(o);
  const b = polyBBox(pts);
  const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
  if (o.kind === "ellipse") return Math.abs(((deg % 180) + 180) % 180 - 90) < 1e-6 ? { ...o, rx: o.ry, ry: o.rx } : o;
  const t = (deg * Math.PI) / 180, c = Math.cos(t), s = Math.sin(t);
  return { ...o, points: o.points.map(([x, y]) => [r2(cx + (x - cx) * c - (y - cy) * s), r2(cy + (x - cx) * s + (y - cy) * c)] as Vec) };
}

/** Turn an ellipse into an editable set of points (keeps the look; corners become smooth). */
export function ellipseToPolygon(o: Outline, n = 8): Outline {
  if (o.kind !== "ellipse") return o;
  const pts: Vec[] = Array.from({ length: n }, (_, k) => {
    const a = (2 * Math.PI * k) / n;
    return [r2(o.cx + o.rx * Math.cos(a)), r2(o.cy + o.ry * Math.sin(a))] as Vec;
  });
  return { kind: "polygon", points: pts, radii: [] };
}

/** Ellipse as editable points whose corners are fully rounded, so it still looks smooth. */
export function smoothPoints(o: Outline, n = 8): Outline {
  if (o.kind !== "ellipse") return o;
  const pts: Vec[] = Array.from({ length: n }, (_, k) => {
    const a = (2 * Math.PI * k) / n;
    return [r2(o.cx + o.rx * Math.cos(a)), r2(o.cy + o.ry * Math.sin(a))] as Vec;
  });
  return { kind: "polygon", points: pts, radii: pts.map(() => 99) };
}

export function setUniformRadius(o: Outline, r: number): Outline {
  if (o.kind !== "polygon") return o;
  return { ...o, radii: o.points.map(() => Math.max(0, r2(r))) };
}

export function outlineCornerCount(o: Outline): number {
  return o.kind === "polygon" ? o.points.length : 0;
}

/* ---------------- owners: the room outline, or an area (zone feature) ---------------- */

export function roomOutline(room: Room): Outline {
  return room.outline ?? { kind: "polygon", points: room.vertices_m.map((p) => [p[0], p[1]] as Vec), radii: [] };
}

export function withRoomOutline(room: Room, o: Outline): Room {
  return { ...room, outline: o, shape: "custom_polygon", vertices_m: outlinePolygon(o) };
}

export function featureOutline(f: Feature): Outline | null {
  if (f.type === "curtain" || f.type === "wall") return f.outline ?? (f.vertices_m && f.vertices_m.length >= 2 ? { kind: "polygon", open: true, points: f.vertices_m, radii: [] } : null);
  if (f.type !== "zone") return null;
  if (f.outline) return f.outline;
  if (f.x == null || f.y == null) return null;
  if (f.radius_m) return ellipseOutline(f.x, f.y, f.radius_m, f.radius_m);
  const w = f.width_m ?? 4, d = f.depth_m ?? 4;
  return rectOutline(f.x - w / 2, f.y - d / 2, f.x + w / 2, f.y + d / 2, f.zone_kind ? 0.25 : 0);
}

export function withFeatureOutline(f: Feature, o: Outline): Feature {
  const poly = outlinePolygon(o);
  const b = polyBBox(poly);
  // For a wall, width_m is its thickness, not the size of its box: keep it when the wall is drawn, moved or
  // reshaped (a thickness over 1 m can only come from the old bug that overwrote it, so it goes back to 15 cm).
  const wall = f.type === "wall";
  const thick = f.width_m && f.width_m > 0 && f.width_m <= 1 ? f.width_m : 0.15;
  return {
    ...f, outline: o, vertices_m: poly,
    x: r2((b.x0 + b.x1) / 2), y: r2((b.y0 + b.y1) / 2),
    width_m: wall ? thick : r2(b.x1 - b.x0), depth_m: wall ? f.depth_m : r2(b.y1 - b.y0), radius_m: undefined,
  };
}

export function getOutline(L: Layout, owner?: string): Outline | null {
  if (!owner) return roomOutline(L.room);
  const f = L.room.features.find((x) => x.id === owner);
  return f ? featureOutline(f) : null;
}

export function setOutline(L: Layout, owner: string | undefined, o: Outline): Layout {
  if (!owner) return { ...L, room: withRoomOutline(L.room, o) };
  return { ...L, room: { ...L.room, features: L.room.features.map((f) => (f.id === owner ? withFeatureOutline(f, o) : f)) } };
}

/** Move any feature by (dx, dy), carrying its outline, landing point and window ends along. */
export function moveFeature(f: Feature, dx: number, dy: number): Feature {
  if (f.type === "zone" || f.type === "curtain" || f.type === "wall") {
    const o = featureOutline(f);
    if (o) return withFeatureOutline(f, translateOutline(o, dx, dy));
  }
  if (f.type === "window_wall" && f.x1 != null)
    return { ...f, x1: r2(f.x1 + dx), x2: r2((f.x2 ?? 0) + dx), y1: r2((f.y1 ?? 0) + dy), y2: r2((f.y2 ?? 0) + dy) };
  return {
    ...f,
    ...(f.x != null ? { x: r2(f.x + dx) } : {}),
    ...(f.y != null ? { y: r2(f.y + dy) } : {}),
    ...(f.landing_x != null ? { landing_x: r2(f.landing_x + dx) } : {}),
    ...(f.landing_y != null ? { landing_y: r2(f.landing_y + dy) } : {}),
  };
}

export function svgPath(pts: Vec[], closed = true): string {
  if (!pts.length) return "";
  return `M ${pts.map((p) => `${p[0]} ${p[1]}`).join(" L ")}${closed ? " Z" : ""}`;
}

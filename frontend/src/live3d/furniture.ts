import * as THREE from "three";
import type { Item, Layout, Room, Vec } from "../types";
import { chairsAt, seatingStyle, seatPlace, sofaBack } from "../util";
import { box, merge, paint } from "./people";

const rad = (d: number) => (d * Math.PI) / 180;
export const isModular = (it: Item) => it.decor === "modular_chair" || it.decor === "modular_table";
export const seatsOf = (it: Item) => Math.max(0, ...it.modes.map((m) => m.seat_capacity));

/** A plain chair that is itself the seat (event, audience, games chairs). */
export function isSingleChair(it: Item): boolean {
  const { width: w, depth: d, height: h } = it.dimensions_m;
  return !it.decor && it.shape !== "circle" && Math.max(w, d) <= 0.6 && h >= 0.6 && h < 1.4 && /chair|stool/i.test(it.label || "") && !/table/i.test(it.label || "");
}
/** Sofa, armchair or bench: people sit on the piece itself. */
export function isSoftSeat(it: Item): boolean {
  return !it.decor && !isSingleChair(it) && it.shape !== "circle" && it.dimensions_m.height < 1.4 && !it.properties.is_call_pod
    && seatingStyle(it) === "none" && (seatsOf(it) > 0 || /sofa|bench|banquette|armchair/i.test(it.label || ""));
}
function isTable(it: Item): boolean {
  const h = it.dimensions_m.height;
  return it.decor === "modular_table" || (!it.decor && !isSingleChair(it) && !isSoftSeat(it) && h >= 0.35 && h < 1.4);
}

export function distToEdge(poly: Vec[], x: number, y: number): number {
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const [x1, y1] = poly[i], [x2, y2] = poly[(i + 1) % poly.length], dx = x2 - x1, dy = y2 - y1;
    const u = Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy || 1)));
    best = Math.min(best, Math.hypot(x - x1 - u * dx, y - y1 - u * dy));
  }
  return best;
}
export function insidePoly(poly: Vec[], x: number, y: number): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}
function toLocal(it: Item, x: number, y: number): Vec {
  const t = rad(-it.rotation_deg), dx = x - it.x_m, dy = y - it.y_m;
  return [dx * Math.cos(t) - dy * Math.sin(t), dx * Math.sin(t) + dy * Math.cos(t)];
}
export function onItem(it: Item, x: number, y: number, m = 0): boolean {
  if (it.shape === "circle") return Math.hypot(x - it.x_m, y - it.y_m) < it.dimensions_m.width / 2 + m;
  const [lx, ly] = toLocal(it, x, y);
  return Math.abs(lx) < it.dimensions_m.width / 2 + m && Math.abs(ly) < it.dimensions_m.depth / 2 + m;
}

/** The nearest wall a person at (x, y) would look at in this direction, metres. */
export function clearAhead(room: Room, x: number, y: number, a: number): number {
  const dx = Math.cos(a), dy = Math.sin(a); let best = 12;
  const seg = (p: Vec, q: Vec) => {
    const ex = q[0] - p[0], ey = q[1] - p[1], D = dx * ey - dy * ex;
    if (Math.abs(D) < 1e-9) return;
    const t = ((p[0] - x) * ey - (p[1] - y) * ex) / D, u = ((p[0] - x) * dy - (p[1] - y) * dx) / D;
    if (t > 0 && u >= 0 && u <= 1 && t < best) best = t;
  };
  room.vertices_m.forEach((p, i) => seg(p, room.vertices_m[(i + 1) % room.vertices_m.length]));
  for (const f of room.features) if (f.type === "wall" && f.vertices_m) for (let i = 1; i < f.vertices_m.length; i++) seg(f.vertices_m[i - 1], f.vertices_m[i]);
  return best;
}
const turn = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
const seatPieces = (it: Item) => isSingleChair(it) || it.decor === "modular_chair";
/** The middle of the seats standing around this one: friends look at each other. */
function company(items: Item[], it: Item, reach: number): Vec | null {
  let x = 0, y = 0, n = 0;
  for (const o of items) if (o !== it && !o.stored && seatPieces(o) && Math.hypot(o.x_m - it.x_m, o.y_m - it.y_m) < reach) { x += o.x_m; y += o.y_m; n++; }
  return n ? [x / n, y / n] : null;
}
/** What single chairs look at: the stage or the games table, if it is near and no wall stands in between. */
function attraction(items: Item[], it: Item, room: Room): Item | null {
  if (/informal|lounge|games chair/i.test(it.label || "")) return null;        // chairs to sit together, not an audience
  let best: Item | null = null, bd = 9;
  for (const o of items) {
    if (o.stored || (o.decor !== "stage" && o.decor !== "table_tennis")) continue;
    const dx = o.x_m - it.x_m, dy = o.y_m - it.y_m, d = Math.hypot(dx, dy);
    if (d < bd && clearAhead(room, it.x_m, it.y_m, Math.atan2(dy, dx)) > d - Math.min(o.dimensions_m.width, o.dimensions_m.depth) / 2 - 0.1) { bd = d; best = o; }
  }
  return best;
}
/** Which way a single chair is turned: the side of its square that looks most towards the stage, a table in front of it or
 *  the people around it, and never at a wall when it can look into the room. */
export function chairFacing(items: Item[], it: Item, room: Room): number {
  const r = rad(it.rotation_deg), at = attraction(items, it, room), sides = [0, 1, 2, 3].map((k) => r + (k * Math.PI) / 2);
  const table = sides.find((a) => items.some((o) => o !== it && !o.stored && isTable(o) && onItem(o, it.x_m + Math.cos(a) * 0.55, it.y_m + Math.sin(a) * 0.55, 0.02)));
  if (table != null) return table;
  let to: Vec | null = null;
  if (at) {
    const { width: w, depth: d } = at.dimensions_m;
    to = [Math.max(at.x_m - w / 2, Math.min(at.x_m + w / 2, it.x_m)), Math.max(at.y_m - d / 2, Math.min(at.y_m + d / 2, it.y_m))];
  } else to = company(items, it, 2.2);
  const score = (a: number) => (to ? turn(a, Math.atan2(to[1] - it.y_m, to[0] - it.x_m)) : 0) + (at ? 0 : Math.max(0, 1.2 - clearAhead(room, it.x_m, it.y_m, a)) * 2) - (to ? 0 : Math.min(4, clearAhead(room, it.x_m, it.y_m, a)) * 0.1);
  return sides.reduce((p, q) => (score(q) < score(p) - 1e-6 ? q : p));
}
/** Which way somebody sits in a modular chair. Its back wraps two sides, so they lean on one of them and look out of
 *  an open side: to the table there, to their friends, or else to where there is more room. */
export function modularFacing(items: Item[], it: Item, room: Room): number {
  const r = rad(it.rotation_deg), sides = [r, r + Math.PI / 2];
  const table = sides.find((a) => items.some((o) => o !== it && !o.stored && isTable(o) && onItem(o, it.x_m + Math.cos(a) * 0.55, it.y_m + Math.sin(a) * 0.55, 0.02)));
  if (table != null) return table;
  const to = company(items, it, 2.4);
  const score = (a: number) => {
    const free = clearAhead(room, it.x_m, it.y_m, a), blocked = items.some((o) => o !== it && !o.stored && o.dimensions_m.height > 0.5 && onItem(o, it.x_m + Math.cos(a) * 0.6, it.y_m + Math.sin(a) * 0.6, 0));
    return (to ? turn(a, Math.atan2(to[1] - it.y_m, to[0] - it.x_m)) : 0) + Math.max(0, 1.3 - free) * 2 + (blocked ? 2 : 0) - Math.min(4, free) * 0.1;
  };
  return score(sides[0]) <= score(sides[1]) ? sides[0] : sides[1];
}

/** The table (index, or -1) whose top is in front of somebody sitting at (x, y): a whole laptop has to fit on it. */
function tableAhead(items: Item[], x: number, y: number, face: number, first = -1, not = -1): number {
  const c = Math.cos(face), s = Math.sin(face), spots: Vec[] = [[0.38, 0.12], [0.38, -0.12], [0.52, 0.12], [0.52, -0.12]];
  const holds = (o: Item) => !o.stored && (isTable(o) || seatingStyle(o) !== "none") && o.decor !== "stage" && !isSingleChair(o) && o.dimensions_m.height >= 0.5 && spots.every(([f, r]) => onItem(o, x + c * f - s * r, y + s * f + c * r, 0.02));
  if (first >= 0 && holds(items[first])) return first;
  return items.findIndex((o, j) => j !== not && holds(o));
}

export interface Seat { x: number; y: number; face: number; h: number; surface: number | null; /** the item whose top that is */ on?: number; play?: "tennis" | "soccer" }

/** Seat b of an item: where it is, which way the person looks, how high they sit and whether a table is in front. */
export function seatAt(items: Item[], i: number, b: number, room: Room, rot?: number): Seat {
  const [x, y] = seatPlace(items, i, b, room);
  const it = rot == null ? items[i] : { ...items[i], rotation_deg: rot };
  const { width: w, depth: d, height: h } = it.dimensions_m, r = rad(it.rotation_deg);
  const style = seatingStyle(it);
  if (it.decor === "table_tennis" || it.decor === "table_soccer") {
    const long = d >= w, tt = it.decor === "table_tennis", side = b % 2 ? 1 : -1;
    const alongY = tt ? long : !long;      // tennis: at the short ends; table soccer: along the long sides
    const f = alongY ? (side > 0 ? -Math.PI / 2 : Math.PI / 2) : side > 0 ? Math.PI : 0;
    return { x, y, face: f + r, h: 0, surface: null, play: tt ? "tennis" : "soccer" };
  }
  if (style !== "none") {
    const [lx, ly] = toLocal(it, x, y);
    const face = it.shape === "circle" ? Math.atan2(it.y_m - y, it.x_m - x) : r + (Math.abs(ly) - d / 2 > Math.abs(lx) - w / 2 ? (ly > 0 ? -Math.PI / 2 : Math.PI / 2) : lx > 0 ? Math.PI : 0);
    const b0 = style === "chairs" ? 0.08 : 0;      // hips at the back of the seat
    // only if the table really reaches in front of them: from a second row or a corner it may not
    const top = tableAhead(items, x, y, face, i);
    return { x: x - Math.cos(face) * b0, y: y - Math.sin(face) * b0, face, h: style === "stools" ? Math.max(0.6, h - 0.34) : 0.45, surface: top < 0 ? null : items[top].dimensions_m.height, on: top < 0 ? undefined : top };
  }
  let face: number, sh = 0.45, back = 0.09;
  if (it.decor === "modular_chair") { face = modularFacing(rot == null ? items : items.map((o, j) => (j === i ? it : o)), it, room); sh = 0.4; back = 0.04; }
  else if (isSingleChair(it)) face = chairFacing(items, items[i], room);
  else if (it.properties.is_call_pod) face = r + Math.PI / 2;
  else {
    const horiz = w >= d, s = sofaBack(items[i], items, room);
    face = r + (s < 0 ? 1 : -1) * (horiz ? Math.PI / 2 : 0) + (!horiz && s > 0 ? Math.PI : 0);
    sh = 0.42; back = 0.02;
  }
  // a table, desk or side table within reach in front: laptop and food go there instead of on the lap
  let surface: number | null = it.properties.is_call_pod ? 0.75 : null;
  const top = surface == null ? tableAhead(items, x, y, face, -1, i) : -1;
  if (top >= 0) surface = items[top].dimensions_m.height;
  return { x: x - Math.cos(face) * back, y: y - Math.sin(face) * back, face, h: sh, surface, on: top < 0 ? undefined : top };
}

/* ---------------------------------------------------------------- shapes */

const WOOD = "#b98a5a";
export function chairGeometry(): THREE.BufferGeometry {
  const p = [paint(box(0.4, 0.035, 0.4, 0, 0.44, 0), "#ffffff"), paint(box(0.38, 0.26, 0.03, 0, 0.7, -0.19).rotateX(0), "#ffffff")];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) p.push(paint(new THREE.CylinderGeometry(0.013, 0.013, sz < 0 ? 0.8 : 0.43, 6).translate(0.18 * sx, sz < 0 ? 0.4 : 0.215, 0.18 * sz), "#8d939a"));
  return merge(p);
}
export function stoolGeometry(): THREE.BufferGeometry {
  const p = [paint(new THREE.CylinderGeometry(0.17, 0.16, 0.05, 16).translate(0, 0.735, 0), "#ffffff"), paint(new THREE.TorusGeometry(0.15, 0.01, 5, 18).rotateX(Math.PI / 2).translate(0, 0.3, 0), "#9aa0a6")];
  for (let k = 0; k < 4; k++) { const a = Math.PI / 4 + (k * Math.PI) / 2; p.push(paint(new THREE.CylinderGeometry(0.012, 0.014, 0.72, 6).translate(0.14 * Math.cos(a), 0.36, 0.14 * Math.sin(a)), "#9aa0a6")); }
  return merge(p);
}
/** The modular high-back chair, standing: a 40 cm seat and a back of height T (1.8 m) wrapping two sides. Laid down it is
 *  the same solid, and T is the length of the table. */
function modularParts(T: number) {
  const back = merge([paint(box(0.06, T, 0.6, -0.27, T / 2, 0), "#a34630"), paint(box(0.54, T, 0.06, 0.03, T / 2, -0.27), "#a34630"),
    paint(box(0.012, T - 0.06, 0.5, -0.234, T / 2, 0.02), "#c65a3a"), paint(box(0.5, T - 0.06, 0.012, 0.02, T / 2, -0.234), "#c65a3a")]);
  const seat = merge([paint(box(0.53, 0.07, 0.53, 0.035, 0.365, 0.035), "#ffffff"), paint(box(0.5, 0.33, 0.5, 0.03, 0.165, 0.03), "#8f8a84")]);
  return { back, seat };
}
/** How long the back of a module is: its height standing, its length lying. */
const backOf = (it: Item) => (it.decor === "modular_table" ? it.dimensions_m.width : it.dimensions_m.height);
/** Pose of the laid-down module (its box is as long as the back is high, closed long side at local +y) in terms of the
 *  standing chair. */
const laid = (T: number) => new THREE.Matrix4().set(0, -1, 0, T / 2, -1, 0, 0, 0.3, 0, 0, -1, 0, 0, 0, 0, 1);
const smooth = (f: number) => { const q = Math.max(0, Math.min(1, f)); return q * q * (3 - 2 * q); };

/** A module between standing and lying, f = 0 to 1, moved the way people do it: turned on its feet to where it will lie,
 *  then tipped over its front edge and let down (or the same backwards). Without `a` it starts beside the place. */
export function tipMatrix(a: Item | null, b: Item, f: number): THREE.Matrix4 {
  const lay = b.decor === "modular_table";
  if (a && lay === (a.decor === "modular_table")) return itemMatrix(f < 0.5 ? a : b);
  const table = lay ? b : a!, chair = lay ? a : b, T = table.dimensions_m.width, q = lay ? f : 1 - f;
  const base = new THREE.Matrix4().makeRotationY(-rad(table.rotation_deg)).setPosition(table.x_m, 0, table.y_m);
  // upright on the edge it is tipped over: its foot is at the end of the table
  const up = base.clone().multiply(new THREE.Matrix4().makeRotationY(Math.PI).setPosition(T / 2 + 0.3, 0, 0));
  if (q < 0.32) {
    if (!chair) return up;
    const p0 = new THREE.Vector3(), p1 = new THREE.Vector3(), r0 = new THREE.Quaternion(), r1 = new THREE.Quaternion(), s = new THREE.Vector3(), e = smooth(q / 0.32);
    itemMatrix(chair).decompose(p0, r0, s); up.decompose(p1, r1, s);
    const p = p0.lerp(p1, e); p.y = 0.025 * Math.sin(Math.PI * e);
    return new THREE.Matrix4().compose(p, r0.slerp(r1, e), new THREE.Vector3(1, 1, 1));
  }
  // slowly past the balance, faster in the middle, caught before it touches the floor
  const e = smooth((q - 0.32) / 0.64), knock = q > 0.96 ? 0.012 * Math.sin(((q - 0.96) / 0.04) * Math.PI) : 0, th = (Math.PI / 2) * e - knock;
  return base.multiply(new THREE.Matrix4().makeTranslation(T / 2, 0, 0)).multiply(new THREE.Matrix4().makeRotationZ(th)).multiply(new THREE.Matrix4().makeTranslation(-T / 2, 0, 0)).multiply(new THREE.Matrix4().makeRotationY(Math.PI).setPosition(T / 2 + 0.3, 0, 0));
}

export function itemMatrix(it: Item, stack = 0): THREE.Matrix4 {
  const m = new THREE.Matrix4().makeRotationY(-rad(it.rotation_deg)).setPosition(it.x_m, stack, it.y_m);
  return it.decor === "modular_table" ? m.multiply(laid(backOf(it))) : m;
}

const mat = (color: string, o: THREE.MeshStandardMaterialParameters = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.75, ...o });
const vmat = () => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 });

export interface Piece { object: THREE.Group; tint: THREE.MeshStandardMaterial | null; base: string }

/** The 3D model of one piece of furniture, standing at the origin. `tint` is the part coloured by noise. */
export function buildPiece(it: Item, items: Item[], room: Room): Piece {
  const g = new THREE.Group();
  const { width: w, depth: d, height: h } = it.dimensions_m, lab = (it.label || "").toLowerCase();
  const add = (geo: THREE.BufferGeometry, m: THREE.Material) => { const o = new THREE.Mesh(geo, m); o.castShadow = o.receiveShadow = true; g.add(o); return o; };
  if (isModular(it)) {
    const { back, seat } = modularParts(backOf(it)), t = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, color: "#d9774f" });
    add(back, vmat()); add(seat, t);
    return { object: g, tint: t, base: "#d9774f" };
  }
  if (it.decor === "stage") {
    const top = mat("#d8b98c");
    add(box(w, h * 0.12, d, 0, h * 0.94, 0), top); add(box(w - 0.04, h * 0.88, d - 0.04, 0, h * 0.44, 0), mat("#4a4540"));
    const [nx, ny] = it.modules ?? [Math.max(1, Math.round(w / 0.445)), Math.max(1, Math.round(d / 0.445))], ln: THREE.BufferGeometry[] = [];
    for (let k = 1; k < nx; k++) ln.push(box(0.008, 0.003, d, -w / 2 + (w * k) / nx, h + 0.001, 0));
    for (let k = 1; k < ny; k++) ln.push(box(w, 0.003, 0.008, 0, h + 0.001, -d / 2 + (d * k) / ny));
    if (ln.length) add(merge(ln), mat("#a5835a")).castShadow = false;
    return { object: g, tint: null, base: "" };
  }
  if (it.decor === "table_tennis") {
    const t = mat("#2f6f9f"), long = d >= w;
    add(box(w, 0.03, d, 0, h - 0.015, 0), t);
    const lines = long ? [box(0.02, 0.002, d, 0, h + 0.002, 0)] : [box(w, 0.002, 0.02, 0, h + 0.002, 0)];
    for (const s of [-1, 1]) lines.push(box(0.02, 0.002, d, s * (w / 2 - 0.01), h + 0.002, 0), box(w, 0.002, 0.02, 0, h + 0.002, s * (d / 2 - 0.01)));
    add(merge(lines), mat("#ffffff"));
    add(long ? box(w + 0.2, 0.15, 0.01, 0, h + 0.075, 0) : box(0.01, 0.15, d + 0.2, 0, h + 0.075, 0), mat("#f5f5f5", { transparent: true, opacity: 0.55 }));
    const legs: THREE.BufferGeometry[] = []; for (const x of [-1, 1]) for (const z of [-1, 1]) legs.push(box(0.05, h - 0.03, 0.05, x * (w / 2 - 0.2), (h - 0.03) / 2, z * (d / 2 - 0.3)));
    add(merge(legs), mat("#4b5058"));
    return { object: g, tint: null, base: "" };
  }
  if (it.decor === "table_soccer") {
    const long = w >= d, L = long ? w : d, S = long ? d : w, inner = new THREE.Group(), t = mat("#4f9150");
    if (!long) inner.rotation.y = Math.PI / 2;
    const ad = (geo: THREE.BufferGeometry, m: THREE.Material) => { const o = new THREE.Mesh(geo, m); o.castShadow = true; inner.add(o); };
    ad(box(L - 0.08, 0.02, S - 0.08, 0, h - 0.14, 0), t);
    ad(merge([box(L, 0.24, 0.04, 0, h - 0.12, S / 2 - 0.02), box(L, 0.24, 0.04, 0, h - 0.12, -S / 2 + 0.02), box(0.04, 0.24, S, L / 2 - 0.02, h - 0.12, 0), box(0.04, 0.24, S, -L / 2 + 0.02, h - 0.12, 0),
      ...[-1, 1].flatMap((x) => [-1, 1].map((z) => box(0.08, h - 0.24, 0.08, x * (L / 2 - 0.08), (h - 0.24) / 2, z * (S / 2 - 0.08))))]), mat(WOOD));
    const rods: THREE.BufferGeometry[] = [];
    [-0.375, -0.25, -0.125, 0.125, 0.25, 0.375].forEach((f, k) => {
      rods.push(paint(new THREE.CylinderGeometry(0.008, 0.008, S + 0.36, 6).rotateX(Math.PI / 2).translate(f * L * 0.95, h - 0.04, (k % 2 ? 1 : -1) * 0.1), "#c7ccd1"));
      for (let q = -1; q <= 1; q++) rods.push(paint(box(0.03, 0.1, 0.03, f * L * 0.95, h - 0.07, q * S * 0.24), k % 2 ? "#c23b32" : "#2f5f9f"));
    });
    ad(merge(rods), vmat()); g.add(inner);
    return { object: g, tint: null, base: "" };
  }
  if (it.properties.is_call_pod) {
    const glass = mat("#bcd7e6", { transparent: true, opacity: 0.32, roughness: 0.1 }), t = mat("#8a78b8");
    add(merge([box(w, 0.06, d, 0, 0.03, 0), box(w, 0.08, d, 0, h - 0.04, 0), box(w, h, 0.06, 0, h / 2, -d / 2 + 0.03)]), mat("#5d5670"));
    add(merge([box(0.03, h, d, -w / 2, h / 2, 0), box(0.03, h, d, w / 2, h / 2, 0)]), glass).castShadow = false;
    add(box(w * 0.7, 0.1, 0.4, 0, 0.45, -d / 2 + 0.28), t);
    return { object: g, tint: t, base: "#8a78b8" };
  }
  if (isSoftSeat(it)) {
    const base = it.color ?? (lab.includes("armchair") ? "#a9785c" : "#94705a"), t = mat(base), dark = mat(new THREE.Color(base).multiplyScalar(0.72).getStyle());
    const inner = new THREE.Group(), horiz = w >= d, L = horiz ? w : d, D = horiz ? d : w, s = sofaBack(it, items, room);
    if (!horiz) inner.rotation.y = -Math.PI / 2;
    const bench = /bench/i.test(lab) && !/banquette/i.test(lab), n = Math.max(1, seatsOf(it) || Math.round(L / 0.7)), arm = bench || L > 5 ? 0 : 0.14, back = bench ? 0 : 0.2;
    const ad = (geo: THREE.BufferGeometry, m: THREE.Material) => { const o = new THREE.Mesh(geo, m); o.castShadow = o.receiveShadow = true; inner.add(o); };
    const zb = s * (D / 2 - back / 2), zs = -s * back / 2;
    const frame = [box(L, 0.22, D, 0, 0.17, 0)];
    if (back) frame.push(box(L, h - 0.08, back, 0, 0.08 + (h - 0.08) / 2, zb));
    if (arm) for (const q of [-1, 1]) frame.push(box(arm, 0.56, D, q * (L / 2 - arm / 2), 0.34, 0));
    ad(merge(frame), dark);
    const cu: THREE.BufferGeometry[] = [], iw = (L - 2 * arm) / n;
    for (let k = 0; k < n; k++) cu.push(box(iw - 0.03, 0.14, D - back - 0.04, -L / 2 + arm + iw * (k + 0.5), 0.35, zs));
    ad(merge(cu), t); g.add(inner);
    return { object: g, tint: t, base };
  }
  if (h >= 1.4) {     // dividers, whiteboards, shelves
    const white = /white|board/i.test(lab), panel = mat(white ? "#fbfcfd" : it.color ?? "#7d8a96", white ? { roughness: 0.25 } : {});
    add(box(w, h - 0.12, Math.max(0.04, d * 0.6), 0, h / 2 + 0.06, 0), panel);
    add(merge([box(0.05, 0.05, Math.max(0.4, d), -w / 2 + 0.1, 0.03, 0), box(0.05, 0.05, Math.max(0.4, d), w / 2 - 0.1, 0.03, 0)]), mat("#565c64"));
    return { object: g, tint: null, base: "" };
  }
  // everything else is a table
  const base = it.color ?? (it.properties.has_writable_surface ? "#f6efd4" : "#d9bd92"), t = mat(base, { roughness: 0.55 }), legm = mat(/blue/i.test(lab) ? "#5e86ad" : "#5a5f66", { metalness: 0.2 });
  if (it.shape === "circle") {
    add(new THREE.CylinderGeometry(w / 2, w / 2, 0.04, 36).translate(0, h - 0.02, 0), t);
    add(merge([new THREE.CylinderGeometry(0.04, 0.04, h - 0.04, 10).translate(0, (h - 0.04) / 2, 0), new THREE.CylinderGeometry(w * 0.26, w * 0.28, 0.03, 24).translate(0, 0.015, 0)]), legm);
  } else {
    add(box(w, 0.04, d, 0, h - 0.02, 0), t);
    const legs: THREE.BufferGeometry[] = [], nx = Math.max(2, Math.ceil(w / 2.6) + 1), nz = Math.max(2, Math.ceil(d / 2.6) + 1), r = Math.min(0.05, Math.min(w, d) * 0.1);
    for (let a = 0; a < nx; a++) for (let b = 0; b < nz; b++) {
      if (a > 0 && a < nx - 1 && b > 0 && b < nz - 1) continue;
      legs.push(box(r, h - 0.04, r, -w / 2 + r + ((w - 2 * r) * a) / (nx - 1), (h - 0.04) / 2, -d / 2 + r + ((d - 2 * r) * b) / (nz - 1)));
    }
    add(merge(legs), legm);
    if (seatingStyle(it) === "benches") {
      const long = w >= d, L = long ? w : d, S = long ? d : w, b: THREE.BufferGeometry[] = [];
      for (const s of [-1, 1]) {
        const o = s * (S / 2 + 0.3);
        b.push(long ? box(L, 0.05, 0.32, 0, 0.43, o) : box(0.32, 0.05, L, o, 0.43, 0));
        for (const e of [-1, 1]) b.push(long ? box(0.06, 0.41, 0.28, e * (L / 2 - 0.2), 0.205, o) : box(0.28, 0.41, 0.06, o, 0.205, e * (L / 2 - 0.2)));
      }
      add(merge(b), mat("#a97c4d"));
    }
  }
  return { object: g, tint: t, base };
}

export interface ChairSpot { x: number; y: number; face: number; h: number; stool: boolean; moved: boolean; color: string; key: string }

/** All loose chairs and stools at tables; `extra` = chairs pulled up to (or taken from) each item, `now` and `next` = the
 *  places taken at each item at the start and the end of the minute. */
export function tableChairs(layout: Layout, items: Item[], extra: number[], now: Map<number, Set<number>>, next: Map<number, Set<number>>): ChairSpot[] {
  const poly = layout.room.vertices_m;
  const out: ChairSpot[] = [];
  items.forEach((it, i) => {
    const style = seatingStyle(it);
    if (style === "none" || it.stored) return;
    const base = seatsOf(it);
    for (const k of chairsAt(it, extra[i] ?? 0, now.get(i), next.get(i))) {
      if (style === "benches" && k < base) continue;
      const s = seatAt(items, i, k, layout.room);
      if (!insidePoly(poly, s.x, s.y) || items.some((o, j) => j !== i && !o.stored && o.decor !== "stage" && onItem(o, s.x, s.y, 0.02))) continue;
      out.push({ x: s.x + (style === "chairs" ? Math.cos(s.face) * 0.08 : 0), y: s.y + (style === "chairs" ? Math.sin(s.face) * 0.08 : 0), face: s.face, h: s.h, stool: style === "stools", moved: k >= base, key: `${i}_${k}`, color: k >= base ? "#e8843c" : it.shape === "circle" ? "#6f8f8a" : /cafeteria/i.test(it.label || "") ? "#7f9fbd" : "#c79a66" });
    }
  });
  return out;
}

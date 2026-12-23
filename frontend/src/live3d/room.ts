import * as THREE from "three";
import type { Feature, Layout, Playback, Vec } from "../types";
import { STATION_COLOR, STATION_LABEL } from "../util";
import { featureOutline, isOpen, outlinePolygon } from "../shapes";
import { box, merge, paint } from "./people";

const mat = (color: string, o: THREE.MeshStandardMaterialParameters = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.85, ...o });
const vmat = (o: THREE.MeshStandardMaterialParameters = {}) => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, ...o });

/** A wall whose upper part fades out when it stands in the way; its foot stays, so the room keeps its outline.
 *  nx, ny: outward normal (0,0 for walls inside the room). `rim` closes the foot while the upper part is gone. */
interface Wall { o: THREE.Object3D; mats: { m: THREE.MeshStandardMaterial; a: number }[]; rim?: THREE.Object3D; nx: number; ny: number; cx: number; cy: number }
/** One straight run of wall on the plan: the inner line a-b and the outer line c-d (c behind a), corners already mitred. */
type Quad = [Vec, Vec, Vec, Vec];
interface Leaf { pivot: THREE.Group; x: number; y: number; dir: number; open: number; staff: boolean }
/** The way in or out beyond the plan: down a staircase or through a door. Points from inside to outside. */
export type Portal = { pts: THREE.Vector3[]; len: number };

export interface Room3D {
  group: THREE.Group;
  labels: THREE.Group;
  floorGeo: THREE.BufferGeometry;
  portals: Map<string, Portal>;
  /** where each cashier stands: x, y, heading */
  cashiers: { fid: string; x: number; y: number; face: number }[];
  /** cutaway: fade the walls between the camera and the room */
  updateWalls(cam: THREE.Vector3, center: THREE.Vector3, cut: boolean, dt: number): boolean;
  updateDoors(people: { x: number; y: number; seat: number | null; pose: string; staff?: boolean }[], dt: number): boolean;
}

export const portalKey = (p: Vec) => `${p[0].toFixed(2)},${p[1].toFixed(2)}`;

function polyShape(pts: Vec[]) {
  const s = new THREE.Shape();
  pts.forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y)));
  s.closePath();
  return s;
}
/** a flat shape on the plan, lying at height y */
function flat(shape: THREE.Shape, y: number) {
  const g = new THREE.ShapeGeometry(shape, 24);
  const p = g.attributes.position, uv = g.attributes.uv;
  for (let i = 0; i < p.count; i++) { const px = p.getX(i), py = p.getY(i); uv.setXY(i, px, py); p.setXYZ(i, px, y, py); }
  const ix = g.index!; for (let i = 0; i < ix.count; i += 3) { const a = ix.getX(i); ix.setX(i, ix.getX(i + 2)); ix.setX(i + 2, a); }
  g.computeVertexNormals();
  // whichever way the outline runs, the floor looks up
  if (g.attributes.normal.getY(0) < 0) { for (let i = 0; i < ix.count; i += 3) { const a = ix.getX(i); ix.setX(i, ix.getX(i + 2)); ix.setX(i + 2, a); } g.computeVertexNormals(); }
  return g;
}

/** An upright block over a quad on the plan (any order round), with smooth shading along the curve if normals are given. */
function prism([a, b, d, c]: [Vec, Vec, Vec, Vec], z0: number, z1: number, na?: Vec, nb?: Vec): THREE.BufferGeometry {
  const pos: number[] = [], nor: number[] = [];
  const face = (p: number[][], n: number[][]) => { for (const k of [0, 1, 2, 0, 2, 3]) { pos.push(...p[k]); nor.push(...n[k]); } };
  const lo = (v: Vec) => [v[0], z0, v[1]], hi = (v: Vec) => [v[0], z1, v[1]];
  // the direction from the inner to the outer side decides which way round the faces go
  const ux = b[0] - a[0], uy = b[1] - a[1], w = ux * (c[1] - a[1]) - uy * (c[0] - a[0]) > 0 ? 1 : -1;
  const quad = (p: Vec, q: Vec, np?: Vec, nq?: Vec) => {
    const L = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1, n: Vec = [((q[1] - p[1]) / L) * w, (-(q[0] - p[0]) / L) * w], m = np ?? n, o = nq ?? n;
    const P = [lo(p), lo(q), hi(q), hi(p)], N = [[m[0], 0, m[1]], [o[0], 0, o[1]], [o[0], 0, o[1]], [m[0], 0, m[1]]];
    if (w > 0) face([P[1], P[0], P[3], P[2]], [N[1], N[0], N[3], N[2]]); else face(P, N);
  };
  const neg = (v?: Vec): Vec | undefined => (v ? [-v[0], -v[1]] : undefined);
  quad(a, b, neg(na), neg(nb)); quad(b, d); quad(d, c, nb, na); quad(c, a);
  const top = [hi(a), hi(b), hi(d), hi(c)], up = [[0, 1, 0], [0, 1, 0], [0, 1, 0], [0, 1, 0]];
  face(w > 0 ? [top[3], top[2], top[1], top[0]] : top, up);
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  return g;
}

function floorTexture() {
  const c = document.createElement("canvas"); c.width = c.height = 256;
  const x = c.getContext("2d")!;
  x.fillStyle = "#f3f0ea"; x.fillRect(0, 0, 256, 256);
  x.strokeStyle = "rgba(120,105,85,0.20)"; x.lineWidth = 2; x.strokeRect(0, 0, 256, 256);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}

export function makeLabel(text: string, big = false): THREE.Sprite {
  const c = document.createElement("canvas"), x = c.getContext("2d")!, font = "600 40px Inter, system-ui, sans-serif";
  x.font = font;
  const w = Math.ceil(x.measureText(text).width) + 40; c.width = w; c.height = 64;
  x.font = font;
  x.fillStyle = "rgba(43,29,20,0.86)"; x.beginPath(); x.roundRect(0, 0, w, 64, 20); x.fill();
  x.fillStyle = "#fffaf4"; x.textBaseline = "middle"; x.fillText(text, 20, 34);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, transparent: true, sizeAttenuation: false, depthWrite: false }));
  const hh = big ? 0.026 : 0.021;   /* the same size on screen however far away */ s.scale.set((hh * w) / 64, hh, 1); s.renderOrder = 20;
  return s;
}

export function buildRoom(layout: Layout, pb: Playback): Room3D {
  const room = layout.room, poly = room.vertices_m, group = new THREE.Group(), labels = new THREE.Group();
  const H = Math.min(2.8, room.ceiling_height_m || 2.8), feats = room.features;
  const walls: Wall[] = [], leaves: Leaf[] = [], portals = new Map<string, Portal>(), cashiers: Room3D["cashiers"] = [];
  const add = (g: THREE.BufferGeometry, m: THREE.Material, parent: THREE.Object3D = group, cast = true) => { const o = new THREE.Mesh(g, m); o.castShadow = cast; o.receiveShadow = true; parent.add(o); return o; };
  const noted: { text: string; x: number; y: number }[] = [];
  const note = (text: string, x: number, y: number, z: number, big = false) => {
    text = text.replace(/ \(.*\)$/, "").replace(/ & pastries| & napkins| \+ Restmüll/, "");
    if (noted.some((q) => q.text === text && Math.hypot(q.x - x, q.y - y) < 1.6)) return;      // one label for a row of the same machines
    noted.push({ text, x, y });
    const s = makeLabel(text, big); s.position.set(x, z, y); s.userData = { big, w: s.scale.x, h: s.scale.y }; labels.add(s); };

  /* floor, with holes where stairs go down */
  const shape = polyShape(poly);
  for (const f of feats) {
    if (f.type !== "stairs" || f.x == null || f.y == null) continue;
    const hole = new THREE.Path();
    if (f.capacity_ppm) hole.absarc(f.x, f.y, f.radius_m ?? (f.width_m ?? 2.8) / 2, 0, Math.PI * 2, true);
    else {
      const w = (f.width_m ?? 3) / 2, d = (f.depth_m ?? 4) / 2, r = ((f.rotation_deg ?? 0) * Math.PI) / 180;
      ([[-w, -d], [w, -d], [w, d], [-w, d]] as Vec[]).forEach(([a, b], i) => {
        const x = f.x! + a * Math.cos(r) - b * Math.sin(r), y = f.y! + a * Math.sin(r) + b * Math.cos(r);
        if (i) hole.lineTo(x, y); else hole.moveTo(x, y);
      });
      hole.closePath();
    }
    shape.holes.push(hole);
  }
  const floorGeo = flat(shape, 0);
  add(floorGeo, new THREE.MeshStandardMaterial({ map: floorTexture(), roughness: 0.9 }), group, false);
  const slab = new THREE.ExtrudeGeometry(shape, { depth: 0.25, bevelEnabled: false, curveSegments: 24 }).rotateX(Math.PI / 2).translate(0, -0.004, 0);
  add(slab, mat("#cfc5b7"), group, false);

  /* areas on the floor */
  for (const f of feats) {
    if (f.type !== "zone") continue;
    const o = featureOutline(f), pts = f.vertices_m && f.vertices_m.length >= 3 ? f.vertices_m : o ? outlinePolygon(o) : [];
    if (pts.length < 3) continue;
    const col = f.zone_kind === "calm" ? "#5aa57c" : f.zone_kind === "loud" ? "#e59a4c" : f.color ?? "#d9cdbb";
    const s = polyShape(pts), g = new THREE.Mesh(flat(s, 0.008), mat(col, { transparent: true, opacity: f.zone_kind ? 0.2 : 0.45, depthWrite: false }));
    for (const h of shape.holes) s.holes.push(h);
    if (!f.zone_kind) g.geometry = flat(s, 0.006);
    g.receiveShadow = true; g.renderOrder = 1; group.add(g);
    if (f.solid) add(new THREE.ExtrudeGeometry(s, { depth: 0.4, bevelEnabled: false }).rotateX(Math.PI / 2).translate(0, 0.4, 0), mat(col));
    if (f.zone_kind) {
      const line = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts.map(([x, y]) => new THREE.Vector3(x, 0.015, y))), new THREE.LineBasicMaterial({ color: col }));
      group.add(line);
      const ys = pts.map((q) => q[1]), xs = pts.map((q) => q[0]);
      if (f.label) note(f.label, (Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2, 2.55, true);
    }
  }

  /* outer walls: solid, glass or open, with gaps for doors */
  const wm = mat("#f7f3ec"), cap = mat("#5a4636"), glass = new THREE.MeshStandardMaterial({ color: "#a9d3ea", transparent: true, opacity: 0.28, roughness: 0.08, metalness: 0.1, side: THREE.DoubleSide, depthWrite: false }), frame = mat("#48525c");
  let area = 0;
  for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length]; area += a[0] * b[1] - b[0] * a[1]; }
  const out = area > 0 ? 1 : -1;
  const near = (q: Vec, s: number[], tol: number) => {
    const dx = s[2] - s[0], dy = s[3] - s[1], u = Math.max(0, Math.min(1, ((q[0] - s[0]) * dx + (q[1] - s[1]) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(q[0] - s[0] - u * dx, q[1] - s[1] - u * dy) < tol;
  };
  const doors = feats.filter((f) => f.type === "entry_door" && f.x != null);
  const TH = 0.14;
  /** a block of wall standing on the plan; `run` = the walls that are lowered together (a rounded corner is one) */
  /** o fades as one piece: its materials are its own */
  const fades = (o: THREE.Object3D, run: { nx: number; ny: number; cx: number; cy: number }, rim?: THREE.Object3D) => {
    const mats: Wall["mats"] = [], own = new Map<THREE.Material, THREE.MeshStandardMaterial>();
    o.traverse((q) => {
      const me = q as THREE.Mesh; if (!me.isMesh) return;
      const was = me.material as THREE.MeshStandardMaterial; let m = own.get(was);
      if (!m) { m = was.clone(); own.set(was, m); mats.push({ m, a: was.opacity }); }
      me.material = m;
    });
    group.add(o); walls.push({ o, mats, rim, nx: run.nx, ny: run.ny, cx: run.cx, cy: run.cy });
  };
  const block = (q: Quad, h: number, low: number, z0: number, run: { nx: number; ny: number; cx: number; cy: number }, na?: Vec, nb?: Vec) => {
    const o = new THREE.Group(), [a, b, c, d] = q, lip = (p: Vec, r: Vec, by: number): Vec => { const L = Math.hypot(p[0] - r[0], p[1] - r[1]) || 1; return [p[0] + ((p[0] - r[0]) / L) * by, p[1] + ((p[1] - r[1]) / L) * by]; };
    const top = (z: number, to: THREE.Group) => add(prism([lip(a, c, 0.01), lip(b, d, 0.01), lip(d, b, 0.01), lip(c, a, 0.01)], z, z + 0.03), cap, to);
    const foot = Math.max(z0, low), stays = h - foot < 0.05;
    if (foot > z0) add(prism([a, b, d, c], z0, stays ? h : foot, na, nb), wm, group);
    if (stays) { top(h, group); return; }
    const rim = new THREE.Group(); if (foot > z0) { top(foot - 0.018, rim); group.add(rim); }
    add(prism([a, b, d, c], foot, h, na, nb), wm, o); top(h, o);
    fades(o, run, rim);
  };
  const win = feats.filter((f) => f.type === "window_wall" && f.x1 != null).map((f) => [f.x1!, f.y1!, f.x2!, f.y2!]);
  /* the outline: where two walls meet, their outer sides meet as well (mitred), so there is no gap at any angle */
  const N = poly.length, edge = poly.map((a, i) => {
    const b = poly[(i + 1) % N], L = Math.hypot(b[0] - a[0], b[1] - a[1]), ux = (b[0] - a[0]) / (L || 1), uy = (b[1] - a[1]) / (L || 1);
    return { a, b, L, ux, uy, nx: uy * out, ny: -ux * out, open: L < 1e-6 || !!room.open_edges?.some((q) => near(a, q, 0.012) && near(b, q, 0.012)) };
  });
  const corner = (i: number) => {           // at the start of edge i: the outer corner, and the shared normal of a curve
    const p = edge[(i - 1 + N) % N], e = edge[i], own = (q: typeof e): Vec => [q.nx, q.ny];
    if (p.open || e.open) { const q = e.open ? p : e; return { off: own(q), smooth: undefined as Vec | undefined }; }
    const dot = p.nx * e.nx + p.ny * e.ny, k = 1 / Math.max(0.35, 1 + dot), off: Vec = [(p.nx + e.nx) * k, (p.ny + e.ny) * k], L = Math.hypot(...off) || 1;
    return { off, smooth: dot > Math.cos(0.6) ? ([off[0] / L, off[1] / L] as Vec) : undefined };
  };
  const corners = poly.map((_, i) => corner(i));
  // pieces of a rounded corner belong together
  const runOf: { nx: number; ny: number; cx: number; cy: number }[] = new Array(N);
  let first = 0; while (first < N && edge[first].L < 1 && !edge[first].open) first++;
  for (let q = 0; q < N;) {
    const at = (k: number) => edge[(first + k) % N]; let r = q + 1;
    if (at(q).L < 1 && !at(q).open) while (r < N && at(r).L < 1 && !at(r).open && at(r).nx * at(r - 1).nx + at(r).ny * at(r - 1).ny > Math.cos(0.6)) r++;
    let nx = 0, ny = 0, cx = 0, cy = 0;
    for (let k = q; k < r; k++) { nx += at(k).nx; ny += at(k).ny; cx += (at(k).a[0] + at(k).b[0]) / 2; cy += (at(k).a[1] + at(k).b[1]) / 2; }
    const L = Math.hypot(nx, ny) || 1, run = { nx: nx / L, ny: ny / L, cx: cx / (r - q), cy: cy / (r - q) };
    for (let k = q; k < r; k++) runOf[(first + k) % N] = run;
    q = r;
  }
  edge.forEach((e, i) => {
    if (e.open) return;
    const { a, b, L, ux, uy, nx, ny } = e, at = (d: number): Vec => [a[0] + ux * d, a[1] + uy * d], c0 = corners[i], c1 = corners[(i + 1) % N];
    const outer = (d: number): Vec => { const o = d <= 1e-6 ? c0.off : d >= L - 1e-6 ? c1.off : ([nx, ny] as Vec), p = at(d); return [p[0] + o[0] * TH, p[1] + o[1] * TH]; };
    const cuts = new Set([0, L]), gaps: [number, number][] = [], wins: [number, number][] = [];
    for (const f of doors) if (near([f.x!, f.y!], [a[0], a[1], b[0], b[1]], 0.15)) {
      const c = (f.x! - a[0]) * ux + (f.y! - a[1]) * uy, w = (f.width_m ?? 1.2) / 2;
      gaps.push([Math.max(0, c - w), Math.min(L, c + w)]);
    }
    for (const q of win) {
      const d1 = (q[0] - a[0]) * ux + (q[1] - a[1]) * uy, d2 = (q[2] - a[0]) * ux + (q[3] - a[1]) * uy;
      const off = Math.abs((q[0] - a[0]) * nx + (q[1] - a[1]) * ny) + Math.abs((q[2] - a[0]) * nx + (q[3] - a[1]) * ny), lo = Math.max(0, Math.min(d1, d2)), hi = Math.min(L, Math.max(d1, d2));
      if (off < 0.2 && hi - lo > 0.02) wins.push([lo < 0.06 ? 0 : lo, L - hi < 0.06 ? L : hi]);
    }
    for (const [p, q] of [...gaps, ...wins]) { cuts.add(p); cuts.add(q); }
    const cs = [...cuts].sort((p, q) => p - q);
    for (let k = 1; k < cs.length; k++) {
      const u = cs[k - 1], v = cs[k], m = (u + v) / 2, q: Quad = [at(u), at(v), outer(u), outer(v)];
      if (v - u < 0.004) continue;
      const na = u <= 1e-6 ? c0.smooth : undefined, nb = v >= L - 1e-6 ? c1.smooth : undefined;
      if (gaps.some(([p, r]) => m > p && m < r)) { block(q, H, 2.16, 2.16, runOf[i]); continue; }
      if (!wins.some(([p, r]) => m > p && m < r)) { block(q, H, 0.12, 0, runOf[i], na, nb); continue; }
      // a glass front: a sill and a head that close with the walls beside it, posts, and the pane in the middle
      const o = new THREE.Group(), P = (d: number, t: number): Vec => { const x = at(d), y = outer(d); return [x[0] + (y[0] - x[0]) * t, x[1] + (y[1] - x[1]) * t]; };
      const bar = (z0: number, z1: number) => prism([q[0], q[1], q[3], q[2]], z0, z1), W = v - u, n = Math.max(1, Math.round(W / 1.25)), fr = [bar(H - 0.08, H)]; add(bar(0, 0.1), frame, group);
      for (let g = 0; g <= n; g++) { const c = u + (W * g) / n, l = Math.max(u, c - 0.03), r = Math.min(v, c + 0.03); fr.push(prism([P(l, 0.08), P(r, 0.08), P(r, 0.92), P(l, 0.92)], 0.1, H - 0.08)); }
      add(prism([P(u, 0.42), P(v, 0.42), P(v, 0.58), P(u, 0.58)], 0.1, H - 0.08), glass, o, false); add(merge(fr), frame, o);
      fades(o, runOf[i]);
    }
  });
  /* walls and curtains inside */
  const inner = feats.filter((f) => f.type === "wall").flatMap((f) => {
    const o = featureOutline(f), pts = f.vertices_m && f.vertices_m.length >= 2 ? f.vertices_m : o ? outlinePolygon(o) : [], line = o && !isOpen(o) && pts.length > 2 ? [...pts, pts[0]] : pts;
    return line.slice(1).map((q, i) => ({ f, i: i + 1, a: line[i], b: q, t: (f.width_m ?? 0.15) / 2 }));
  });
  /** How much longer a wall has to be at its end p (direction u) to close with the wall it meets there. */
  const reach = (p: Vec, u: Vec, f: Feature, i: number): number => {
    let best = 0;
    const meet = (a: Vec, b: Vec, t: number, outerWall: boolean) => {
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, vx = (b[0] - a[0]) / L, vy = (b[1] - a[1]) / L, D = u[0] * vy - u[1] * vx;
      if (Math.abs(D) < 0.3) return;                                        // runs the same way
      const d = ((a[0] - p[0]) * vy - (a[1] - p[1]) * vx) / D, s = ((a[0] - p[0]) * u[1] - (a[1] - p[1]) * u[0]) / D;
      if (d < -0.15 || d > 0.25 || s < -0.15 || s > L + 0.15) return;
      best = Math.max(best, d + (outerWall ? TH / 2 : t));
    };
    for (const w of inner) if (w.f !== f || w.i !== i) meet(w.a, w.b, w.t, false);
    for (const e of edge) if (!e.open) meet(e.a, e.b, 0, true);
    return Math.max(0, Math.min(0.4, best));
  };
  // curtains hang from a rail under the ceiling down to the floor, and stay whole: they are thin enough to look through
  const cloth = new THREE.MeshStandardMaterial({ color: "#e6cdbb", transparent: true, opacity: 0.34, side: THREE.DoubleSide, roughness: 1, depthWrite: false }), rail = mat("#7f8a93", { metalness: 0.4, roughness: 0.45 });
  for (const f of feats) {
    if (f.type !== "wall" && f.type !== "curtain") continue;
    const o = featureOutline(f), pts = f.vertices_m && f.vertices_m.length >= 2 ? f.vertices_m : o ? outlinePolygon(o) : [], line = o && !isOpen(o) && pts.length > 2 ? [...pts, pts[0]] : pts;
    if (f.type === "wall") {
      const counter = /counter|low/i.test(f.label ?? ""), t = (f.width_m ?? 0.15) / 2;
      for (let i = 1; i < line.length; i++) {
        const [p, q] = [line[i - 1], line[i]], L = Math.hypot(q[0] - p[0], q[1] - p[1]);
        if (L < 0.004) continue;
        const u: Vec = [(q[0] - p[0]) / L, (q[1] - p[1]) / L], e0 = reach(p, [-u[0], -u[1]], f, i), e1 = reach(q, u, f, i);
        const a: Vec = [p[0] - u[0] * e0, p[1] - u[1] * e0], b: Vec = [q[0] + u[0] * e1, q[1] + u[1] * e1], n: Vec = [-u[1] * t, u[0] * t];
        const h = counter ? 1.1 : H;
        block([[a[0] - n[0], a[1] - n[1]], [b[0] - n[0], b[1] - n[1]], [a[0] + n[0], a[1] + n[1]], [b[0] + n[0], b[1] + n[1]]], h, counter ? 1.1 : 1.1, 0, { nx: 0, ny: 0, cx: (a[0] + b[0]) / 2, cy: (a[1] + b[1]) / 2 });
      }
      continue;
    }
    const pos: number[] = [], idx: number[] = [], bars: THREE.BufferGeometry[] = []; let s = 0, n = 0;
    for (let i = 1; i < line.length; i++) {
      const [x1, y1] = line[i - 1], [x2, y2] = line[i], L = Math.hypot(x2 - x1, y2 - y1), m = Math.max(1, Math.ceil(L / 0.05));
      bars.push(new THREE.BoxGeometry(L + 0.02, 0.035, 0.035).rotateY(-Math.atan2(y2 - y1, x2 - x1)).translate((x1 + x2) / 2, H - 0.018, (y1 + y2) / 2));
      for (let k = i === 1 ? 0 : 1; k <= m; k++) {
        const w = 0.045 * Math.sin(((s + (k / m) * L) / 0.26) * 2 * Math.PI), x = x1 + ((x2 - x1) * k) / m - ((y2 - y1) / (L || 1)) * w, y = y1 + ((y2 - y1) * k) / m + ((x2 - x1) / (L || 1)) * w;
        pos.push(x, 0.02, y, x, H - 0.035, y); if (n) idx.push(2 * n - 2, 2 * n - 1, 2 * n, 2 * n, 2 * n - 1, 2 * n + 1); n++;
      }
      s += L;
    }
    if (n < 2) continue;
    const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
    add(g, cloth, group, false).renderOrder = 3; add(merge(bars), rail, group, false);
  }

  /* doors: a frame in the wall and leaves that open when someone comes; they keep their height when walls are lowered */
  const pane = mat("#a9cfe0", { transparent: true, opacity: 0.32, roughness: 0.12, side: THREE.DoubleSide, depthWrite: false }), solid = mat("#c9c2b6"), steel = mat("#3c444c", { metalness: 0.35, roughness: 0.5 }), grip = mat("#d5dadd", { metalness: 0.8, roughness: 0.25 });
  for (const f of doors) {
    const w = f.width_m ?? 1.2, sw = f.swing ?? 1, hinges = f.hinge === "end" ? [w / 2] : f.hinge === "both" || w > 1.3 ? [-w / 2, w / 2] : [-w / 2];
    let ang = f.rotation_deg;
    if (ang == null) { let bd = Infinity; for (const e of edge) for (const tol of [0.05, 0.3, 1]) if (tol < bd && near([f.x!, f.y!], [e.a[0], e.a[1], e.b[0], e.b[1]], tol)) { bd = tol; ang = (Math.atan2(e.uy, e.ux) * 180) / Math.PI; } }
    const r = ((ang ?? 0) * Math.PI) / 180, dx = Math.cos(r), dy = Math.sin(r);
    // the frame sits in the middle of the wall it belongs to, and is as deep as that wall
    let depth = 0.12, sx = 0, sy = 0, bd = 0.5 + w / 2;
    for (const e of edge) {
      if (e.open || Math.abs(e.ux * dx + e.uy * dy) < 0.97) continue;
      const off = (f.x! - e.a[0]) * e.nx + (f.y! - e.a[1]) * e.ny, along = (f.x! - e.a[0]) * e.ux + (f.y! - e.a[1]) * e.uy, d = Math.max(0, -along, along - e.L);
      if (Math.abs(off) < 0.1 && d < bd) { bd = d; depth = TH; sx = e.nx * (TH / 2 - off); sy = e.ny * (TH / 2 - off); }
    }
    for (const q of inner) {
      const L = Math.hypot(q.b[0] - q.a[0], q.b[1] - q.a[1]) || 1, ux = (q.b[0] - q.a[0]) / L, uy = (q.b[1] - q.a[1]) / L;
      if (Math.abs(ux * dx + uy * dy) < 0.97 || Math.abs((f.x! - q.a[0]) * uy - (f.y! - q.a[1]) * ux) > 0.1) continue;
      const along = (f.x! - q.a[0]) * ux + (f.y! - q.a[1]) * uy, d = Math.max(0, -along, along - L);
      if (d < bd) { bd = d; depth = 2 * q.t; sx = sy = 0; }
    }
    depth = Math.max(0.1, depth) + 0.03;
    const g = new THREE.Group(); g.position.set(f.x! + sx, 0, f.y! + sy); g.rotation.y = -r; group.add(g);
    const J = 0.055, HD = 2.1;
    add(merge([box(J, HD, depth, -w / 2 + J / 2, HD / 2, 0), box(J, HD, depth, w / 2 - J / 2, HD / 2, 0), box(w, 0.06, depth, 0, HD + 0.03, 0), box(w - 2 * J, 0.012, depth, 0, 0.007, 0)]), steel, g);
    for (const hx of hinges) {
      const two = hinges.length === 2, L = (two ? w / 2 : w - J) - J - 0.008, pv = new THREE.Group(), dir = hx < 0 ? 1 : -1, bx = (x: number, y: number, z: number, cx: number, cy: number) => box(x, y, z, dir * cx, cy, 0);
      pv.position.x = hx + dir * (J + 0.004); g.add(pv);
      if (f.staff_only) add(bx(L, HD - 0.03, 0.045, L / 2, HD / 2 + 0.005), solid, pv);
      else {
        const S = 0.075;
        add(merge([bx(S, HD - 0.03, 0.045, S / 2, HD / 2 + 0.005), bx(S, HD - 0.03, 0.045, L - S / 2, HD / 2 + 0.005), bx(L - 2 * S, S, 0.045, L / 2, HD - 0.05), bx(L - 2 * S, 0.2, 0.045, L / 2, 0.12)]), steel, pv);
        add(bx(L - 2 * S, HD - 0.33, 0.012, L / 2, 0.22 + (HD - 0.33) / 2 - 0.02), pane, pv, false);
      }
      const bars: THREE.BufferGeometry[] = [];
      for (const z of [-1, 1]) bars.push(...(f.staff_only ? [box(0.13, 0.02, 0.02, dir * (L - 0.12), 1.03, z * 0.06), box(0.02, 0.02, 0.05, dir * (L - 0.065), 1.03, z * 0.04)] : [box(0.022, 0.6, 0.022, dir * (L - 0.11), 1.1, z * 0.07), box(0.02, 0.02, 0.06, dir * (L - 0.11), 0.86, z * 0.045), box(0.02, 0.02, 0.06, dir * (L - 0.11), 1.34, z * 0.045)]));
      add(merge(bars), grip, pv);
      leaves.push({ pivot: pv, x: f.x!, y: f.y!, dir: -dir * sw, open: 0, staff: !!f.staff_only });
    }
  }

  /* columns, lifts, stairs, counters and machines */
  const facing = (f: Feature): Vec => {
    const s = pb.servers.find((q) => q.fid === f.id && q.front);
    if (!s?.front) return [0, 1];
    const v: Vec = [s.front[0] - f.x!, s.front[1] - f.y!];
    return v;
  };
  const place = (f: Feature, ang: number) => { const g = new THREE.Group(); g.position.set(f.x!, 0, f.y!); g.rotation.y = (-ang * Math.PI) / 180; group.add(g); return g; };
  const wallAngle = (f: Feature) => { let best = 0, bd = Infinity; for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length], dx = b[0] - a[0], dy = b[1] - a[1], u = Math.max(0, Math.min(1, ((f.x! - a[0]) * dx + (f.y! - a[1]) * dy) / (dx * dx + dy * dy || 1))), d = Math.hypot(f.x! - a[0] - u * dx, f.y! - a[1] - u * dy); if (d < bd) { bd = d; best = (Math.atan2(dy, dx) * 180) / Math.PI; } } return best; };
  /** +1 when people stand on the local +y side of the counter, -1 on the other */
  const sideOf = (f: Feature, ang: number) => { const [vx, vy] = facing(f), r = (ang * Math.PI) / 180; return -vx * Math.sin(r) + vy * Math.cos(r) >= 0 ? 1 : -1; };
  const seen: Vec[] = [];
  for (const f of feats) {
    if (f.x == null || f.y == null) continue;
    if (f.type === "column") {
      const col = mat("#b9b6b0"), part = (z0: number, z1: number, to: THREE.Group) => { const o = add(f.width_m ? box(f.width_m, z1 - z0, f.width_m, 0, (z0 + z1) / 2, 0) : new THREE.CylinderGeometry(f.radius_m ?? 0.3, f.radius_m ?? 0.3, z1 - z0, 20).translate(0, (z0 + z1) / 2, 0), col, to); o.position.set(f.x!, 0, f.y!); };
      const up = new THREE.Group(); part(0, 1.05, group); part(1.05, H, up); fades(up, { nx: 0, ny: 0, cx: f.x, cy: f.y });
    } else if (f.type === "elevator") {
      const w = f.width_m ?? 2, d = f.depth_m ?? 2.2, g = place(f, f.rotation_deg ?? 0);
      const body = mat("#8f9aa8"), leafs = mat("#c9d1d9", { metalness: 0.5, roughness: 0.35 }), up = new THREE.Group();
      for (const [z0, z1, to] of [[0, 1.3, g], [1.3, 2.4, up]] as const) { add(box(w, z1 - z0, d, 0, (z0 + z1) / 2, 0), body, to); const t = Math.min(2, z1), m = (z0 + t) / 2; add(merge([box(w * 0.36, t - z0, 0.02, -w * 0.19, m, d / 2 + 0.01), box(w * 0.36, t - z0, 0.02, w * 0.19, m, d / 2 + 0.01)]), leafs, to); }
      up.position.copy(g.position); up.rotation.copy(g.rotation); fades(up, { nx: 0, ny: 0, cx: f.x, cy: f.y }); note("Lift", f.x, f.y, 1.6);
    } else if (f.type === "stairs") stairs(f);
    else if (f.type === "food_line" || f.type === "food_counter" || f.type === "dish_return") {
      const ang = f.rotation_deg ?? wallAngle(f), w = f.width_m ?? 3, d = f.depth_m ?? 0.9, g = place(f, ang), s = sideOf(f, ang);
      add(box(w, 0.88, d, 0, 0.44, 0), mat(f.type === "dish_return" ? "#7f8c8d" : "#e4dccf"), g); add(box(w + 0.04, 0.04, d + 0.04, 0, 0.9, 0), mat("#c3c9ce", { metalness: 0.5, roughness: 0.35 }), g);
      const it: THREE.BufferGeometry[] = [];
      if (f.type === "dish_return") {
        it.push(paint(box(w - 0.1, 0.03, d * 0.5, 0, 0.935, 0), "#3b4046"));
        for (let k = 0; k < Math.floor(w / 0.75); k++) it.push(paint(box(0.42, 0.02, 0.3, -w / 2 + 0.5 + k * 0.75, 0.96, 0), "#7a4b35"), paint(new THREE.CylinderGeometry(0.1, 0.08, 0.02, 14).translate(-w / 2 + 0.45 + k * 0.75, 0.98, 0), "#fbfaf6"));
        add(box(w, 0.22, 0.05, 0, 1.03, -s * (d / 2 - 0.03)), mat("#aab2b8"), g);
      } else {
        const food = ["#c9713a", "#7da24e", "#e2b34a", "#b8483a", "#d9c08a", "#8c5a3a"], n = Math.max(2, Math.floor(w / 0.48));
        for (let k = 0; k < n; k++) { const x = -w / 2 + (w * (k + 0.5)) / n; it.push(paint(box(w / n - 0.05, 0.03, d * 0.5, x, 0.925, 0), "#9aa1a7"), paint(box(w / n - 0.1, 0.04, d * 0.42, x, 0.945, 0), food[(k + (f.id.charCodeAt(1) || 0)) % food.length])); }
        add(box(w, 0.34, 0.015, 0, 1.28, 0).rotateX(0), glass, g, false); add(merge([box(0.03, 0.55, 0.03, -w / 2 + 0.03, 1.17, 0), box(0.03, 0.55, 0.03, w / 2 - 0.03, 1.17, 0), box(w, 0.03, d * 0.45, 0, 1.46, 0)]), frame, g);
      }
      add(merge(it), vmat(), g);
      const name = pb.menu?.servers[f.id] ? `${pb.menu.servers[f.id]} · ${(pb.menu.by_slot[pb.menu.servers[f.id]] ?? [f.label ?? ""])[0]}` : f.label ?? (f.type === "dish_return" ? "Dish return" : "Food");
      note(name.length > 26 ? `${name.slice(0, 25)}…` : name, f.x, f.y, 1.85);
    } else if (f.type === "cashier_lane") {
      const w = f.width_m ?? 1.2, L = f.length_m ?? 8, g = place(f, f.rotation_deg ?? 0), side = f.side_station ?? true, cashL = Math.min(1, L * 0.15), sideL = side ? Math.min(1.6, L * 0.2) : 0;
      const rail: THREE.BufferGeometry[] = [paint(box(w * 0.5, 0.06, L - cashL, 0, 0.86, -cashL / 2), "#b9c0c6"), paint(box(w * 0.4, 0.82, L - cashL - 0.2, 0, 0.42, -cashL / 2), "#d8cfc1"), paint(box(w * 0.7, 0.9, cashL, 0, 0.45, L / 2 - cashL / 2), "#8a5a34"),
        paint(box(0.36, 0.26, 0.05, 0, 1.12, L / 2 - cashL / 2), "#22262b"), paint(box(0.3, 0.08, 0.3, 0, 0.95, L / 2 - cashL / 2), "#3b4046")];
      if (side) for (let k = 0; k < 4; k++) rail.push(paint(new THREE.CylinderGeometry(0.11, 0.08, 0.08, 14).translate(0, 0.94, -L / 2 + 0.2 + (k * sideL) / 4), ["#7da24e", "#e2b34a", "#f3e6e1", "#c9713a"][k]));
      add(merge(rail), vmat(), g);
      const r = ((f.rotation_deg ?? 0) * Math.PI) / 180, qs = f.queue_side_deg != null ? (f.queue_side_deg * Math.PI) / 180 : r, tx = f.x - Math.sin(r) * (L / 2 - cashL / 2), ty = f.y + Math.cos(r) * (L / 2 - cashL / 2);
      cashiers.push({ fid: f.id, x: tx - Math.cos(qs) * (w / 2 + 0.1), y: ty - Math.sin(qs) * (w / 2 + 0.1), face: qs });
      note(f.label ?? "Cashier", tx, ty, 1.75);
    } else if (f.type === "tray_station") {
      const w = f.width_m ?? 0.5, g = place(f, 0), p = [paint(box(w, 0.7, w * 0.8, 0, 0.35, 0), "#98a2aa")];
      for (let k = 0; k < 9; k++) p.push(paint(box(w * 0.92, 0.018, w * 0.72, 0, 0.72 + k * 0.03, 0), k % 2 ? "#7a4b35" : "#8c5941"));
      add(merge(p), vmat(), g);
      if (!seen.some(([a, b]) => Math.hypot(a - f.x!, b - f.y!) < 1.6)) note("Trays", f.x, f.y, 1.35);
      seen.push([f.x, f.y]);
    } else if (f.type === "station") station(f);
  }

  function station(f: Feature) {
    const k = f.station_kind ?? "dessert", ang = f.rotation_deg ?? wallAngle(f), w = f.width_m ?? 1.6, d = f.depth_m ?? 0.8, g = place(f, ang), s = sideOf(f, ang), col = STATION_COLOR[k] ?? "#c9b79c";
    if (s < 0) g.rotation.y += Math.PI;      // from here on people stand on the +z side
    const p: THREE.BufferGeometry[] = []; let top = 1.3;
    if (k === "vending") {
      top = 2.1; p.push(paint(box(w, 1.85, d, 0, 0.925, 0), "#565b64"), paint(box(w * 0.2, 0.5, 0.02, w * 0.36, 1.15, d / 2 + 0.005), "#8a9097"));
      add(box(w * 0.66, 1.3, 0.02, -w * 0.12, 1.12, d / 2 + 0.005), new THREE.MeshStandardMaterial({ color: "#eaf6ff", emissive: "#bfe3ff", emissiveIntensity: 0.55 }), g, false);
      const sn = ["#c23b32", "#e2b34a", "#4f9150", "#2f6f9f", "#d9774f"]; for (let r = 0; r < 5; r++) for (let q = 0; q < 4; q++) p.push(paint(box(w * 0.11, 0.13, 0.03, -w * 0.36 + q * w * 0.16, 0.6 + r * 0.25, d / 2 + 0.025), sn[(r * 3 + q * 2) % 5]));
    } else if (k === "coffee" && w < 1) {
      top = 1.85; p.push(paint(box(w, 0.85, d, 0, 0.425, 0), "#6b4a33"), paint(box(w * 0.85, 0.72, d * 0.8, 0, 1.21, 0), "#4d4743"), paint(box(w * 0.5, 0.18, 0.02, 0, 1.42, d * 0.41), "#9fd3c7"), paint(box(w * 0.4, 0.02, 0.14, 0, 0.98, d * 0.42), "#8f969c"), paint(new THREE.CylinderGeometry(0.035, 0.028, 0.09, 10).translate(0, 1.035, d * 0.44), "#fbfaf6"));
    } else if (k === "water") {
      p.push(paint(box(w, 0.9, d, 0, 0.45, 0), "#b9d6e2"), paint(box(w * 0.8, 0.03, d * 0.7, 0, 0.91, 0), "#e9f2f6"), paint(new THREE.TorusGeometry(0.09, 0.014, 6, 12, Math.PI).translate(0, 1.03, 0), "#8f9aa3"), paint(new THREE.CylinderGeometry(0.014, 0.014, 0.12, 6).translate(-0.09, 0.97, 0), "#8f9aa3"));
    } else if (k === "topup") {
      top = 1.75; p.push(paint(box(w, 1.5, d, 0, 0.75, 0), "#1f7f6d"), paint(box(w * 0.6, 0.26, 0.02, 0, 1.22, d / 2 + 0.005), "#d6f3ea"), paint(box(w * 0.4, 0.04, 0.03, 0, 0.95, d / 2 + 0.01), "#22262b"));
    } else {
      p.push(paint(box(w, 0.86, d, 0, 0.43, 0), "#e6dccb"), paint(box(w + 0.03, 0.04, d + 0.03, 0, 0.88, 0), "#a98a63"));
      const n = Math.max(2, Math.floor(w / 0.3)); for (let q = 0; q < n; q++) p.push(paint(k === "cutlery" ? box(0.16, 0.14, 0.26, -w / 2 + (w * (q + 0.5)) / n, 0.97, 0) : new THREE.SphereGeometry(0.085, 10, 7).scale(1.2, 0.6, 1).translate(-w / 2 + (w * (q + 0.5)) / n, 0.94, 0), q % 2 ? col : new THREE.Color(col).multiplyScalar(0.8).getStyle()));
      if (k === "coffee") p.push(paint(box(0.4, 0.45, 0.32, w * 0.25, 1.12, 0), "#4d4743"));
    }
    add(merge(p), vmat(), g);
    note(STATION_LABEL[k] ?? f.label ?? k, f.x!, f.y!, top);
  }

  function portal(at: Vec, pts: THREE.Vector3[]) { let len = 0; for (let i = 1; i < pts.length; i++) len += pts[i].distanceTo(pts[i - 1]); portals.set(portalKey(at), { pts, len }); }
  function stairs(f: Feature) {
    const lx = f.landing_x ?? f.x!, ly = f.landing_y ?? f.y!, drop = 2.9, sm = mat("#c9c2b7"), rail = mat("#7f8a93", { transparent: true, opacity: 0.45 });
    if (f.capacity_ppm) {
      const r = f.radius_m ?? 1.4, a0 = Math.atan2(ly - f.y!, lx - f.x!), n = 16, turn = Math.PI * 1.75, st: THREE.BufferGeometry[] = [], pts = [new THREE.Vector3(lx, 0, ly), new THREE.Vector3(f.x! + Math.cos(a0) * r, 0, f.y! + Math.sin(a0) * r)];
      for (let k = 0; k < n; k++) {
        const s = new THREE.Shape(), a = a0 + (turn * k) / n, b = a + (turn / n) * 1.12;
        s.moveTo(Math.cos(a) * 0.2, Math.sin(a) * 0.2); s.lineTo(Math.cos(a) * (r - 0.03), Math.sin(a) * (r - 0.03)); s.lineTo(Math.cos(b) * (r - 0.03), Math.sin(b) * (r - 0.03)); s.lineTo(Math.cos(b) * 0.2, Math.sin(b) * 0.2); s.closePath();
        const z = -(drop * (k + 0.5)) / n;
        st.push(new THREE.ExtrudeGeometry(s, { depth: 0.05, bevelEnabled: false }).rotateX(Math.PI / 2).translate(f.x!, z, f.y!));
        pts.push(new THREE.Vector3(f.x! + Math.cos(a + turn / n / 2) * r * 0.62, z, f.y! + Math.sin(a + turn / n / 2) * r * 0.62));
      }
      add(merge(st.map((q) => (q.index ? q.toNonIndexed() : q))), sm); add(new THREE.CylinderGeometry(0.16, 0.16, drop + 1, 14).translate(f.x!, -drop / 2 + 0.5, f.y!), mat("#5d666f"));
      // glass railing round the opening, open towards the landing (three's cylinder angle runs from +z towards +x)
      const gap = 0.75, t0 = Math.PI / 2 - a0 + gap / 2;
      add(new THREE.CylinderGeometry(r + 0.03, r + 0.03, 1, 40, 1, true, t0, Math.PI * 2 - gap).translate(f.x!, 0.5, f.y!), new THREE.MeshStandardMaterial({ color: "#9fb6c4", transparent: true, opacity: 0.25, side: THREE.DoubleSide, depthWrite: false }), group, false);
      portal([lx, ly], pts); note(f.label?.replace(/ \(.*/, "") ?? "Stairs", f.x!, f.y!, 1.3);
      return;
    }
    const w = f.width_m ?? 3, d = f.depth_m ?? 4, dx = lx - f.x!, dy = ly - f.y!, alongX = Math.abs(dx) / w >= Math.abs(dy) / d, run = alongX ? w : d, wide = alongX ? d : w, sx = alongX ? Math.sign(dx) || 1 : 0, sy = alongX ? 0 : Math.sign(dy) || 1, n = Math.max(8, Math.round(run / 0.32)), st: THREE.BufferGeometry[] = [];
    const g = new THREE.Group(); g.position.set(f.x!, 0, f.y!); g.rotation.y = -((f.rotation_deg ?? 0) * Math.PI) / 180; group.add(g);
    for (let k = 0; k < n; k++) { const off = run / 2 - (run * (k + 0.5)) / n, z = -(drop * (k + 0.6)) / n; st.push(box(alongX ? run / n + 0.02 : wide, 0.2, alongX ? wide : run / n + 0.02, sx * off, z - 0.1, sy * off)); }
    add(merge(st), sm, g);
    const rl = alongX ? [box(run, 1, 0.03, 0, 0.5, wide / 2), box(run, 1, 0.03, 0, 0.5, -wide / 2), box(0.03, 1, wide, -sx * run / 2, 0.5, 0)] : [box(0.03, 1, run, wide / 2, 0.5, 0), box(0.03, 1, run, -wide / 2, 0.5, 0), box(wide, 1, 0.03, 0, 0.5, -sy * run / 2)];
    add(merge(rl), rail, g, false);
    const top = new THREE.Vector3(f.x! + sx * run / 2, 0, f.y! + sy * run / 2);
    portal([lx, ly], [new THREE.Vector3(lx, 0, ly), top, new THREE.Vector3(f.x! - sx * run / 2, -drop, f.y! - sy * run / 2)]);
    note(f.role === "entrance" ? "Stairs up (in)" : f.role === "exit" ? "Stairs down (out)" : "Stairs", f.x!, f.y!, 1.35, true);
  }
  /* level doors: people come from and go to a little way outside */
  for (const at of [...pb.entrances, ...pb.exits]) {
    if (portals.has(portalKey(at))) continue;
    let f: Feature | null = null, bd = 2.5;
    for (const q of doors) { const e = Math.hypot(q.x! - at[0], q.y! - at[1]); if (q.role !== "internal" && e < bd) { bd = e; f = q; } }
    if (!f) continue;
    let nx = 0, ny = 0, b2 = Infinity;
    for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < 0.2) continue; for (const tol of [0.05, 0.2, 0.6]) if (tol < b2 && near([f.x!, f.y!], [a[0], a[1], b[0], b[1]], tol)) { b2 = tol; nx = ((b[1] - a[1]) / L) * out; ny = (-(b[0] - a[0]) / L) * out; } }
    portal(at, [new THREE.Vector3(at[0], 0, at[1]), new THREE.Vector3(f.x!, 0, f.y!), new THREE.Vector3(f.x! + nx * 1.8, 0, f.y! + ny * 1.8)]);
    if (nx || ny) { const mg = add(box(2.4, 0.2, 2.2, 0, -0.105, 0), mat("#d8d0c4"), group, false); mg.position.set(f.x! + nx * 1.1, 0, f.y! + ny * 1.1); mg.rotation.y = -Math.atan2(ny, nx) + Math.PI / 2; note("Entrance", f.x! + nx * 0.4, f.y! + ny * 0.4, 2.4, true); }
  }
  group.add(labels);

  const cur = new Map<Wall, number>();
  return {
    group, labels, floorGeo, portals, cashiers,
    updateWalls(cam, center, cut, dt) {
      let busy = false;
      const vx = cam.x - center.x, vz = cam.z - center.z, vl = Math.hypot(vx, vz) || 1;
      const steep = Math.atan2(cam.y, vl) > 1.25, inside = cam.y < 2.4;
      cloth.opacity = cut ? 0.34 : 0.55;
      for (const w of walls) {
        const now = cur.get(w); let want = 1;
        if (cut) {
          // an outer wall goes when the camera is on its outer side (a little later on the way back, so it doesn't flicker
          // at the edge), a wall inside the room whenever one looks in from above
          if (w.nx || w.ny) want = steep || (cam.x - w.cx) * w.nx + (cam.z - w.cy) * w.ny > (now != null && now < 0.5 ? -0.4 : 0.2) ? 0 : 1;
          else want = inside ? 1 : 0;
        }
        const nx = now == null || Math.abs(want - now) < 0.01 ? want : now + (want - now) * (1 - Math.exp(-dt * 7));
        if (nx !== want) busy = true;
        if (nx === now) continue;
        cur.set(w, nx);
        w.o.visible = nx > 0; if (w.rim) w.rim.visible = nx < 0.6;
        const solid = nx >= 1;
        for (const { m, a } of w.mats) { const see = !solid || a < 1; if (m.transparent !== see) { m.transparent = see; m.needsUpdate = true; } m.opacity = a * nx; m.depthWrite = solid && a >= 1; }
        w.o.traverse((q) => { if ((q as THREE.Mesh).isMesh && q.userData.shade == null) q.userData.shade = q.castShadow; q.castShadow = !!q.userData.shade && nx > 0.5; });
      }
      return busy;
    },
    updateDoors(people, dt) {
      let busy = false;
      for (const l of leaves) {
        const near = people.some((p) => p.seat == null && (l.staff ? p.staff || p.pose === "carry" || p.pose === "grab" : p.pose === "walk" || p.pose === "carry" || p.pose === "tray") && Math.abs(p.x - l.x) < 1.3 && Math.abs(p.y - l.y) < 1.3 && Math.hypot(p.x - l.x, p.y - l.y) < 1.3);
        // pushed open quickly, pulled shut slowly by its closer
        const want = near ? 1 : 0, nx = Math.max(0, Math.min(1, l.open + Math.sign(want - l.open) * Math.min(Math.abs(want - l.open), dt * (near ? 2.4 : 0.55) * (0.25 + Math.min(1, 3 * (near ? 1 - l.open : l.open))))));
        if (Math.abs(want - nx) > 1e-3) busy = true;
        l.open = nx; l.pivot.rotation.y = l.dir * nx * nx * (3 - 2 * nx) * 1.5;
      }
      return busy;
    },
  };
}

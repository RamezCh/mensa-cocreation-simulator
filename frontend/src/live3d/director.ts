import * as THREE from "three";
import type { Item, Layout, Playback } from "../types";
import { seatsNow } from "../util";
import { cellCenter, cellOf, nearestFree, pathLength, pointAlong, type NavGrid, type PathFinder, type Pt } from "../movement";
import { isModular, itemMatrix, seatAt, type Seat } from "./furniture";
import type { Actor, Pose } from "./people";
import { portalKey, type Portal } from "./room";

/** Where a person is at the start or end of a minute (filled in by LiveView, shared with the 2D plan). */
export interface Spot { p: Pt; item: number; b: number; n: number; q?: Pt; state: string }
/** One person during one simulated minute. */
export interface Move {
  key: string; gi: number; k: number; path: Pt[]; L: number; v: number; delay: number; enter: boolean; leave: boolean; color: string;
  a?: Spot; b?: Spot;
}
export interface MinuteInput {
  m0: number; pb: Playback; layout: Layout; moves: Move[];
  itemsA: Item[]; itemsB: Item[]; extra: number[];
  finder: PathFinder | null; nav: NavGrid | null; mensa: boolean;
  rotOf: (i: number, m: number) => number | undefined;
}

interface Push { i: number; t0: number; t1: number; x: number; y: number; face: number; before: boolean }
interface Walker {
  key: string; gi: number; k: number; n: number; path: Pt[]; L: number; v: number; t0: number; shirt: string;
  stateA: string | null; stateB: string | null; seatA: Seat | null; seatB: Seat | null; faceA: number | null; faceB: number | null;
  inn?: Portal; out?: Portal; carry?: [number, number]; push?: Push; tray: boolean; bag: boolean; mensa: boolean; first: boolean;
}
interface ChairEvent { item: number; delta: number; w: Walker; d: number }

export interface Frame {
  actors: Actor[];
  /** chairs in people's hands: matrix and colour */
  carried: THREE.Matrix4[];
  /** furniture that is not (yet) where the plan has it: item index -> pose */
  poses: Map<number, THREE.Matrix4>;
  /** chairs pulled up to or taken from each item so far; changes when `chairStep` changes */
  extra: number[];
  chairStep: number;
}

const PUSH_S = 4.5;
const hash = (n: number) => { const h = Math.imul(n + 7, 2654435761) >>> 0; return ((h ^ (h >>> 15)) >>> 0) / 4294967296; };

function poseOf(state: string | null, seated: boolean, first: boolean): Pose {
  switch (state) {
    case "EATING": return "eat";
    case "WORKING": return "work";
    case "CO_CREATING": return "team";
    case "SOCIALIZING": return "talk";
    case "CALL": return "call";
    case "AT_STATION": return first ? "use" : "queue";
    case "QUEUE_FOOD": case "QUEUE_CASHIER": case "RETURNING_DISHES": case "ON_STAIRS": return "queue";
    default: return seated ? "talk" : "stand";
  }
}
function along3(p: Portal, s: number): [THREE.Vector3, THREE.Vector3] {
  for (let i = 1; i < p.pts.length; i++) {
    const L = p.pts[i].distanceTo(p.pts[i - 1]);
    if (s <= L || i === p.pts.length - 1) return [p.pts[i - 1].clone().lerp(p.pts[i], Math.min(1, s / (L || 1))), p.pts[i].clone().sub(p.pts[i - 1])];
    s -= L;
  }
  return [p.pts[0].clone(), new THREE.Vector3(1, 0, 0)];
}
export function carriedMatrix(x: number, y: number, z: number, heading: number, ahead = 0.42, up = 0.42): THREE.Matrix4 {
  return new THREE.Matrix4().makeRotationY(Math.PI / 2 - heading).setPosition(x + Math.cos(heading) * ahead, z + up, y + Math.sin(heading) * ahead);
}
/** Turn and move a rigid piece from one pose to another, lifting it a little on the way. */
function blend(a: THREE.Matrix4, b: THREE.Matrix4, f: number, lift: number): THREE.Matrix4 {
  const pa = new THREE.Vector3(), pb = new THREE.Vector3(), qa = new THREE.Quaternion(), qb = new THREE.Quaternion(), s = new THREE.Vector3();
  a.decompose(pa, qa, s); b.decompose(pb, qb, s);
  const e = f < 0.5 ? 2 * f * f : 1 - (-2 * f + 2) ** 2 / 2;
  // the origin is at the foot of the chair: keep the middle of the piece on a smooth line instead
  const mid = new THREE.Vector3(0, 0.6, 0), ca = mid.clone().applyQuaternion(qa).add(pa), cb = mid.clone().applyQuaternion(qb).add(pb);
  const q = qa.clone().slerp(qb, e), c = ca.lerp(cb, e); c.y += lift * Math.sin(Math.PI * e);
  return new THREE.Matrix4().compose(c.sub(mid.applyQuaternion(q)), q, new THREE.Vector3(1, 1, 1));
}

/** Stored pieces on the same spot are a stack. */
export function stackOffsets(items: Item[]): number[] {
  const n = new Map<string, number>();
  return items.map((it) => {
    if (!it.stored) return 0;
    const k = `${it.x_m.toFixed(2)},${it.y_m.toFixed(2)}`, c = n.get(k) ?? 0;
    n.set(k, c + 1);
    return c * (isModular(it) ? 0.62 : 0.13);
  });
}

/** Turns one recorded minute into what each person does second by second: walk, sit down, fetch or bring back a chair,
 *  stand a modular chair up or lay it down. The recording fixes where everyone is at the start and end of the minute and
 *  which furniture changes; who of a group does the carrying and in which second is staged here. */
export class Minute {
  readonly m0: number;
  private walkers: Walker[] = [];
  private events: ChairEvent[] = [];
  constructor(private inp: MinuteInput, portals: Map<string, Portal>, trayFrom: Map<number, [number, number]>) {
    const { pb, m0, moves, layout, itemsA, itemsB, extra, finder, nav } = inp, poly = layout.room.vertices_m;
    this.m0 = m0;
    const seat = (s: Spot | undefined, items: Item[], m: number) => (s && s.item >= 0 && items[s.item] ? seatAt(items, s.item, s.b, s.n, poly, inp.rotOf(s.item, m)) : null);
    const face = (s: Spot | undefined) => (s?.q ? Math.atan2(-s.q[1], -s.q[0]) : null);
    const byKey = new Map<string, Walker>();
    for (const mv of moves) {
      const seatA = seat(mv.a, itemsA, m0), seatB = seat(mv.b, itemsB, m0 + 1), tr = trayFrom.get(mv.gi);
      const path = mv.path.slice();
      if (seatA) path[0] = [seatA.x, seatA.y];
      if (seatB) path[path.length - 1] = [seatB.x, seatB.y];
      const w: Walker = {
        key: mv.key, gi: mv.gi, k: mv.k, n: pb.groups[mv.gi][1], path, L: mv.L > 0 ? pathLength(path) : 0, v: mv.v, t0: mv.delay, shirt: mv.color,
        stateA: mv.a?.state ?? null, stateB: mv.b?.state ?? null, seatA, seatB, faceA: face(mv.a), faceB: face(mv.b),
        inn: mv.enter ? portals.get(portalKey(mv.path[0])) : undefined, out: mv.leave ? portals.get(portalKey(mv.path[mv.path.length - 1])) : undefined,
        tray: !!tr && m0 >= tr[0] && m0 <= tr[1], bag: hash(mv.gi * 31 + mv.k) < 0.6, mensa: inp.mensa, first: mv.k === 0,
      };
      this.walkers.push(w); byKey.set(mv.key, w);
    }
    const used = new Set<Walker>();
    const reroute = (w: Walker, via: Pt): [number, number] => {
      const a = w.path[0], z = w.path[w.path.length - 1];
      const p1 = finder ? finder.path(a, via) : [a, via], p2 = finder ? finder.path(via, z) : [via, z], L1 = pathLength(p1);
      w.path = [...p1, ...p2.slice(1)]; w.L = pathLength(w.path); used.add(w);
      return [L1, w.L];
    };
    /* chairs fetched from another table or the storage room, and brought back */
    const store: Pt | null = pb.storage_xy ? (nav ? cellCenter(nav, nearestFree(nav, cellOf(nav, pb.storage_xy[0], pb.storage_xy[1]))) : pb.storage_xy) : null;
    const chairAt = (i: number, j: number): Pt | null => {
      if (i < 0) return store;
      const n = Math.max(1, seatsNow(itemsA[i], m0, extra[i] ?? 0)), s = itemsA[i] && seatAt(itemsA, i, Math.max(0, n - 1 - j), n, poly);
      return s ? [s.x, s.y] : null;
    };
    for (const [m, from, to, c] of pb.chair_carries ?? []) {
      if (m < m0 + 1) continue;
      if (m > m0 + 1) break;
      const free = moves.map((mv) => ({ mv, w: byKey.get(mv.key)! })).filter(({ w }) => !used.has(w)).sort((p, q) => q.mv.k - p.mv.k);
      const fetch = free.filter(({ mv }) => to >= 0 && mv.b?.item === to && mv.a?.item !== to), bring = free.filter(({ mv }) => from >= 0 && mv.a?.item === from && mv.b?.item !== from);
      for (let j = 0; j < c; j++) {
        if (fetch[j]) {
          const w = fetch[j].w, at = chairAt(from, j); if (!at) continue;
          const [d0, d1] = reroute(w, at); w.carry = [d0, d1]; w.tray = false;
          if (from >= 0) this.events.push({ item: from, delta: -1, w, d: d0 });
          this.events.push({ item: to, delta: 1, w, d: d1 - 0.01 });
        } else if (bring[j]) {
          const w = bring[j].w, at = to >= 0 ? (() => { const n = Math.max(1, seatsNow(itemsB[to], m0 + 1, (extra[to] ?? 0) + c)), s = seatAt(itemsB, to, n - 1 - j, n, poly); return [s.x, s.y] as Pt; })() : store;
          if (!at) continue;
          const [d1] = reroute(w, at); w.carry = [0, d1]; w.tray = false;
          this.events.push({ item: from, delta: -1, w, d: 0.001 });
          if (to >= 0) this.events.push({ item: to, delta: 1, w, d: d1 });
        }
      }
    }
    /* modular chairs stood up or laid down */
    for (const [m, i, , x, y] of pb.module_forms ?? []) {
      if (m < m0 + 1) continue;
      if (m > m0 + 1) break;
      if (!itemsA[i] || (itemsA[i].decor === itemsB[i].decor)) continue;
      let best: Walker | null = null, bd = 2.4, before = false;
      for (const w of this.walkers) {
        if (used.has(w) || w.push) continue;
        for (const [s, pre] of [[w.seatB, false], [w.seatA, true]] as [Seat | null, boolean][]) {
          if (!s) continue;
          // whoever arrives or leaves does it, rather than someone who stays seated
          const d = Math.hypot(s.x - x, s.y - y) + (w.L > 0 ? 0 : 1.2);
          if (d < bd) { bd = d; best = w; before = pre; }
        }
      }
      if (!best) continue;
      const s = (before ? best.seatA : best.seatB)!;
      let dx = s.x - x, dy = s.y - y; const dl = Math.hypot(dx, dy);
      if (dl < 0.2) { dx = Math.cos(s.face); dy = Math.sin(s.face); } else { dx /= dl; dy /= dl; }
      const px = x + dx * 0.78, py = y + dy * 0.78;
      best.push = { i, t0: 0, t1: 0, x: px, y: py, face: Math.atan2(y - py, x - px), before };
      if (best.L > 0) { if (before) best.path[0] = [px, py]; else best.path[best.path.length - 1] = [px, py]; best.L = pathLength(best.path); }
    }
    /* everything has to fit into the minute */
    for (const w of this.walkers) {
      const extraS = (w.push ? PUSH_S + 1 : 0) + (w.out ? w.out.len / w.v : 0), dist = w.L;
      if (w.L > 0) {
        w.v = Math.max(w.v, dist / Math.max(6, 57 - extraS));
        w.t0 = Math.max(0, Math.min(w.t0, 58 - extraS - dist / w.v));
      }
      if (w.push) {
        if (w.push.before) { w.push.t0 = w.t0; w.t0 += PUSH_S; } else w.push.t0 = w.L > 0 ? w.t0 + w.L / w.v : 14;
        w.push.t1 = w.push.t0 + PUSH_S;
      }
    }
  }

  /** The scene `tau` seconds into the minute. */
  at(tau: number): Frame {
    const { itemsA, itemsB, extra } = this.inp;
    const actors: Actor[] = [], carried: THREE.Matrix4[] = [], poses = new Map<number, THREE.Matrix4>();
    const dist = new Map<Walker, number>();
    for (const w of this.walkers) {
      const d = Math.max(0, Math.min(w.L, (tau - w.t0) * w.v)), end = w.t0 + (w.L > 0 ? w.L / w.v : 0);
      dist.set(w, d);
      const A: Actor = { key: w.key, x: 0, y: 0, z: 0, heading: 0, pose: "stand", seat: null, surface: null, shirt: w.shirt, k: w.k, n: w.n, gi: w.gi, bag: w.bag, mensa: w.mensa };
      const sit = (s: Seat, state: string | null) => {
        A.x = s.x; A.y = s.y; A.heading = s.face;
        if (s.play) { A.pose = s.play; return; }
        A.seat = s.h; A.surface = s.surface; A.pose = poseOf(state, true, w.first);
      };
      const p = w.push;
      if (p && tau >= p.t0 && tau < p.t1) {
        const s = p.before ? w.seatA! : w.seatB!, f = p.before ? Math.min(1, (tau - p.t0) / 0.8) : 1;
        A.x = s.x + (p.x - s.x) * f; A.y = s.y + (p.y - s.y) * f; A.heading = p.face; A.pose = "push";
      } else if (w.L > 0 && d > 0 && d < w.L) {
        const [x, y] = pointAlong(w.path, d), [x2, y2] = pointAlong(w.path, Math.min(w.L, d + 0.25)), [x1, y1] = pointAlong(w.path, Math.max(0, d - 0.05));
        A.x = x; A.y = y; A.heading = Math.atan2(y2 - y1, x2 - x1); A.pose = w.tray ? "tray" : "walk";
        if (w.carry && d >= w.carry[0] && d < w.carry[1]) { A.pose = "carry"; carried.push(carriedMatrix(x, y, 0, A.heading)); }
      } else if (d <= 0 && w.L > 0) {                         // not on the way yet
        if (w.inn) {
          const back = (w.t0 - tau) * w.v;
          if (back > w.inn.len) continue;
          const [q, dir] = along3(w.inn, back); A.x = q.x; A.y = q.z; A.z = q.y; A.heading = Math.atan2(-dir.z, -dir.x); A.pose = "walk";
        } else if (w.seatA) sit(w.seatA, w.stateA);
        else if (!w.stateA) continue;
        else { [A.x, A.y] = w.path[0]; const [nx, ny] = pointAlong(w.path, 0.4); A.heading = w.faceA ?? Math.atan2(ny - A.y, nx - A.x); A.pose = w.tray ? "tray" : poseOf(w.stateA, false, w.first); }
      } else {                                                 // arrived (or not moving this minute)
        if (!w.stateB) {
          if (!w.out) continue;
          const s = (tau - end) * w.v; if (s > w.out.len) continue;
          const [q, dir] = along3(w.out, s); A.x = q.x; A.y = q.z; A.z = q.y; A.heading = Math.atan2(dir.z, dir.x); A.pose = "walk";
        } else if (w.seatB) sit(w.seatB, w.L > 0 ? w.stateB : w.stateA ?? w.stateB);
        else { [A.x, A.y] = w.path[w.path.length - 1]; const [px, py] = pointAlong(w.path, Math.max(0, w.L - 0.4)); A.heading = w.faceB ?? Math.atan2(A.y - py, A.x - px); A.pose = w.tray ? "tray" : poseOf(w.stateB, false, w.first); }
      }
      if (A.pose === "tray") A.moving = w.L > 0 && d > 0 && d < w.L;
      actors.push(A);
      if (p) {
        const f = Math.max(0, Math.min(1, (tau - p.t0 - 0.8) / (PUSH_S - 1.2)));
        poses.set(p.i, blend(itemMatrix(itemsA[p.i]), itemMatrix(itemsB[p.i]), f, 0.12));
      }
    }
    let step = 0; let ex = extra;
    this.events.forEach((e, i) => { if ((dist.get(e.w) ?? 0) >= e.d && tau > 0) { if (ex === extra) ex = extra.slice(); ex[e.item] = (ex[e.item] ?? 0) + e.delta; step += 2 ** i; } });
    return { actors, carried, poses, extra: ex, chairStep: step };
  }
  walker(key: string) { return this.walkers.find((w) => w.key === key) ?? null; }
}

/* ------------------------------------------------------------ staff rearranging the furniture */

interface Leg { t0: number; t1: number; path: Pt[]; L: number; carry: number; pose: Pose }
interface Job { i: number; pick: number; drop: number; from: THREE.Matrix4; to: THREE.Matrix4 }
interface Shift { start: number; dur: number; crews: Leg[][]; jobs: Job[]; }

/** Staff with a furniture plan by time of day: a small crew comes in at the slot's start and moves piece after piece. */
export class Staff {
  private shifts: Shift[] = [];
  constructor(pb: Playback, slots: { start: number; items: Item[] }[], itemsAt: (m: number) => Item[], finderAt: (m: number) => PathFinder | null, layout: Layout) {
    const door: Pt = pb.entrances[0] ?? layout.room.vertices_m[0];
    for (const sl of slots.slice(1)) {
      const a = itemsAt(sl.start - 1), b = sl.items, sa = stackOffsets(a), sb = stackOffsets(b), f = finderAt(sl.start), todo: number[] = [];
      for (let i = 0; i < b.length; i++) if (a[i] && (Math.hypot(a[i].x_m - b[i].x_m, a[i].y_m - b[i].y_m) > 0.05 || a[i].decor !== b[i].decor || a[i].rotation_deg !== b[i].rotation_deg)) todo.push(i);
      if (!todo.length) continue;
      todo.sort((p, q) => sa[q] - sa[p]);                       // from the top of a stack
      const n = Math.min(5, Math.max(2, Math.ceil(todo.length / 5))), crews: Leg[][] = Array.from({ length: n }, () => []), jobs: Job[] = [];
      const at = crews.map((_, k) => ({ p: door, t: k * 1.2 }));
      const go = (k: number, to: Pt, v: number, carry: number) => {
        const path = f ? f.path(at[k].p, to) : [at[k].p, to], L = Math.max(0.01, pathLength(path));
        crews[k].push({ t0: at[k].t, t1: at[k].t + L / v, path, L, carry, pose: carry >= 0 ? "carry" : "walk" }); at[k].t += L / v; at[k].p = to;
      };
      const stay = (k: number, s: number) => { crews[k].push({ t0: at[k].t, t1: at[k].t + s, path: [at[k].p], L: 0, carry: -1, pose: "push" }); at[k].t += s; };
      const beside = (it: Item, from: Pt): Pt => { const dx = from[0] - it.x_m, dy = from[1] - it.y_m, l = Math.hypot(dx, dy) || 1; return [it.x_m + (dx / l) * 0.6, it.y_m + (dy / l) * 0.6]; };
      for (const i of todo) {
        let k = 0; for (let q = 1; q < n; q++) if (at[q].t < at[k].t) k = q;
        go(k, beside(a[i], at[k].p), 1.5, -1);
        const pick = at[k].t + 0.9; stay(k, 1.2);
        if (Math.hypot(a[i].x_m - b[i].x_m, a[i].y_m - b[i].y_m) > 0.3) go(k, beside(b[i], [a[i].x_m, a[i].y_m]), 1.15, i);
        const drop = at[k].t; stay(k, 2);
        jobs.push({ i, pick, drop, from: itemMatrix(a[i], sa[i]), to: itemMatrix(b[i], sb[i]) });
      }
      for (let k = 0; k < n; k++) go(k, door, 1.4, -1);
      this.shifts.push({ start: sl.start, dur: Math.max(...at.map((q) => q.t)), crews, jobs });
    }
  }
  /** Adds staff and the furniture in their hands at simulated minute t; pieces someone already sits on are left alone. */
  add(t: number, fr: Frame, items: Item[]): boolean {
    const s = this.shifts.find((q) => t >= q.start && (t - q.start) * 60 < q.dur);
    if (!s) return false;
    const sec = (t - s.start) * 60, hands = new Map<number, THREE.Matrix4>();
    s.crews.forEach((legs, k) => {
      const l = legs.find((q) => sec >= q.t0 && sec < q.t1);
      if (!l) return;
      const d = l.L ? ((sec - l.t0) / (l.t1 - l.t0)) * l.L : 0, [x, y] = pointAlong(l.path, d), [x2, y2] = pointAlong(l.path, Math.min(l.L, d + 0.25)), [x1, y1] = pointAlong(l.path, Math.max(0, d - 0.05));
      let head = Math.atan2(y2 - y1, x2 - x1);
      if (!l.L) { let bd = 2; for (const j of s.jobs) for (const m of [j.from, j.to]) { const dx = m.elements[12] - x, dy = m.elements[14] - y, q = Math.hypot(dx, dy); if (q < bd && q > 0.05) { bd = q; head = Math.atan2(dy, dx); } } }
      fr.actors.push({ key: `staff_${s.start}_${k}`, x, y, z: 0, heading: head, pose: l.pose, seat: null, surface: null, shirt: "#2b1d14", k: 0, n: 1, gi: k, staff: true });
      if (l.carry >= 0) hands.set(l.carry, carriedMatrix(x, y, 0, head, items[l.carry] && isModular(items[l.carry]) ? 0.55 : 0.42, items[l.carry] && isModular(items[l.carry]) ? 0.12 : 0.42));
    });
    for (const j of s.jobs) {
      if (fr.actors.some((q) => !q.staff && q.seat != null && Math.hypot(q.x - j.to.elements[12], q.y - j.to.elements[14]) < 0.3)) continue;
      if (sec < j.pick) fr.poses.set(j.i, j.from);
      else if (sec < j.drop) fr.poses.set(j.i, hands.get(j.i) ?? j.from);
      else if (sec < j.drop + 1.8) fr.poses.set(j.i, blend(isModular(items[j.i]) ? new THREE.Matrix4().makeRotationY(0).setPosition(j.to.elements[12], 0.1, j.to.elements[14]) : j.to, j.to, (sec - j.drop) / 1.8, 0.02));
    }
    return true;
  }
}

/** From when to when each group carries a tray: from the cashier to the dish return. */
export function trayTimes(pb: Playback): Map<number, [number, number]> {
  const out = new Map<number, [number, number]>(), qc = pb.states.indexOf("QUEUE_CASHIER"), rd = pb.states.indexOf("RETURNING_DISHES");
  pb.frames.forEach((fr, m) => {
    for (let i = 0; i < fr.length; i += 6) {
      const g = fr[i], s = fr[i + 1];
      if (s === qc) { if (!out.has(g)) out.set(g, [m, Infinity]); }
      else if (s === rd) out.set(g, [out.get(g)?.[0] ?? m, m]);
    }
  });
  // the party that waits for its friends at the table brings back everyone's trays, also if it bought nothing itself
  return out;
}

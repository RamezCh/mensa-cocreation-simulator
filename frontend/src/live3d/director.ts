import * as THREE from "three";
import type { Item, Layout, Playback } from "../types";
import { chairsAt, seatingStyle, seatPlaces } from "../util";
import { cellCenter, cellOf, handOver, isWalkable, lineOfSight, nearestFree, pathLength, pointAlong, type NavGrid, type PathFinder, type Pt } from "../movement";
import { clearAhead, insidePoly, isModular, isSoftSeat, itemMatrix, onItem, seatAt, seatsOf, tipMatrix, type Seat } from "./furniture";
import type { Act, Actor, Pose } from "./people";
import { portalKey, type Portal } from "./room";

/** Where a person is at the start or end of a minute (filled in by LiveView, shared with the 2D plan). */
export interface Spot { p: Pt; item: number; b: number; q?: Pt; state: string; /** first in the queue: at the machine or counter itself */ front?: boolean }
/** One person during one simulated minute. */
export interface Move {
  key: string; gi: number; k: number; path: Pt[]; L: number; v: number; delay: number; enter: boolean; leave: boolean; color: string;
  a?: Spot; b?: Spot;
  /** group and member they are, also while they are at a machine on their own */
  who?: [number, number];
  /** carries a coffee or a snack; says goodbye to the friends who stay */
  holds?: boolean; bye?: boolean;
}
export interface MinuteInput {
  m0: number; pb: Playback; layout: Layout; moves: Move[];
  itemsA: Item[]; itemsB: Item[]; extra: number[];
  finder: PathFinder | null; nav: NavGrid | null; mensa: boolean;
  /** person -> the key they had before they joined their friends' group */
  looks: Map<string, string>;
  rotOf: (i: number, m: number) => number | undefined;
}

interface Push { i: number; t0: number; t1: number; x: number; y: number; face: number; before: boolean }
interface Walker {
  key: string; gi: number; k: number; n: number; path: Pt[]; L: number; v: number; t0: number; shirt: string;
  stateA: string | null; stateB: string | null; seatA: Seat | null; seatB: Seat | null; faceA: number | null; faceB: number | null;
  inn?: Portal; out?: Portal; carry?: [number, number]; push?: Push; tray: boolean; bag: boolean; mensa: boolean; first: boolean; frontA: boolean; frontB: boolean;
  look?: [number, number]; holds: boolean; bye: number;
  /** getting up from and sitting down on a seat: the spot beside it where they stand */
  upFrom?: Pt; downTo?: Pt; keyA: string | null; keyB: string | null;
  /** how far the chair can be pulled out before it hits a wall or the chair behind it */
  pullA?: number; pullB?: number;
  tr: Track | null; end: number;
}
/** How a walk went: position, distance along the route and direction every DT seconds (see walkAll). */
interface Track { x: Float32Array; y: Float32Array; d: Float32Array; h: Float32Array; v: Float32Array }
const DT = 0.1, STEPS = 601, UP_S = 1.0, DOWN_S = 1.4, BYE_S = 3.2;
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
  /** chairs at tables that are pulled out right now because someone sits down or gets up: `item_place` -> metres */
  pulled: Map<string, number>;
}

const PUSH_S = 6;
const apart = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const hash = (n: number) => { const h = Math.imul(n + 7, 2654435761) >>> 0; return ((h ^ (h >>> 15)) >>> 0) / 4294967296; };

function poseOf(state: string | null, seated: boolean, first: boolean): Pose {
  switch (state) {
    case "EATING": return "eat";
    case "WORKING": return "work";
    case "CO_CREATING": return "team";
    case "SOCIALIZING": return "talk";
    case "LISTENING": return "listen";
    case "CALL": return "call";
    case "AT_STATION": return first ? "use" : "queue";
    case "QUEUE_FOOD": case "QUEUE_CASHIER": case "RETURNING_DISHES": case "ON_STAIRS": return "queue";
    default: return seated ? "talk" : "stand";
  }
}
/** What somebody does while they work, work together, talk or listen: picked by chance for each person or group and changed
 *  after a while. Without a table in front of them people rather read, write on their knee or hold a tablet than balance a
 *  laptop. m: minute of the day. */
function actOf(state: string | null, m: number, w: { gi: number; k: number; n: number }, surface: number | null): Act | undefined {
  const own = hash(w.gi * 97 + w.k * 13 + 5), pick = (list: [Act, number][], q: number): Act => { for (const [a, s] of list) if ((q -= s) < 0) return a; return list[list.length - 1][0]; };
  if (state === "WORKING") {
    const q = hash(w.gi * 31 + w.k * 7 + 1000 * Math.floor((m + own * 45) / 45));
    return surface != null ? pick([["laptop", 0.5], ["notes", 0.22], ["book", 0.16], ["draw", 0.12]], q) : pick([["book", 0.32], ["notes", 0.26], ["tablet", 0.2], ["laptop", 0.14], ["draw", 0.08]], q);
  }
  const q = hash(w.gi * 53 + 1000 * Math.floor((m + hash(w.gi) * 25) / 25) + 3);
  if (state === "CO_CREATING") { const t = pick([["poster", 0.6], ["sketch", 0.2], ["laptop", 0.2]], q); return t === "laptop" && w.k % 2 ? "notes" : t; }
  if (state === "SOCIALIZING") {
    if (w.n < 2) return pick([["phone", 0.45], ["book", 0.35], ["draw", 0.2]], hash(w.gi * 11 + 2));
    // on chairs without a table: a hand of cards, something on a phone, or just a talk
    if (surface == null) return w.n > 2 ? pick([["cards", 0.45], ["show", 0.13], ["chat", 0.42]], q) : pick([["cards", 0.28], ["show", 0.24], ["chat", 0.48]], q);
    return w.n > 2 ? pick([["cards", 0.34], ["board", 0.2], ["sketch", 0.1], ["show", 0.06], ["chat", 0.3]], q) : pick([["cards", 0.2], ["board", 0.12], ["show", 0.18], ["sketch", 0.08], ["chat", 0.42]], q);
  }
  if (state === "LISTENING") return own < 0.3 ? "notes" : undefined;
  return undefined;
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
  /** places people sit on at the start and at the end of the minute, by item */
  readonly occA = new Map<number, Set<number>>();
  readonly occB = new Map<number, Set<number>>();
  constructor(private inp: MinuteInput, portals: Map<string, Portal>, trayFrom: Map<number, [number, number]>) {
    const { pb, m0, moves, layout, itemsA, itemsB, extra, finder, nav } = inp;
    this.m0 = m0;
    const seat = (s: Spot | undefined, items: Item[], m: number) => (s && s.item >= 0 && items[s.item] ? seatAt(items, s.item, s.b, layout.room, inp.rotOf(s.item, m)) : null);
    const face = (s: Spot | undefined) => (s?.q ? Math.atan2(-s.q[1], -s.q[0]) : null);
    const byKey = new Map<string, Walker>();
    // a chair at a table that can be pulled out
    const loose = (s: Spot | undefined, items: Item[]) => (s && s.item >= 0 && items[s.item] && seatingStyle(items[s.item]) === "chairs" ? `${s.item}_${s.b}` : null);
    for (const mv of moves) {
      const seatA = seat(mv.a, itemsA, m0), seatB = seat(mv.b, itemsB, m0 + 1), tr = trayFrom.get(mv.gi);
      let path = mv.path.slice();
      const a: Pt = seatA ? [seatA.x, seatA.y] : path[0], z: Pt = seatB ? [seatB.x, seatB.y] : path[path.length - 1];
      if (mv.L > 0 && (apart(a, path[0]) > 0.3 || apart(z, path[path.length - 1]) > 0.3) && finder) path = finder.path(a, z);
      path[0] = a; path[path.length - 1] = z;
      for (const [s, occ] of [[mv.a, this.occA], [mv.b, this.occB]] as const) if (s && s.item >= 0) { const q = occ.get(s.item) ?? new Set<number>(); q.add(s.b); occ.set(s.item, q); }
      const was = inp.looks.get(mv.key)?.split("_").map(Number) as [number, number] | undefined, [rg, rk] = mv.who ?? [mv.gi, mv.k], [lg, lk] = was ?? [rg, rk];
      const w: Walker = {
        key: mv.key, gi: rg, k: rk, n: pb.groups[rg][1], holds: !!mv.holds, bye: 0, path, L: mv.L > 0 ? pathLength(path) : 0, v: mv.v, t0: mv.delay, shirt: mv.color,
        stateA: mv.a?.state ?? null, stateB: mv.b?.state ?? null, seatA, seatB, faceA: face(mv.a), faceB: face(mv.b),
        inn: mv.enter ? portals.get(portalKey(mv.path[0])) : undefined, out: mv.leave ? portals.get(portalKey(mv.path[mv.path.length - 1])) : undefined,
        tr: null, end: 0, keyA: loose(mv.a, itemsA), keyB: loose(mv.b, itemsB),
        tray: !!tr && m0 >= tr[0] && m0 <= tr[1], bag: hash(lg * 31 + lk) < 0.6, look: was, mensa: inp.mensa, first: mv.k === 0, frontA: !!mv.a?.front, frontB: !!mv.b?.front,
      };
      this.walkers.push(w); byKey.set(mv.key, w);
    }
    this.besideSeats(moves, byKey);
    for (const mv of moves) if (mv.bye && mv.L > 0) byKey.get(mv.key)!.bye = BYE_S;
    const used = new Set<Walker>();
    const reroute = (w: Walker, via: Pt): [number, number] => {
      const a = w.upFrom ?? w.path[0], z = w.downTo ?? w.path[w.path.length - 1];
      const p1 = finder ? finder.path(a, via) : [a, via], p2 = finder ? finder.path(via, z) : [via, z], L1 = pathLength(p1);
      w.path = [...p1, ...p2.slice(1)]; w.L = pathLength(w.path); used.add(w);
      return [L1, w.L];
    };
    /* chairs fetched from another table or the storage room, and brought back */
    const store: Pt | null = pb.storage_xy ? (nav ? cellCenter(nav, nearestFree(nav, cellOf(nav, pb.storage_xy[0], pb.storage_xy[1]))) : pb.storage_xy) : null;
    // the chair that is picked up or put down at item i when its number of chairs changes from `ex` by d
    const chairAt = (i: number, d: 1 | -1): Pt | null => {
      if (i < 0) return store;
      if (!itemsA[i]) return null;
      const ex = now[i] ?? 0, a = chairsAt(itemsA[i], ex, this.occA.get(i), this.occB.get(i)), b = chairsAt(itemsA[i], ex + d, this.occA.get(i), this.occB.get(i));
      const k = d < 0 ? a.find((q) => !b.includes(q)) : b.find((q) => !a.includes(q));
      if (k == null) return null;
      const s = seatAt(itemsA, i, k, layout.room);
      return [s.x, s.y];
    };
    const now = extra.slice();
    for (const [m, from, to, c] of pb.chair_carries ?? []) {
      if (m < m0 + 1) continue;
      if (m > m0 + 1) break;
      const free = moves.map((mv) => ({ mv, w: byKey.get(mv.key)! })).filter(({ w }) => !used.has(w)).sort((p, q) => q.mv.k - p.mv.k);
      const fetch = free.filter(({ mv }) => to >= 0 && mv.b?.item === to && mv.a?.item !== to), bring = free.filter(({ mv }) => from >= 0 && mv.a?.item === from && mv.b?.item !== from);
      for (let j = 0; j < c; j++) {
        if (fetch[j]) {
          const w = fetch[j].w, at = chairAt(from, -1); if (!at) continue;
          const [d0, d1] = reroute(w, at); w.carry = [d0, d1]; w.tray = false;
          if (from >= 0) this.events.push({ item: from, delta: -1, w, d: d0 });
          this.events.push({ item: to, delta: 1, w, d: d1 - 0.01 });
          if (from >= 0) now[from] = (now[from] ?? 0) - 1;
          now[to] = (now[to] ?? 0) + 1;
        } else if (bring[j]) {
          const w = bring[j].w, at = chairAt(to, 1);
          if (!at) continue;
          const [d1] = reroute(w, at); w.carry = [0, d1]; w.tray = false;
          this.events.push({ item: from, delta: -1, w, d: 0.001 });
          if (to >= 0) this.events.push({ item: to, delta: 1, w, d: d1 });
          now[from] = (now[from] ?? 0) - 1;
          if (to >= 0) now[to] = (now[to] ?? 0) + 1;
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
      if (before) best.upFrom = undefined; else best.downTo = undefined;
      best.push = { i, t0: 0, t1: 0, x: px, y: py, face: Math.atan2(y - py, x - px), before };
      if (best.L > 0) {
        const a: Pt = before ? [px, py] : best.path[0], z: Pt = before ? best.path[best.path.length - 1] : [px, py];
        if (finder) best.path = finder.path(a, z); else best.path[before ? 0 : best.path.length - 1] = [px, py];
        best.L = pathLength(best.path);
      }
    }
    /* a seat or a place in a queue that changes hands: whoever leaves goes first */
    const seatOf = (q: Seat | null, p: Pt): Pt => (q ? [q.x, q.y] : p);
    const walks = this.walkers.map((w) => ({ w, from: seatOf(w.seatA, w.path[0]), to: seatOf(w.seatB, w.path[w.path.length - 1]), t0: w.t0, L: w.L, v: w.v, hold: (w.push?.before ? PUSH_S : 0) + (w.upFrom ? UP_S : 0) + w.bye }));
    handOver(walks);
    for (const q of walks) q.w.t0 = q.t0;
    /* everything has to fit into the minute */
    for (const w of this.walkers) {
      if (w.L <= 0) continue;
      const after = (w.push && !w.push.before ? PUSH_S + 1 : 0) + (w.out ? w.out.len / w.v : 0) + (w.downTo ? DOWN_S : 0), before = (w.push?.before ? PUSH_S : 0) + (w.upFrom ? UP_S : 0) + w.bye + (w.inn ? w.inn.len / w.v : 0);
      w.end = 58.5 - after;
      // braking, corners and other people cost some time
      const need = (w.L / w.v) * 1.12 + 1.6 + (w.carry ? 1.2 : 0);
      w.t0 = Math.max(0, Math.min(w.t0, w.end - before - need - (w.inn ? ((w.n - 1 - w.k) * 0.6) / w.v : 0)));
      if (w.push?.before) { w.push.t0 = w.t0; w.push.t1 = w.t0 + PUSH_S; }
      w.t0 += before;
    }
    this.walkAll();
    for (const w of this.walkers) if (w.push && !w.push.before) { w.push.t0 = w.L > 0 ? w.end : 14; w.push.t1 = w.push.t0 + PUSH_S; }
  }

  /** Nobody walks through the back of a chair: people come to a spot beside or in front of the seat, turn and sit down. */
  private besideSeats(moves: Move[], byKey: Map<string, Walker>) {
    const { nav, itemsA, itemsB, finder, layout } = this.inp;
    const spot = (s: Seat, i: number, items: Item[], from: Pt): Pt | null => {
      if (s.play) return null;
      const c = Math.cos(s.face), q = Math.sin(s.face), at = (f: number, r: number): Pt => [s.x + c * f - q * r, s.y + q * f + c * r];
      // on a sofa or a single chair with free floor in front: from the front; at a table: from beside or behind
      const opts: [Pt, number][] = s.surface == null || isSoftSeat(items[i]) ? [[at(0.45, 0), 0], [at(0.35, 0.3), 0.15], [at(0.35, -0.3), 0.15], [at(0, 0.5), 0.3], [at(0, -0.5), 0.3]]
        : isModular(items[i]) ? [[at(0.3, 0.42), 0], [at(0.05, 0.5), 0.1], [at(0.3, -0.42), 0], [at(0.05, -0.5), 0.1]]
          : [[at(-0.42, 0.3), 0.1], [at(-0.42, -0.3), 0.1], [at(0, 0.48), 0], [at(0, -0.48), 0], [at(-0.55, 0), 0.4]];
      let best: Pt | null = null, bs = Infinity;
      for (const [p, cost] of opts) {
        if (!insidePoly(layout.room.vertices_m, p[0], p[1])) continue;
        if (clearAhead(layout.room, s.x, s.y, Math.atan2(p[1] - s.y, p[0] - s.x)) < apart(p, [s.x, s.y]) + 0.12) continue;
        if (items.some((o, j) => j !== i && !o.stored && o.decor !== "stage" && Math.hypot(o.x_m - p[0], o.y_m - p[1]) < 3 && onItem(o, p[0], p[1], 0.1))) continue;
        const sc = cost + 0.25 * apart(p, from);
        if (sc < bs) { bs = sc; best = p; }
      }
      return best;
    };
    const pull = (s: Seat, i: number, items: Item[]) => {
      const c = Math.cos(s.face), q = Math.sin(s.face); let free = clearAhead(layout.room, s.x, s.y, s.face + Math.PI) - 0.24;
      items.forEach((o, j) => {
        if (o.stored || Math.hypot(o.x_m - s.x, o.y_m - s.y) > 4) return;
        if (j !== i) for (let d = 0.1; d < 0.55; d += 0.05) if (onItem(o, s.x - c * d, s.y - q * d, 0.02)) { free = Math.min(free, d - 0.24); break; }
        if (seatingStyle(o) !== "chairs") return;
        for (const p of seatPlaces(items, layout.room)[j].slice(0, seatsOf(o))) {
          const dx = p[0] - s.x, dy = p[1] - s.y, back = -(dx * c + dy * q), side = Math.abs(-dx * q + dy * c);
          if (back > 0.1 && back < 0.95 && side < 0.38) free = Math.min(free, back - 0.42);
        }
      });
      return Math.max(0, Math.min(0.3, free));
    };
    for (const mv of moves) {
      const w = byKey.get(mv.key)!;
      if (w.L <= 0) continue;
      const n = w.path.length;
      if (w.seatA && mv.a) w.upFrom = spot(w.seatA, mv.a.item, itemsA, w.path[Math.min(n - 1, 1)]) ?? undefined;
      if (w.seatB && mv.b) w.downTo = spot(w.seatB, mv.b.item, itemsB, w.path[Math.max(0, n - 2)]) ?? undefined;
      if (!w.upFrom && !w.downTo) continue;
      if (w.upFrom && w.keyA) w.pullA = pull(w.seatA!, mv.a!.item, itemsA);
      if (w.downTo && w.keyB) w.pullB = pull(w.seatB!, mv.b!.item, itemsB);
      const a = w.upFrom ?? w.path[0], z = w.downTo ?? w.path[n - 1];
      if (apart(a, z) < 0.05) { w.upFrom = w.downTo = undefined; continue; }
      const mid = w.path.slice(1, -1).filter((p) => apart(p, a) > 0.3 && apart(p, z) > 0.3 && !(w.upFrom && apart(p, [w.seatA!.x, w.seatA!.y]) < 0.55) && !(w.downTo && apart(p, [w.seatB!.x, w.seatB!.y]) < 0.55)), p2 = [a, ...mid, z];
      const clear = (p: Pt, q: Pt) => !nav || lineOfSight(nav, p, q);
      w.path = finder && !(clear(p2[0], p2[1]) && clear(p2[p2.length - 2], p2[p2.length - 1])) ? finder.path(a, z).slice() : p2;
      w.path[0] = a; w.path[w.path.length - 1] = z; w.L = Math.max(0.05, pathLength(w.path));
    }
  }

  /** Walks everybody through the minute in steps of a tenth of a second. Each person follows their route like somebody
   *  with a body: they speed up and brake (about 1 m/s²), slow down for corners, keep behind a slower person, make way to
   *  the side for people coming towards them, and stay off walls and furniture. Whoever would be late hurries. */
  private walkAll() {
    const nav = this.inp.nav, W = this.walkers.filter((w) => w.L > 0), N = W.length;
    if (!N) return;
    const BODY = 0.44, SEE = 1.6;
    interface S { w: Walker; d: number; v: number; o: number; ov: number; x: number; y: number; hx: number; hy: number; hold: number; done: boolean; pts: Float32Array; m: number; room: Float32Array }
    const G = 0.1;
    const st: S[] = W.map((w) => {
      // the route every 10 cm, corners rounded, with the free width on both sides
      const m = Math.max(2, Math.ceil(w.L / G) + 1), pts = new Float32Array(m * 4), room = new Float32Array(m * 2), raw: Pt[] = [];
      for (let k = 0; k < m; k++) raw.push(pointAlong(w.path, Math.min(w.L, k * G)));
      for (let k = 0; k < m; k++) {
        const r = Math.min(3, k, m - 1 - k); let x = 0, y = 0;
        for (let q = -r; q <= r; q++) { x += raw[k + q][0]; y += raw[k + q][1]; }
        x /= 2 * r + 1; y /= 2 * r + 1;
        if (nav && !isWalkable(nav, x, y) && isWalkable(nav, raw[k][0], raw[k][1])) [x, y] = raw[k];
        pts[4 * k] = x; pts[4 * k + 1] = y;
      }
      for (let k = 0; k < m; k++) {
        const a = Math.max(0, k - 2), b = Math.min(m - 1, k + 2), dx = pts[4 * b] - pts[4 * a], dy = pts[4 * b + 1] - pts[4 * a + 1], l = Math.hypot(dx, dy) || 1;
        pts[4 * k + 2] = dx / l; pts[4 * k + 3] = dy / l;
        for (const s of [0, 1]) {
          const sg = s ? 1 : -1; let free = 0;
          if (!nav) free = 0.5; else for (const t of [0.15, 0.3, 0.45, 0.6]) { const x = pts[4 * k] - (dy / l) * t * sg, y = pts[4 * k + 1] + (dx / l) * t * sg; if (!isWalkable(nav, x, y)) break; free = t - 0.1; }
          room[2 * k + s] = free;
        }
      }
      // the room on both sides changes gradually
      for (let s = 0; s < 2; s++) { for (let k = 1; k < m; k++) room[2 * k + s] = Math.min(room[2 * k + s], room[2 * (k - 1) + s] + 0.05); for (let k = m - 2; k >= 0; k--) room[2 * k + s] = Math.min(room[2 * k + s], room[2 * (k + 1) + s] + 0.05); }
      w.tr = { x: new Float32Array(STEPS), y: new Float32Array(STEPS), d: new Float32Array(STEPS), h: new Float32Array(STEPS), v: new Float32Array(STEPS) };
      return { w, d: 0, v: w.inn ? w.v : 0, o: 0, ov: 0, x: pts[0], y: pts[1], hx: pts[2], hy: pts[3], hold: w.carry && w.carry[0] > 0.3 ? 0.9 : 0, done: false, pts, m, room };
    });
    const still = this.walkers.filter((w) => w.L <= 0 && !w.push).map((w) => (w.seatB ? [w.seatB.x, w.seatB.y] : w.path[0]) as Pt);
    const key = (x: number, y: number) => (Math.floor(x / SEE) + 512) * 2048 + Math.floor(y / SEE) + 512, base = new Map<number, Pt[]>();
    for (const p of still) { const c = key(p[0], p[1]), l = base.get(c); if (l) l.push(p); else base.set(c, [p]); }
    const at = new Map<number, S[]>();
    const sample = (s: S, d: number, k: number) => { const f = Math.max(0, Math.min(s.m - 1, d / G)), i = Math.min(s.m - 2, Math.floor(f)), u = f - i; return s.pts[4 * i + k] * (1 - u) + s.pts[4 * i + 4 + k] * u; };
    for (let n = 0; n < STEPS; n++) {
      const tau = n * DT;
      at.clear();
      for (const s of st) {
        if ((s.w.inn && !s.w.stateA && tau < s.w.t0) || (s.done && s.w.out)) continue;       // still outside, or gone
        const c = key(s.x, s.y), l = at.get(c); if (l) l.push(s); else at.set(c, [s]);
      }
      for (const s of st) {
        const { w } = s, tr = w.tr!;
        if (!s.done && tau >= w.t0) {
          const left = w.L - s.d, hurry = left / Math.max(0.3, w.end - tau), v0 = Math.max(w.v * 1.04, Math.min(3.2, hurry * 1.15));
          // corners: how much the route turns in the next half metre
          const bend = 1 - (s.hx * sample(s, s.d + 0.5, 2) + s.hy * sample(s, s.d + 0.5, 3));
          let want = v0 * (1 - Math.min(0.5, bend * 0.45)), push = 0;
          const stop = s.hold > 0 ? w.carry![0] - s.d : w.out ? 9 : left;
          want = Math.min(want, Math.sqrt(2 * 1.1 * Math.max(0, stop)) + 0.12);
          const rx = -s.hy, ry = s.hx, ci = Math.floor(s.x / SEE), cj = Math.floor(s.y / SEE);
          for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
            const c = (ci + i + 512) * 2048 + cj + j + 512;
            const see = (ox: number, oy: number, ohx: number, ohy: number, ov: number, first: boolean) => {
              const dx = ox - s.x, dy = oy - s.y, r = Math.hypot(dx, dy);
              if (r > SEE || r < 1e-4) { if (r < 1e-4) push += first ? 1.5 : -1.5; return; }
              const f = dx * s.hx + dy * s.hy, l = dx * rx + dy * ry, along = ohx * s.hx + ohy * s.hy;
              if (f < -0.35) return;
              const over = BODY + 0.12 - Math.abs(l);                                  // how much the two bodies would overlap in passing
              if (over > 0 && f > 0) {
                if (ov > 0.15 && along > 0.5) { if (f < 1.1) want = Math.min(want, Math.max(0.15, ov * along + (f - 0.62) * 1.4)); }      // behind someone: keep a step away
                else if (f < 0.75 && ov > 0.15 && along > -0.3 && !first) want = Math.min(want, 0.35);         // someone crosses: one of the two waits
              }
              const near = Math.exp(-(r - BODY) / 0.35);
              // two who meet both keep right; otherwise away from the other, to the side with more room
              const side = ov > 0.15 && along < -0.3 && Math.abs(l) < 0.25 ? 1 : Math.abs(l) < 0.04 ? 1 : -Math.sign(l);
              if (over > 0) push += side * near * (0.6 + 3 * over) * (ov > 0.15 && along > 0.5 && f > 0.35 ? 0.35 : 1);
            };
            for (const p of base.get(c) ?? []) see(p[0], p[1], 0, 0, 0, false);
            for (const o of at.get(c) ?? []) if (o !== s) see(o.x, o.y, o.hx, o.hy, o.done || tau < o.w.t0 ? 0 : o.v, s.w.key < o.w.key);
          }
          if (hurry > w.v * 1.15) want = Math.max(want, Math.min(v0, stop > 0.3 ? hurry : want));
          if (left > 0.35 && s.hold <= 0) want = Math.max(want, 0.2);
          s.v += Math.max(-2.6 * DT, Math.min(1.5 * DT, want - s.v)); s.v = Math.max(0, s.v);
          // sideways: back to the route like on a soft spring, never further than there is room
          const a = 7 * Math.max(-2, Math.min(2, push)) - 9 * s.o - 5.5 * s.ov; s.ov += a * DT; s.o += s.ov * DT;
          const k = Math.min(s.m - 1, Math.round(s.d / G)), e = Math.min(1, s.d / 0.5, (w.out ? 9 : left) / 0.5), lo = -s.room[2 * k] * e, hi = s.room[2 * k + 1] * e;
          if (s.o < lo) { s.o = lo; s.ov = Math.max(0, s.ov); } else if (s.o > hi) { s.o = hi; s.ov = Math.min(0, s.ov); }
          s.d = Math.min(w.L, s.d + s.v * DT);
          if (s.hold > 0 && s.d > w.carry![0] - 0.06) { s.hold -= DT; s.v = 0; }
          if (w.L - s.d < 0.02 || tau >= w.end) { s.d = w.L; s.done = true; w.end = tau; }
          s.hx = sample(s, s.d, 2); s.hy = sample(s, s.d, 3); const hl = Math.hypot(s.hx, s.hy) || 1; s.hx /= hl; s.hy /= hl;
          s.x = sample(s, s.d, 0) - s.hy * s.o; s.y = sample(s, s.d, 1) + s.hx * s.o;
        }
        tr.x[n] = s.x; tr.y[n] = s.y; tr.d[n] = s.d; tr.v[n] = s.done ? 0 : s.v;
      }
    }
    for (const s of st) {
      const t = s.w.tr!; let h = Math.atan2(sample(s, 0.1, 3), sample(s, 0.1, 2));
      for (let n = 0; n < STEPS; n++) {
        const a = Math.max(0, n - 2), b = Math.min(STEPS - 1, n + 2), dx = t.x[b] - t.x[a], dy = t.y[b] - t.y[a];
        if (Math.hypot(dx, dy) > 0.07) h = Math.atan2(dy, dx);
        t.h[n] = h;
      }
    }
  }

  /** The scene `tau` seconds into the minute. */
  at(tau: number): Frame {
    const { itemsA, itemsB, extra } = this.inp;
    const actors: Actor[] = [], carried: THREE.Matrix4[] = [], poses = new Map<number, THREE.Matrix4>(), pulled = new Map<string, number>();
    const dist = new Map<Walker, number>(), n = Math.max(0, Math.min(STEPS - 1.001, tau / DT)), i0 = Math.floor(n), u = n - i0;
    /** where the friends sit who stay */
    const friends = (w: Walker): Pt | null => {
      const l = this.walkers.filter((q) => q !== w && q.gi === w.gi && q.L <= 0 && q.seatB);
      return l.length ? [l.reduce((s, q) => s + q.seatB!.x, 0) / l.length, l.reduce((s, q) => s + q.seatB!.y, 0) / l.length] : null;
    };
    const parting = new Map<number, Pt>();
    for (const w of this.walkers) if (w.bye && w.upFrom && tau > w.t0 - w.bye - 0.4 && tau < w.t0 + 0.6) parting.set(w.gi, w.upFrom);
    const ease = (f: number) => { const q = Math.max(0, Math.min(1, f)); return q * q * (3 - 2 * q); };
    for (const w of this.walkers) {
      const tr = w.tr, d = tr ? tr.d[i0] * (1 - u) + tr.d[i0 + 1] * u : 0, walks = !!tr && tau > w.t0 && tau < w.end;
      dist.set(w, tr && tau >= w.end ? w.L : d);
      const A: Actor = { key: w.key, x: 0, y: 0, z: 0, heading: 0, pose: "stand", seat: null, surface: null, shirt: w.shirt, k: w.k, n: w.n, gi: w.gi, look: w.look, bag: w.bag, mensa: w.mensa };
      const sit = (s: Seat, state: string | null) => {
        A.x = s.x; A.y = s.y; A.heading = s.face;
        if (s.play) { A.pose = s.play; return; }
        A.seat = s.h; A.surface = s.surface; A.on = s.on; A.pose = poseOf(state, true, w.first);
        A.act = actOf(state, this.m0, w, s.surface);
        // now and then one of a team gets up and works standing at the table, with the chair pushed back
        const chair = state === w.stateB ? w.keyB ?? w.keyA : w.keyA;
        if (state === "CO_CREATING" && w.n > 2 && s.surface != null && chair && w.L <= 0) {
          const T = 80, sec = this.m0 * 60 + tau + hash(w.gi) * T, turn = Math.floor(sec / T), f = sec / T - turn;
          if (Math.floor(hash(w.gi * 17 + turn) * (w.n + 1)) === w.k) { const up = ease((f - 0.08) / 0.03) * (1 - ease((f - 0.9) / 0.03)); if (up > 0.001) { A.rise = up; pulled.set(chair, 0.16 * up); } }
        }
        const to = w.L <= 0 ? parting.get(w.gi) : undefined;
        if (to) { A.bye = Math.atan2(to[1] - A.y, to[0] - A.x); A.pose = "talk"; }
      };
      /** between standing beside the seat (f = 0) and sitting on it (f = 1): step in, turn, lower down; the chair moves along */
      const settle = (s: Seat, p: Pt, key: string | null, pull: number, f: number, state: string | null, from: number) => {
        const inn = ease(f / 0.55), out = key ? pull * (f < 0.6 ? ease(f / 0.25) : 1 - ease((f - 0.6) / 0.4)) : 0;
        A.x = p[0] + (s.x - p[0]) * inn - Math.cos(s.face) * out * (f > 0.55 ? 1 : 0.2); A.y = p[1] + (s.y - p[1]) * inn - Math.sin(s.face) * out * (f > 0.55 ? 1 : 0.2);
        A.heading = from + Math.atan2(Math.sin(s.face - from), Math.cos(s.face - from)) * ease((f - 0.1) / 0.45);
        const down = ease((f - 0.5) / 0.5);
        if (down > 0) { A.seat = s.h; A.rise = 1 - down; A.pose = f > 0.92 ? poseOf(state, true, w.first) : "settle"; A.act = actOf(state, this.m0, w, s.surface); A.surface = s.surface; A.on = s.on; } else { A.pose = "walk"; A.moving = f > 0.02 && f < 0.5; }
        if (key && out > 0.004) pulled.set(key, Math.max(pulled.get(key) ?? 0, out));
      };
      const p = w.push;
      if (p && tau >= p.t0 && tau < p.t1) {
        const s = p.before ? w.seatA! : w.seatB!, f = p.before ? ease((tau - p.t0) / 0.8) : 1;
        A.x = s.x + (p.x - s.x) * f; A.y = s.y + (p.y - s.y) * f; A.pose = "push";
        const q = Math.max(0, Math.min(1, (tau - p.t0 - 0.8) / (PUSH_S - 1.2))), lays = itemsB[p.i].decor === "modular_table", m = tipMatrix(itemsA[p.i], itemsB[p.i], q).elements;
        // the hands follow the piece down (or up); looks at its middle
        A.low = lays ? ease((q - 0.3) / 0.6) : 1 - ease((q - 0.1) / 0.6);
        const cx = m[12] + m[4] * 0.7, cy = m[14] + m[6] * 0.7, gap = Math.hypot(A.x - cx, A.y - cy);
        // they walk along while it is turned to its new place
        if (gap > 0.64) { const f = 0.64 / gap, k = ease((tau - p.t0) / 0.8); A.x += (cx + (A.x - cx) * f - A.x) * k; A.y += (cy + (A.y - cy) * f - A.y) * k; }
        A.heading = Math.hypot(cx - A.x, cy - A.y) > 0.35 ? Math.atan2(cy - A.y, cx - A.x) : p.face;
      } else if (walks) {
        A.x = tr.x[i0] * (1 - u) + tr.x[i0 + 1] * u; A.y = tr.y[i0] * (1 - u) + tr.y[i0 + 1] * u;
        A.heading = tr.h[i0] + Math.atan2(Math.sin(tr.h[i0 + 1] - tr.h[i0]), Math.cos(tr.h[i0 + 1] - tr.h[i0])) * u;
        const v = tr.v[i0]; A.speed = v; A.moving = v > 0.12;
        A.accel = (tr.v[Math.min(STEPS - 1, i0 + 2)] - tr.v[Math.max(0, i0 - 2)]) / (4 * DT);
        A.pose = w.tray ? "tray" : "walk"; A.search = w.stateB === "SEARCHING";
        if (w.carry && d >= w.carry[0] - 0.05 && d < w.carry[1]) {
          A.pose = "carry";
          // bends down for the chair, then lifts it
          if (w.carry[0] > 0.3 && v < 0.05 && d < w.carry[0] + 0.1) A.pose = "grab";
        }
      } else if (w.L > 0 && tau <= w.t0) {                    // not on the way yet
        if (w.inn) {
          const back = (w.t0 - tau) * w.v;
          if (back > w.inn.len) continue;
          const [q, dir] = along3(w.inn, back); A.x = q.x; A.y = q.z; A.z = q.y; A.heading = Math.atan2(-dir.z, -dir.x); A.pose = "walk"; A.speed = w.v;
        } else if (w.seatA) {
          const wait = w.t0 - tau - w.bye;
          if (w.bye && wait <= 0) {                             // stands beside the seat and waves to the friends who stay
            [A.x, A.y] = w.upFrom ?? [w.seatA.x, w.seatA.y]; const mid = friends(w);
            A.heading = mid ? Math.atan2(mid[1] - A.y, mid[0] - A.x) : w.seatA.face; A.pose = "wave";
          } else if (w.upFrom && wait < UP_S) settle(w.seatA, w.upFrom, w.keyA, w.pullA ?? 0, wait / UP_S, w.stateA, tr!.h[Math.min(STEPS - 1, Math.ceil(w.t0 / DT) + 3)]);
          else sit(w.seatA, w.stateA);
        } else if (!w.stateA) continue;
        else {
          [A.x, A.y] = w.path[0]; const [nx, ny] = pointAlong(w.path, 0.4);
          const f0 = w.faceA ?? Math.atan2(ny - A.y, nx - A.x), f1 = Math.atan2(ny - A.y, nx - A.x);
          A.heading = f0 + Math.atan2(Math.sin(f1 - f0), Math.cos(f1 - f0)) * ease(1 - (w.t0 - tau) / 0.7);       // turns before setting off
          A.pose = w.tray ? "tray" : poseOf(w.stateA, false, w.frontA); A.search = w.stateA === "SEARCHING";
        }
      } else {                                                 // arrived (or not moving this minute)
        if (!w.stateB) {
          if (!w.out) continue;
          const s = (tau - w.end) * w.v; if (s > w.out.len) continue;
          const [q, dir] = along3(w.out, s); A.x = q.x; A.y = q.z; A.z = q.y; A.heading = Math.atan2(dir.z, dir.x); A.pose = "walk"; A.speed = w.v;
        } else if (w.seatB) {
          const f = (tau - w.end) / DOWN_S;
          if (w.L > 0 && w.downTo && f < 1) settle(w.seatB, w.downTo, w.keyB, w.pullB ?? 0, f, w.stateB, tr!.h[Math.max(0, Math.floor(w.end / DT) - 1)]);
          else sit(w.seatB, w.L > 0 ? w.stateB : w.stateA ?? w.stateB);
        } else {
          [A.x, A.y] = w.path[w.path.length - 1]; const [px, py] = pointAlong(w.path, Math.max(0, w.L - 0.4)), h = tr ? tr.h[STEPS - 1] : Math.atan2(A.y - py, A.x - px);
          A.heading = w.faceB ?? h; A.pose = w.tray ? "tray" : poseOf(w.stateB, false, w.frontB); A.search = w.stateB === "SEARCHING";
        }
      }
      if (A.pose === "tray" && A.moving == null) A.moving = false;
      if (w.holds && A.seat == null && (A.pose === "walk" || A.pose === "stand")) A.cup = true;
      if (A.pose === "carry") carried.push(carriedMatrix(A.x, A.y, 0, A.heading));
      actors.push(A);
      if (p) {
        const f = Math.max(0, Math.min(1, (tau - p.t0 - 0.8) / (PUSH_S - 1.2)));
        poses.set(p.i, tipMatrix(itemsA[p.i], itemsB[p.i], f));
      }
    }
    // a table that is just being tipped over or put back carries nothing yet
    for (const a of actors) if (a.on != null && poses.has(a.on)) { const p = this.walkers.find((w) => w.push?.i === a.on)?.push; if (p && tau < p.t1) a.surface = null; }
    let step = 0; let ex = extra;
    this.events.forEach((e, i) => { if ((dist.get(e.w) ?? 0) >= e.d && tau > 0) { if (ex === extra) ex = extra.slice(); ex[e.item] = (ex[e.item] ?? 0) + e.delta; step += 2 ** i; } });
    return { actors, carried, poses, extra: ex, chairStep: step, pulled };
  }
  walker(key: string) { return this.walkers.find((w) => w.key === key) ?? null; }
}

/* ------------------------------------------------------------ staff rearranging the furniture */

interface Leg { t0: number; t1: number; path: Pt[]; L: number; carry: number; pose: Pose }
interface Job { i: number; pick: number; drop: number; from: THREE.Matrix4; to: THREE.Matrix4; /** laid down as a table at the end */ lay: Item | null }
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
        const drop = at[k].t; stay(k, b[i].decor === "modular_table" ? 3.4 : 2);
        jobs.push({ i, pick, drop, from: itemMatrix(a[i], sa[i]), to: itemMatrix(b[i], sb[i]), lay: b[i].decor === "modular_table" && !b[i].stored ? b[i] : null });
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
      else if (j.lay && sec < j.drop + 3.2) fr.poses.set(j.i, tipMatrix(null, j.lay, (sec - j.drop) / 3.2));
      else if (!j.lay && sec < j.drop + 1.8) fr.poses.set(j.i, blend(isModular(items[j.i]) ? new THREE.Matrix4().makeRotationY(0).setPosition(j.to.elements[12], 0.1, j.to.elements[14]) : j.to, j.to, (sec - j.drop) / 1.8, 0.02));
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

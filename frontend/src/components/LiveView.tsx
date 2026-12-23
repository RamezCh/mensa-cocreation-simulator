import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { HeatLayer, Item, Layout, Persona, SimResult, Playback } from "../types";
import { clockToMin, footprintsTouch, inkOn, insidePoly, rectCorners, seatPlace, JOURNEY, JOURNEY_COLOR, journeyStep, MACHINE_STEPS, MENSA_STEPS, servesFood, minToClock, noiseRgb, PERSONA_FALLBACK, rgbCss, seatsNow, trafficOverlayRgba, trafficRgb } from "../util";
import Floorplan, { LiveDotsSource, type LiveDot, type PlanMark } from "./Floorplan";
import { NoiseLegend, RampLegend } from "./Legends";
import { standInCircle, handOver, cellCenter, cellOf, makeNav, nearestFree, PathFinder, pathLength, pointAlong, routeVariant, separate, varyPath, withThings, type NavGrid, type Pt } from "../movement";
import { describeChanges, itemsAt, slotIndex, storageSummary } from "../furniturePlan";
import { Icon } from "../icons";
import type { MinuteInput, Spot } from "../live3d/director";
import type { PersonInfo } from "./LiveView3D";

// three.js is only loaded when someone opens the 3D view
const LiveView3D = lazy(() => import("./LiveView3D"));

interface Props {
  result: SimResult;
  layout: Layout;
  personas: Persona[];
  onMinute?: (m: number) => void;
}

type Entry = { state: number; x: number; y: number; item: number; extra: number };

const SPEEDS = [
  { v: 1 / 60, label: "Real time", hint: "1 simulated second per second" },
  { v: 1 / 20, label: "3×", hint: "3 simulated seconds per second: good for following people in 3D" },
  { v: 1 / 6, label: "10×", hint: "10 simulated seconds per second" },
  { v: 1, label: "1 min/s", hint: "1 simulated minute per second" },
  { v: 5, label: "5 min/s", hint: "the whole day in about 80 seconds" },
  { v: 15, label: "15 min/s", hint: "the whole day in under 30 seconds" },
];
const prefers3d = () => { try { return localStorage.getItem("live-view") === "3d"; } catch { return false; } };
type Heat = "none" | "traffic" | "noise" | "both";
const TRAFFIC_WINDOW_MIN = 15;
/** Simulated minutes a carried chair takes on screen, and a modular chair to turn. */
const CARRY_MIN = 1.5;
const PLAN_CARRY_MIN = 4;     // staff carrying furniture to its place in the next time slot, on screen
const PLAN_SOON_MIN = 15;     // furniture about to be moved is kept free this long (SLOT_CLEAR_MIN in the backend)
const PLAN_MOVED_MIN = 20;    // how long moved furniture stays marked
const TURN_MIN = 0.8;

const JUMPS = [
  { m: 30, label: "08:30 breakfast" },
  { m: 180, label: "11:00 hot food opens" },
  { m: 255, label: "12:15 lunch peak" },
  { m: 330, label: "13:30" },
];
const MACHINE_JUMPS = [
  { m: 90, label: "09:30 morning" },
  { m: 255, label: "12:15 lunch break" },
  { m: 360, label: "14:00 afternoon" },
  { m: 480, label: "16:00" },
  { m: 630, label: "18:30 evening meetups" },
];

function seatBits(mask: number): number[] {
  const out: number[] = [];
  // Plain arithmetic, not bit operators: those cut numbers to 32 bits, and items can have more seats.
  for (let k = 0; k < 53 && mask >= 2 ** k; k++) if (Math.floor(mask / 2 ** k) % 2 === 1) out.push(k);
  return out;
}

/** How many of a group are here: some may still be buying their food. */
const membersHere = (groups: Playback["groups"], gi: number, e: Entry) =>
  (e.item >= 0 ? seatBits(e.extra).length || groups[gi][1] : e.extra < 0 ? -e.extra : groups[gi][1]);
/** Members of a group who came as a party of their own and are at the group's table from minute m on: their key in the
 *  group -> the key they had before (`party_member`). */
function joinsAt(frames: Map<number, Entry>[], kids: Map<number, number[]>, groups: Playback["groups"], m: number): Map<string, string> {
  const A = frames[m - 1], B = frames[m], out = new Map<string, string>();
  if (!A || !B || A === B) return out;
  const here = (gi: number, e?: Entry) => (e ? membersHere(groups, gi, e) : 0);
  for (const [par, ks] of kids) {
    const e = B.get(par);
    if (!e) continue;
    const gone = ks.filter((c) => A.has(c) && !B.has(c)).flatMap((c) => Array.from({ length: groups[c][1] }, (_, k) => `${c}_${k}`));
    if (!gone.length) continue;
    for (let k = here(par, A.get(par)), j = 0; k < here(par, e) && j < gone.length; k++, j++) out.set(`${par}_${k}`, gone[j]);
  }
  return out;
}

type Target = Spot & { gi: number; k: number };
type Mover = { key: string; gi: number; k: number; path: Pt[]; L: number; v: number; delay: number; enter: boolean; leave: boolean; color: string; a?: Target; b?: Target; who?: [number, number]; holds?: boolean; bye?: boolean };
const frac = (x: number) => x - Math.floor(x);

export default function LiveView({ result, layout, personas, onMinute }: Props) {
  const pb = result.playback;
  const T = pb?.frames.length ?? 0;
  // a new run waits at opening time (08:00) until somebody presses Play
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  useEffect(() => { setT(0); setPlaying(false); }, [result.run_id]);
  const [speed, setSpeed] = useState(() => (prefers3d() ? 1 / 20 : 5));
  const machinesOnly = useMemo(() => !servesFood(layout.room.features), [layout]);
  const [heatMode, setHeatMode] = useState<Heat>("traffic");
  const [colorBy, setColorBy] = useState<"step" | "persona">("step");
  const [showNoise, setShowNoise] = useState(true);
  const tRef = useRef(t);
  tRef.current = t;
  // 2D plan or 3D room; the choice is remembered in this browser
  const [mode3d, setMode3d] = useState(prefers3d);
  const [no3d, setNo3d] = useState(false);
  const is3d = mode3d && !no3d;
  const speed2d = useRef<number | null>(mode3d ? 5 : null);
  const show3d = (on: boolean) => {
    setMode3d(on);
    try { localStorage.setItem("live-view", on ? "3d" : "2d"); } catch { /* private window */ }
    // at 5 minutes a second nobody can be seen walking: slow down for 3D, and go back to the old speed after
    if (on && !is3d && speed > 1 / 6) { speed2d.current = speed; setSpeed(1 / 20); }
    if (!on && speed2d.current != null) { setSpeed(speed2d.current); speed2d.current = null; }
  };
  // the 3D view draws more often than this component renders: it asks for the time in between
  const stamp = useRef({ t, at: 0, playing: false, speed });
  if (stamp.current.t !== t || stamp.current.playing !== playing || stamp.current.speed !== speed) stamp.current = { t, at: performance.now(), playing, speed };
  const timeNow = useCallback(() => {
    const s = stamp.current;
    return { t: s.playing ? s.t + ((performance.now() - s.at) / 1000) * s.speed : s.t, playing: s.playing };
  }, []);

  const frames = useMemo(() => {
    if (!pb) return [] as Map<number, Entry>[];
    return pb.frames.map((fr) => {
      const m = new Map<number, Entry>();
      for (let i = 0; i < fr.length; i += 6) m.set(fr[i], { state: fr[i + 1], x: fr[i + 2] / 10, y: fr[i + 3] / 10, item: fr[i + 4], extra: fr[i + 5] });
      return m;
    });
  }, [pb]);

  const nav = useMemo(() => (pb?.nav ? makeNav(pb.nav) : null), [pb]);
  const kids = useMemo(() => {
    const out = new Map<number, number[]>();
    (pb?.groups ?? []).forEach((g, i) => {
      const par = g[5] ?? -1;
      if (par >= 0 && g[6] == null) out.set(par, [...(out.get(par) ?? []), i]);
    });
    return out;
  }, [pb]);
  // who of a group is with it when: members go to a machine on their own and come back, or leave before the others
  const crews = useMemo(() => {
    const out = new Map<number, number[][]>();
    for (const [m, gi, ...who] of pb?.crews ?? []) out.set(gi, [...(out.get(gi) ?? []), [m, ...who]]);
    return out;
  }, [pb]);
  /** The name of member k of group gi at minute m: it stays the same while they are away from their friends. */
  const personKey = useCallback((gi: number, k: number, m: number) => {
    const g = pb!.groups[gi];
    if (g[6] != null) return `${g[5]}_${g[6]}`;
    let who: number[] | null = null;
    for (const c of crews.get(gi) ?? []) { if (c[0] > m) break; who = c; }
    return `${gi}_${who ? who[k + 1] ?? k : k}`;
  }, [pb, crews]);
  const liveLayout = useMemo(() => {
    const mm = pb?.menu;
    if (!mm) return layout;
    const short = (x: string) => (x.length > 13 ? `${x.slice(0, 12)}…` : x);
    return {
      ...layout,
      room: {
        ...layout.room,
        features: layout.room.features.map((f) => {
          const sl = mm.servers[f.id];
          if (f.type !== "food_line" || !sl) return f;
          const names = mm.by_slot[sl] ?? [];
          return { ...f, label: names.length ? `${sl} · ${short(names[0])}` : sl };
        }),
      },
    };
  }, [layout, pb]);
  const finder = useMemo(() => (nav ? new PathFinder(nav) : null), [nav]);
  // furniture plan by time of day: each slot has its own walking grid (stored furniture blocks the storage room)
  const slotNavs = useMemo(() => (pb?.slots?.length ? pb.slots.map((sl) => makeNav(sl.nav)) : null), [pb]);
  const slotFinders = useMemo(() => slotNavs?.map((g) => new PathFinder(g)) ?? null, [slotNavs]);
  // modular chairs people laid down (or are laying down this minute) are in the way too
  const laidNavs = useMemo(() => new Map<string, { g: NavGrid; f: PathFinder }>(), [pb, layout]);
  const laidAt = useCallback((m: number) => {
    const g = slotNavs ? slotNavs[slotIndex(pb, m)] : nav, last = new Map<number, number[]>();
    const from = pb?.slots?.[slotIndex(pb, m)]?.start ?? 0, lying: number[][] = [];
    for (const e of pb?.module_forms ?? []) {
      if (e[0] > m + 1) break;
      if (e[0] < from) continue;
      if (e[0] === m + 1 && last.get(e[1])?.[2]) lying.push(last.get(e[1])!);       // stood up in the course of this minute
      last.set(e[1], e);
    }
    for (const e of last.values()) if (e[2]) lying.push(e);
    const size = pb?.module_specs?.table?.dimensions_m;
    if (!g || !size || !lying.length) return null;
    const key = `${slotIndex(pb, m)}|${lying.map((e) => e.slice(3).join(",")).sort().join("|")}`;
    let hit = laidNavs.get(key);
    if (!hit) {
      const q = withThings(g, lying.map((e) => [e[3], e[4], size.width, size.depth, e[5]]));
      laidNavs.set(key, (hit = { g: q, f: new PathFinder(q) }));
    }
    return hit;
  }, [slotNavs, pb, nav, laidNavs]);
  const navAt = useCallback((m: number): NavGrid | null => laidAt(m)?.g ?? (slotNavs ? slotNavs[slotIndex(pb, m)] : nav), [slotNavs, pb, nav, laidAt]);
  const finderAt = useCallback((m: number): PathFinder | null => laidAt(m)?.f ?? (slotFinders ? slotFinders[slotIndex(pb, m)] : finder), [slotFinders, pb, finder, laidAt]);
  // the furniture as it stands at a minute: the plan's slot and the modular chairs people laid down or stood up
  const itemsCache = useRef(new Map<number, Item[]>());
  useEffect(() => { itemsCache.current = new Map(); }, [pb, layout]);
  const itemsFor = useCallback((m: number): Item[] => {
    if (!pb?.slots?.length && !pb?.module_forms?.length) return layout.items;
    const hit = itemsCache.current.get(m);
    if (hit) return hit;
    const its = itemsAt(pb, layout.items, m);
    if (itemsCache.current.size > 30) itemsCache.current.delete(itemsCache.current.keys().next().value as number);
    itemsCache.current.set(m, its);
    return its;
  }, [pb, layout]);
  const targetCache = useRef(new Map<number, Map<string, Target>>());
  useEffect(() => { targetCache.current = new Map(); }, [pb, layout]);

  const personaColor = useMemo(
    () => result.persona_kpis.map((pk, i) => personas.find((p) => p.persona_id === pk.persona_id)?.color ?? PERSONA_FALLBACK[i % PERSONA_FALLBACK.length]),
    [result, personas],
  );

  useEffect(() => {
    if (!playing || !T) return;
    let raf = 0;
    let last = performance.now();
    let acc = 0;
    const tick = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      acc += dt;
      if (acc >= 0.04) {
        const next = tRef.current + acc * speed;
        acc = 0;
        if (next >= T) {          // the day ends at closing time exactly (20:00 for the TU hub)
          setT(T);
          setPlaying(false);
          return;
        }
        setT(next);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, speed, T]);

  const mNow = Math.min(Math.max(0, T - 1), Math.floor(t));

  const chairExtra = useMemo(() => {
    const ex = new Array<number>(layout.items.length).fill(0);
    for (const [m, item, d] of pb?.chair_moves ?? []) {
      if (m > mNow) break;
      if (item < ex.length) ex[item] += d;
    }
    return ex;
  }, [pb, mNow, layout]);
  const joinsByGroup = useMemo(() => {
    const out = new Map<number, { t0: number; t1: number; items: number[] }[]>();
    for (const [t0, t1, gi, ...its] of pb?.table_joins ?? []) {
      const l = out.get(gi) ?? [];
      l.push({ t0, t1, items: its });
      out.set(gi, l);
    }
    return out;
  }, [pb]);
  const joinedAt = (gi: number, m: number) => joinsByGroup.get(gi)?.find((j) => j.t0 <= m && m < j.t1)?.items;
  const joinedBoxes = useMemo(() => {
    const out: [number, number, number, number][] = [];
    for (const [t0, t1, , ...its] of pb?.table_joins ?? []) {
      if (t0 > mNow || mNow >= t1) continue;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      const now = itemsFor(mNow);
      for (const i of its) {
        const it = now[i];
        if (!it) continue;
        const a = (it.rotation_deg * Math.PI) / 180, c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
        const hw = (it.dimensions_m.width * c + it.dimensions_m.depth * s) / 2;
        const hd = (it.dimensions_m.width * s + it.dimensions_m.depth * c) / 2;
        x0 = Math.min(x0, it.x_m - hw); x1 = Math.max(x1, it.x_m + hw);
        y0 = Math.min(y0, it.y_m - hd); y1 = Math.max(y1, it.y_m + hd);
      }
      if (Number.isFinite(x0)) out.push([x0, y0, x1, y1]);
    }
    return out;
  }, [pb, mNow, layout, itemsFor]);
  const room = layout.room.vertices_m;
  // Traffic heat map: each minute's walking is routed once and kept, and the window adds up the kept grids.
  const trafficGrid = useMemo(() => {
    const xs = room.map((v) => v[0]), ys = room.map((v) => v[1]);
    // finer cells in a small room (walking doesn't smear through the walls), coarser ones in a big hall
    const x0 = Math.min(...xs), y0 = Math.min(...ys), cell = (Math.max(...xs) - x0) * (Math.max(...ys) - y0) > 400 ? 0.5 : 0.25;
    const nx = Math.ceil((Math.max(...xs) - x0) / cell), ny = Math.ceil((Math.max(...ys) - y0) / cell);
    return { cell, x0, y0, nx, ny, byMinute: new Map<number, Float32Array>() };
  }, [pb, frames, layout, finder]);
  const minuteTraffic = (m: number): Float32Array => {
    const G = trafficGrid;
    const hit = G.byMinute.get(m);
    if (hit) return hit;
    const { cell, x0, y0, nx, ny } = G;
    const acc = new Float32Array(nx * ny);
    const seg = (a: Pt, b: Pt, n: number) => {
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (L < 1e-6) return;
      const k = Math.ceil(L / (cell * 0.5)), w = (n * L) / (k + 1);
      for (let s = 0; s <= k; s++) {
        const i = Math.floor((a[0] + ((b[0] - a[0]) * s) / k - x0) / cell), j = Math.floor((a[1] + ((b[1] - a[1]) * s) / k - y0) / cell);
        if (i >= 0 && i < nx && j >= 0 && j < ny) acc[j * nx + i] += w;
      }
    };
    const add = (a: Pt, b: Pt, n: number, gi: number) => {
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 0.3) return;
      const f = finderAt(m);
      const g = navAt(m);
      const p = f && g ? varyPath(g, f.path(a, b), routeVariant(gi)) : [a, b];   // the routes the dots walk
      for (let q = 1; q < p.length; q++) seg(p[q - 1], p[q], n);
    };
    const its = itemsFor(m);
    const center = (e: Entry): [number, number] => (e.item >= 0 && its[e.item] ? [its[e.item].x_m, its[e.item].y_m] : [e.x, e.y]);
    if (pb && m >= 1 && frames[m]) {
      const A = frames[m - 1], B = frames[m];
      for (const [gi, e] of B) {
        const ent = pb.groups[gi][2], size = membersHere(pb.groups, gi, e);
        const prev = A.get(gi);
        // friends who met at the till: the walk of the one who came is drawn below, nobody comes in at the door
        if (!prev && (kids.get(gi) ?? []).some((c) => A.has(c) && !B.has(c))) continue;
        add(prev ? center(prev) : pb.entrances[ent] ?? pb.entrances[0], center(e), size, gi);
      }
      for (const [gi, e] of A) {
        if (B.has(gi)) continue;
        const par = pb.groups[gi][5] ?? -1;
        const toward = par >= 0 && B.has(par) ? center(B.get(par)!) : (pb.exits[pb.groups[gi][3]] ?? pb.exits[0]);
        add(center(e), toward, pb.groups[gi][1], gi);
      }
    }
    if (G.byMinute.size > 4 * TRAFFIC_WINDOW_MIN) G.byMinute.delete(G.byMinute.keys().next().value as number);
    G.byMinute.set(m, acc);
    return acc;
  };
  const trafficLayer = useMemo<HeatLayer | null>(() => {
    if (!pb || (heatMode !== "traffic" && heatMode !== "both") || !frames.length) return null;
    const { cell, x0, y0, nx, ny } = trafficGrid;
    const sum = new Float32Array(nx * ny);
    for (let m = Math.max(1, mNow - TRAFFIC_WINDOW_MIN + 1); m <= mNow; m++) {
      const g = minuteTraffic(m);
      for (let c = 0; c < sum.length; c++) sum[c] += g[c];
    }
    let peak = 4;
    for (let c = 0; c < sum.length; c++) if (sum[c] > peak) peak = sum[c];
    const top = peak * 0.6;
    const both = heatMode === "both";
    const cut = (both ? 0.15 : 0.1) * top;
    const values = Array.from({ length: ny }, (_, j) => Array.from(sum.subarray(j * nx, (j + 1) * nx), (v) => (v > cut ? v : null)));
    const tr = (v: number) => Math.sqrt(Math.min(1, v / top));
    return { x0, y0, cell, nx, ny, values, opacity: 0.7, color: (v: number) => (both ? trafficOverlayRgba(tr(v)) : trafficRgb(tr(v))) };
  }, [trafficGrid, mNow, heatMode]);
  const noiseLayer = useMemo<HeatLayer | null>(() => {
    const ng = pb?.noise_grid;
    if (!ng || (heatMode !== "noise" && heatMode !== "both") || !ng.frames.length) return null;
    const fr = ng.frames[Math.min(ng.frames.length - 1, Math.floor(mNow / ng.every_min))];
    let k = 0;
    const values = ng.inside.map((row) => Array.from(row, (c) => (c === "1" ? fr[k++] : null)));
    return { ...ng, values, color: (v: number) => noiseRgb(v), opacity: heatMode === "both" ? 0.5 : 0.75 };
  }, [pb, mNow, heatMode]);

  const minuteNow = T ? Math.min(T - 1, Math.floor(t)) : 0;
  useEffect(() => { onMinute?.(minuteNow); }, [minuteNow]);

  // Everything that only changes when the simulated minute changes: where each person stands at the
  // start and end of the minute, the route between, and the colour. Computed once per minute, not per frame.
  const m0 = T ? Math.min(T - 1, Math.floor(t)) : 0;
  const m1 = T ? Math.min(T - 1, m0 + 1) : 0;
  // who somebody is when they join their friends' group: they keep their looks (3D)
  const looks = useMemo(() => {
    const out = new Map<string, string>();
    if (pb && is3d) for (let m = 1; m < frames.length; m++) for (const [me, was] of joinsAt(frames, kids, pb.groups, m)) if (!out.has(me)) out.set(me, was);
    return out;
  }, [pb, is3d, frames, kids]);
  const minuteState = useMemo(() => {
    if (!pb || !T) return null;
    const A = frames[m0];
    const B = frames[m1];
    const states = pb.states;
    const targetsAt = (m: number): Map<string, Target> => {
      const hit = targetCache.current.get(m);
      if (hit) return hit;
      const items = itemsFor(m);
      const nav = navAt(m);
      const out = new Map<string, Target>();
      const F = frames[m];
      const taken = new Set<number>();
      const standing: { key: string; gi: number; k: number; p: Pt; q?: Pt; state: string; front?: boolean }[] = [];
      const circles: { gi: number; size: number; x: number; y: number; state: string }[] = [];
      let ex: number[] | null = null;
      for (const [gi, e] of F) {
        const size = e.item < 0 && e.extra < 0 ? -e.extra : pb.groups[gi][1], state = states[e.state];   // negative: part of the group is here
        if (e.item >= 0 && items[e.item]) {
          if (!ex) {
            ex = new Array<number>(items.length).fill(0);
            for (const [mm, it, d] of pb.chair_moves ?? []) { if (mm > m) break; if (it < ex.length) ex[it] += d; }
          }
          const bits = seatBits(e.extra);
          const cluster = joinedAt(gi, m);
          // every seat has a fixed place, whoever else is at the table and however many chairs were pulled up
          const spots = cluster
            ? cluster.flatMap((i) => (items[i] ? Array.from({ length: Math.max(1, seatsNow(items[i], m, ex?.[i] ?? 0)) }, (_, b) => ({ p: seatPlace(items, i, b, layout.room), item: i, b })) : []))
            : Array.from({ length: (bits[bits.length - 1] ?? size - 1) + 1 }, (_, b) => ({ p: seatPlace(items, e.item, b, layout.room), item: e.item, b }));
          const here = bits.length ? bits.length : size;
          for (let k = 0; k < here; k++) {
            const b = bits[k] ?? k;
            out.set(personKey(gi, k, m), { ...spots[b % spots.length], gi, k, state });
          }
          continue;
        }
        const sv = e.extra > 0 ? pb.servers[e.extra - 1] : undefined;
        const q = sv?.qdir ?? [1, 0];
        if (sv?.front && sv.turn && sv.row) {
          const [fx, fy] = sv.front, t = sv.turn, bend = 0.6 * (sv.row - 1);
          const cx = fx + q[0] * bend, cy = fy + q[1] * bend;
          const along = (e.x - fx) * q[0] + (e.y - fy) * q[1];
          const s0 = along <= bend + 0.1 ? along : bend + (e.x - cx) * t[0] + (e.y - cy) * t[1];
          for (let k = 0; k < size; k++) {
            const s1 = Math.max(0, s0 + 0.6 * (k - (size - 1) / 2));
            const a1 = Math.min(s1, bend), b1 = Math.max(0, s1 - bend);
            standing.push({ key: personKey(gi, k, m), gi, k, p: [fx + q[0] * a1 + t[0] * b1, fy + q[1] * a1 + t[1] * b1], q: s1 <= bend ? q : t, state, front: s1 < 0.3 });
          }
          continue;
        }
        if (!sv) {
          circles.push({ gi, size, x: e.x, y: e.y, state });
          continue;
        }
        for (let k = 0; k < size; k++) {
          const off = 0.6 * (k - (size - 1) / 2);
          standing.push({ key: personKey(gi, k, m), gi, k, p: [e.x + q[0] * off, e.y + q[1] * off], q: sv?.qdir, state });
        }
      }
      if (nav) for (const s of out.values()) {       // nobody stands where somebody sits
        const c = cellOf(nav, s.p[0], s.p[1]);
        for (const dj of [-1, 0, 1]) for (const di of [-1, 0, 1]) taken.add(c + dj * nav.nx + di);
      }
      for (const s of standing) {
        let p = s.p;
        if (nav) {
          // people looking around for a seat don't stand on the chairs; everyone keeps 40 cm from the next person
          const c = nearestFree(nav, cellOf(nav, p[0], p[1]), taken, 4000, s.state === "SEARCHING");
          p = cellCenter(nav, c);
          for (const dj of [-1, 0, 1]) for (const di of [-1, 0, 1]) taken.add(c + dj * nav.nx + di);
        }
        out.set(s.key, { p, gi: s.gi, k: s.k, item: -1, b: 0, q: s.q, state: s.state, front: s.front });
      }
      // friends who wait or look around stand in a circle and face each other, on free floor out of everybody's way
      for (const c of circles) {
        const ring = nav ? standInCircle(nav, [c.x, c.y], c.size, taken, c.gi) : null;
        for (let k = 0; k < c.size; k++) {
          let p: Pt, q: Pt | undefined;
          if (ring) { p = ring.at[k]; if (c.size > 1) q = [(p[0] - ring.mid[0]), (p[1] - ring.mid[1])]; }
          else if (nav) p = cellCenter(nav, nearestFree(nav, cellOf(nav, c.x, c.y), taken, 4000, true));
          else { const a = (2 * Math.PI * k) / c.size, r = c.size > 1 ? 0.4 : 0; p = [c.x + r * Math.cos(a), c.y + r * Math.sin(a)]; }
          if (nav) { const n = cellOf(nav, p[0], p[1]); for (const dj of [-1, 0, 1]) for (const di of [-1, 0, 1]) taken.add(n + dj * nav.nx + di); }
          out.set(personKey(c.gi, k, m), { p, gi: c.gi, k, item: -1, b: 0, q, state: c.state });
        }
      }
      if (targetCache.current.size > 12) targetCache.current.delete(targetCache.current.keys().next().value as number);
      targetCache.current.set(m, out);
      return out;
    };
    const counts: Record<string, number> = {};
    const colorOf = new Map<number, string>();
    for (const gi of new Set<number>([...A.keys(), ...B.keys()])) {
      const cur = A.get(gi) ?? B.get(gi)!, pidx = pb.groups[gi][0], size = membersHere(pb.groups, gi, cur);
      const server = cur.item < 0 && cur.extra > 0 ? pb.servers[cur.extra - 1] : undefined;
      const step = journeyStep(states[cur.state], server, machinesOnly);
      if (A.has(gi)) counts[step] = (counts[step] ?? 0) + size;
      colorOf.set(gi, colorBy === "persona" ? personaColor[pidx] : JOURNEY_COLOR[step]);
    }

    const TA = targetsAt(m0);
    const TB = targetsAt(m1);
    const movers: Mover[] = [];
    // people of a party who sit down with their friends this minute: one person, from where they stood to their seat
    const joins = joinsAt(frames, kids, pb.groups, m1), came = new Set(joins.values());
    for (const key of new Set<string>([...TA.keys(), ...TB.keys()])) {
      if (came.has(key) && !TB.has(key)) continue;
      let a = TA.get(key);
      const b = TB.get(key), gi = (a ?? b)!.gi, k = (a ?? b)!.k;
      const g = pb.groups[gi];
      let start: Pt = a ? a.p : (pb.entrances[g[2]] ?? pb.entrances[0]);
      let end: Pt = b ? b.p : (pb.exits[g[3]] ?? pb.exits[0]);
      if (!a) {
        const from = TA.get(joins.get(key) ?? "");
        if (from) { start = from.p; a = from; }
      }
      const v = (g[4] ?? 130) / 100;
      const moved = Math.hypot(end[0] - start[0], end[1] - start[1]) > 0.05;
      const fm = finderAt(m0), nm = navAt(m0);
      const path = moved && fm && nm ? varyPath(nm, fm.path(start, end), routeVariant(gi)) : [start, end];
      const L = moved ? pathLength(path) : 0;
      const slack = Math.max(0, 60 - L / v - 0.8 * g[1]);
      const root = g[6] != null ? g[5]! : gi, onOwn = (s?: Target) => !!s && pb.groups[s.gi][6] != null;
      // back from a machine with something in their hands; somebody who leaves while their friends stay says goodbye first
      const holds = !!b && b.state !== "AT_STATION" && !!a && (a.state === "AT_STATION" || (onOwn(a) && a.state === "SEARCHING"));
      const bye = !!a && a.item >= 0 && !onOwn(a) && (!b || b.state === "ON_STAIRS") && B.has(a.gi) && B.get(a.gi)!.item === A.get(a.gi)?.item;
      const delay = frac(gi * 0.6180339887) * slack * 0.7 + (k * 0.6) / v;
      movers.push({ key, gi, k, path, L, v, delay, enter: !a, leave: !b, color: colorOf.get(gi) ?? "#888", a, b, who: [root, +key.split("_")[1]], holds, bye });
    }
    // a seat or a place in a queue that changes hands: the one who leaves goes first
    const walks = movers.map((mv) => ({ from: mv.path[0], to: mv.path[mv.path.length - 1], t0: mv.delay, L: mv.L, v: mv.v }));
    handOver(walks);
    walks.forEach((w, i) => { movers[i].delay = w.t0; });
    const taken = new Map<number, Set<number>>();
    for (const s of TA.values()) if (s.item >= 0) { const q = taken.get(s.item) ?? new Set<number>(); q.add(s.b); taken.set(s.item, q); }
    return { counts, movers, taken };
  }, [pb, T, frames, m0, m1, layout, navAt, finderAt, itemsFor, colorBy, personaColor, kids, joinsByGroup, machinesOnly, personKey]);

  // Per frame: only move the dots along their routes.
  const dotSource = useMemo(() => new LiveDotsSource(), []);
  const tau = (t - m0) * 60;
  const dots = useMemo(() => {
    if (!minuteState || is3d) return [];
    const placed: { k: string; x: number; y: number; c: string; moving: boolean }[] = [];
    for (const mv of minuteState.movers) {
      const d = Math.min(mv.L, Math.max(0, (tau - mv.delay) * mv.v));
      if (mv.enter && tau < mv.delay) continue;
      if (mv.leave && d >= mv.L - 1e-6 && mv.L > 0) continue;
      const [x, y] = mv.L > 0 ? pointAlong(mv.path, d) : mv.path[0];
      placed.push({ k: mv.key, x, y, c: mv.color, moving: mv.L > 0 && d > 0 && d < mv.L });
    }
    const nm = navAt(m0);
    if (nm) separate(placed, nm);
    return placed.map(({ k, x, y, c }) => ({ k, x, y, c }));
  }, [minuteState, is3d, is3d ? 0 : tau, navAt, m0]);
  // Chairs being carried: from a nearby table or the storage room to a group's table, and back when it leaves.
  // Each carry walks the real route and takes CARRY_MIN simulated minutes on screen.
  const carryPaths = useMemo(() => {
    const out: { m: number; c: number; path: Pt[]; L: number }[] = [];
    if (!pb?.chair_carries?.length) return out;
    for (const [m, from, to, c] of pb.chair_carries) {
      const g = navAt(m), f = finderAt(m), its = itemsFor(m);
      let store: Pt | null = pb.storage_xy ?? null;
      if (store && g) store = cellCenter(g, nearestFree(g, cellOf(g, store[0], store[1])));   // just outside its door
      const at = (i: number): Pt | null => (i >= 0 ? (its[i] ? [its[i].x_m, its[i].y_m] : null) : store);
      const a = at(from), b = at(to);
      if (!a || !b) continue;
      const path = f ? f.path(a, b) : [a, b];
      out.push({ m, c, path, L: pathLength(path) });
    }
    return out;
  }, [pb, navAt, finderAt, itemsFor]);
  // Furniture plan: the arrangement of each time slot, what staff change at its start, and their walks.
  const planSlots = useMemo(() => (pb?.slots ?? []).map((sl, k) => {
    const items = layout.items.map((it, i) => sl.items[String(i)] ?? it);
    return { k, start: sl.start, label: sl.label, note: layout.schedule?.[k]?.note, items };
  }), [pb, layout]);
  const planChanges = useMemo(() => planSlots.map((sl, k) => describeChanges(k ? planSlots[k - 1].items : layout.items, sl.items)), [planSlots, layout]);
  const planCarries = useMemo(() => {
    const out: { m: number; path: Pt[]; L: number }[] = [];
    for (let k = 1; k < planSlots.length; k++) {
      const a = planSlots[k - 1].items, b = planSlots[k].items, f = finderAt(planSlots[k].start);
      let n = 0;
      for (let i = 0; i < b.length; i++) {
        if (!a[i] || Math.hypot(a[i].x_m - b[i].x_m, a[i].y_m - b[i].y_m) < 0.3) continue;
        const from: Pt = [a[i].x_m, a[i].y_m], to: Pt = [b[i].x_m, b[i].y_m];
        const path = f ? f.path(from, to) : [from, to];
        out.push({ m: planSlots[k].start + (n++ % 6) * 0.5, path, L: pathLength(path) });
      }
    }
    return out;
  }, [planSlots, finderAt]);
  const carryDots = useMemo(() => {
    const out: LiveDot[] = [];
    for (let n = 0; n < planCarries.length; n++) {
      const cp = planCarries[n];
      if (cp.m > t || t - cp.m >= PLAN_CARRY_MIN) continue;
      const p = (t - cp.m) / PLAN_CARRY_MIN, e = p < 0.5 ? 2 * p * p : 1 - (-2 * p + 2) ** 2 / 2;
      const [x, y] = pointAlong(cp.path, e * cp.L);
      out.push({ k: `plan_${n}`, x, y, c: "#8b6b4a", shape: "chair" });
    }
    for (let n = 0; n < carryPaths.length; n++) {
      const cp = carryPaths[n];
      if (cp.m > t) break;
      const p = (t - cp.m) / CARRY_MIN;
      if (p >= 1) continue;
      const e = p < 0.5 ? 2 * p * p : 1 - (-2 * p + 2) ** 2 / 2;       // ease in and out
      const [x, y] = pointAlong(cp.path, e * cp.L);
      for (let k = 0; k < cp.c; k++) out.push({ k: `carry_${n}_${k}`, x: x + 0.3 * k, y: y + 0.12 * k, c: "#e8843c", shape: "chair" });
    }
    return out;
  }, [carryPaths, planCarries, t]);
  useLayoutEffect(() => { dotSource.set(carryDots.length ? [...dots, ...carryDots] : dots); }, [dots, carryDots, dotSource]);
  // Modular chairs a group takes together turn so their open corner faces the middle of the group, and turn back
  // when the group leaves (the high back is the L on two sides; the seat opens towards the other two).
  const turnPlans = useMemo(() => {
    const out: { t0: number; t1: number; i: number; from: number; to: number }[] = [];
    const its0 = layout.items;
    for (const [t0, t1, , ...its] of pb?.table_joins ?? []) {
      // chairs set as a sofa or a cross keep their angle: their shape is the point
      const ms = its.filter((i) => its0[i]?.decor === "modular_chair" && !its0[i]?.arrangement);
      if (ms.length < 2) continue;
      const cx = its.reduce((a, i) => a + (its0[i]?.x_m ?? 0), 0) / its.length;
      const cy = its.reduce((a, i) => a + (its0[i]?.y_m ?? 0), 0) / its.length;
      for (const i of ms) {
        const it = its0[i];
        const middle = (Math.atan2(cy - it.y_m, cx - it.x_m) * 180) / Math.PI;       // one of the two open sides to the middle,
        const off = (a: number) => Math.abs(((((middle - a - it.rotation_deg) % 360) + 540) % 360) - 180);
        const want = middle - (off(0) <= off(90) ? 0 : 90);                              // whichever takes less turning
        const d = ((((want - it.rotation_deg) % 360) + 540) % 360) - 180;              // the short way round
        // as far as there is room: a chair that stands close to another one can't swing through it
        const now = itemsFor(t0), near = now.filter((o, j) => j !== i && !o.stored && o.decor !== "stage" && Math.hypot(o.x_m - it.x_m, o.y_m - it.y_m) < 0.5 + Math.hypot(o.dimensions_m.width, o.dimensions_m.depth) / 2)
          .map((o) => ({ ...o, rotation_deg: out.find((r) => r.t0 === t0 && now[r.i] === o)?.to ?? o.rotation_deg }));
        let to = it.rotation_deg;
        for (let s = 1; s <= 12; s++) {
          const a = it.rotation_deg + (d * s) / 12;
          if (near.some((o) => footprintsTouch({ ...it, rotation_deg: a }, o)) || rectCorners(it.x_m, it.y_m, it.dimensions_m.width - 0.04, it.dimensions_m.depth - 0.04, a).some(([x, y]) => !insidePoly(layout.room.vertices_m, x, y))) break;
          to = a;
        }
        if (Math.abs(to - it.rotation_deg) > 4) out.push({ t0, t1, i, from: it.rotation_deg, to });
      }
    }
    return out;
  }, [pb, layout, itemsFor]);
  const tq = Math.round(t * (is3d ? 1200 : 40)) / (is3d ? 1200 : 40);     // in 3D every step of a turning chair is seen
  const shownLayout = useMemo(() => {
    const base = { ...liveLayout, items: itemsFor(mNow) };
    let turned: Map<number, number> | null = null;
    const ease = (p: number) => (p < 0.5 ? 2 * p * p : 1 - (-2 * p + 2) ** 2 / 2);
    for (const r of turnPlans) {
      if (tq < r.t0 || tq > r.t1 + TURN_MIN) continue;
      const pin = Math.min(1, (tq - r.t0) / TURN_MIN), pout = tq > r.t1 ? Math.min(1, (tq - r.t1) / TURN_MIN) : 0;
      const f = ease(pin) * (1 - ease(pout));
      if (f > 0.001) (turned ??= new Map()).set(r.i, r.from + (r.to - r.from) * f);
    }
    if (!turned) return base;
    const tm = turned;
    return { ...base, items: base.items.map((it, i) => (tm.has(i) && it.decor === "modular_chair" ? { ...it, rotation_deg: tm.get(i)! } : it)) };
  }, [liveLayout, turnPlans, tq, itemsFor, mNow]);
  const planMarks = useMemo<PlanMark[] | null>(() => {
    if (!planSlots.length) return null;
    const k = slotIndex(pb, mNow);
    const out: PlanMark[] = [];
    const labelled: [number, number][] = [];
    const label = (x: number, y: number, text: string) => {     // one label per cluster of marks
      if (labelled.some(([a, b]) => Math.hypot(a - x, b - y) < 3.5)) return undefined;
      labelled.push([x, y]);
      return text;
    };
    const now = itemsFor(mNow);
    const nxt = planSlots[k + 1];
    if (nxt && mNow >= nxt.start - PLAN_SOON_MIN) {
      const cur = planSlots[k].items;
      cur.forEach((it, i) => {
        const b = nxt.items[i];
        if (!b || (Math.hypot(it.x_m - b.x_m, it.y_m - b.y_m) < 0.05 && it.decor === b.decor && !!it.stored === !!b.stored)) return;
        out.push({ x: it.x_m, y: it.y_m, w: it.dimensions_m.width, d: it.dimensions_m.depth, rot: it.rotation_deg, tone: "soon",
          label: label(it.x_m, it.y_m, `moves at ${minToClock(nxt.start)}`) });
      });
    }
    const cur = planSlots[k];
    if (k > 0 && mNow < cur.start + PLAN_MOVED_MIN) {
      const prev = planSlots[k - 1].items;
      cur.items.forEach((it, i) => {
        const a = prev[i];
        if (!a || (Math.hypot(it.x_m - a.x_m, it.y_m - a.y_m) < 0.05 && it.decor === a.decor && !!it.stored === !!a.stored)) return;
        if (it.stored) return;
        out.push({ x: it.x_m, y: it.y_m, w: it.dimensions_m.width, d: it.dimensions_m.depth, rot: it.rotation_deg, tone: "moved",
          label: label(it.x_m, it.y_m, "set up by staff") });
      });
    }
    for (const st of storageSummary(now).stacks)
      if (st.n > 1) out.push({ x: st.x, y: st.y, w: 0.5, d: 0.5, rot: 0, tone: "stack", label: `×${st.n}` });
    return out;
  }, [planSlots, pb, mNow, itemsFor]);
  const heatLayers = useMemo(() => [noiseLayer, trafficLayer].filter((l): l is HeatLayer => !!l), [noiseLayer, trafficLayer]);
  // The 3D view: the same minute as the plan, plus who sits where and which chairs change hands.
  const minute3d = useMemo<MinuteInput | null>(() => (!is3d || !pb || !minuteState ? null : {
    m0, pb, layout, moves: minuteState.movers, itemsA: itemsFor(m0), itemsB: itemsFor(m1), extra: chairExtra, finder: finderAt(m0), nav: navAt(m0), mensa: !machinesOnly,
    looks, rotOf: (i, m) => turnPlans.find((r) => r.i === i && r.t0 <= m && m < r.t1)?.to,
  }), [is3d, pb, layout, minuteState, m0, m1, itemsFor, chairExtra, finderAt, navAt, machinesOnly, turnPlans, looks]);
  const personInfo = useCallback((key: string): PersonInfo | null => {
    const mv = minuteState?.movers.find((q) => q.key === key), gi = mv?.gi;
    if (!pb || !mv || gi == null) return null;
    const pk = result.persona_kpis[pb.groups[gi][0]], s = mv.a ?? mv.b, item = s?.item ?? -1, e = frames[m0].get(gi);
    const server = e && e.item < 0 && e.extra > 0 ? pb.servers[e.extra - 1] : undefined;
    const step = s ? JOURNEY.find((j) => j.key === journeyStep(s.state, server, machinesOnly))?.label ?? "" : "";
    // what they hear most: somebody talking at another seat, a queue, or the stage
    const src = item >= 0 ? pb.item_src?.[m0]?.[item] ?? -1 : -1, nI = layout.items.length, nS = pb.static?.length ?? 0;
    let hears: string | null = null;
    if (src >= 0 && src !== item) {
      const its = itemsFor(m0), me = its[item], far = (x: number, y: number) => `${Math.max(1, Math.round(Math.hypot(x - me.x_m, y - me.y_m)))} m away`;
      if (src < nI) hears = `people talking ${far(its[src].x_m, its[src].y_m)}`;
      else if (src < nI + nS) hears = pb.static![src - nI].startsWith("stage_event") ? "what is on the stage" : layout.room.features.find((f) => f.id === pb.static![src - nI])?.label ?? "the counter";
      else { const q = pb.servers[src - nI - nS]; hears = q ? `the queue at “${q.label}”${q.front ? `, ${far(q.front[0], q.front[1])}` : ""}` : null; }
    }
    const root = pb.groups[gi][6] != null ? pb.groups[gi][5]! : gi;
    return {
      hears, who: pk?.name ?? "Visitor", color: mv.color, group: pb.groups[root][1], limit: pk?.noise_limit_db ?? null, db: item >= 0 ? pb.item_db[m0]?.[item] ?? null : null,
      doing: !mv.a ? "Coming in" : !mv.b ? `${step}, then leaving` : step,
    };
  }, [minuteState, pb, result, frames, m0, machinesOnly, layout, itemsFor]);
  const noSelect = useCallback(() => {}, []);

  if (!pb || !T || !minuteState)
    return <div className="empty">This run has no live recording. Run the simulation again (live recording is on by default).</div>;

  const { counts } = minuteState;
  const planSlot = pb.slots?.length ? pb.slots[slotIndex(pb, mNow)].label : null;
  const modularNow = (() => {
    if (!pb.module_specs) return null;
    let chairs = 0, tables = 0;
    for (const it of shownLayout.items) {
      if ((it as Item & { stored?: boolean }).stored) continue;
      if (it.decor === "modular_chair") chairs++;
      else if (it.decor === "modular_table" && !it.modes.some((m) => m.seat_capacity > 0)) tables++;
    }
    return chairs + tables ? { chairs, tables } : null;
  })();
  const inside = Object.values(counts).reduce((s, v) => s + v, 0);
  const stairWait = pb.stair_wait?.[m0]?.length
    ? pb.stair_wait[m0].reduce<[number, number]>((a, w) => [a[0] + w[0], a[1] + w[1]], [0, 0]) : null;
  const dbNow = pb.item_db[m0];
  const roomDb = result.timeseries.room_db_mean[m0];
  const clock = minToClock(m0);
  const secs = Math.floor((t - m0) * 60);
  const atClose = t >= T;
  const clockFull = atClose ? `${minToClock(T)} closed` : speed < 1 ? `${clock}:${String(secs).padStart(2, "0")}` : clock;
  const jump = (m: number) => { setT(Math.max(0, Math.min(T, m))); };
  const hotFood = m0 >= 180;
  const onStage = pb.stage?.find((e) => m0 >= e.start && m0 < e.end) ?? null;
  const steps = JOURNEY.filter((j) => (machinesOnly ? MACHINE_STEPS : MENSA_STEPS).includes(j.key) || (j.key === "listen" && !!pb.stage?.length));

  return (
    <div className="live">
      <div className="live-main">
        <div className="live-controls">
          <button className="primary play" onClick={() => { if (t >= T) setT(0); setPlaying(!playing); }} aria-label={playing ? "Pause" : "Play"}>
            {playing ? <><Icon name="pause" size={14} /> Pause</> : <><Icon name="play" size={14} /> Play</>}
          </button>
          <div className="clock" aria-live="off">{clockFull}</div>
          <input className="timeline" type="range" min={0} max={T} step={1} value={t >= T ? T : m0}
            onChange={(e) => { setPlaying(false); setT(parseInt(e.target.value)); }} aria-label="Time of day" />
          <div className="seg" role="group" aria-label="Playback speed">
            {SPEEDS.map((s) => (
              <button key={s.label} title={s.hint} className={speed === s.v ? "on" : ""} onClick={() => setSpeed(s.v)}>{s.label}</button>
            ))}
          </div>
        </div>
        <div className="live-jumps">
          <div className="seg" role="group" aria-label="Step">
            <button onClick={() => jump(m0 - 10)} title="10 minutes back">−10 min</button>
            <button onClick={() => jump(m0 - 1)} title="1 minute back">−1 min</button>
            <button onClick={() => jump(m0 + 1)} title="1 minute forward">+1 min</button>
            <button onClick={() => jump(m0 + 10)} title="10 minutes forward">+10 min</button>
          </div>
          <label className="inline small">Go to
            <input type="time" step={60} min="08:00" max={minToClock(T)} value={atClose ? minToClock(T) : clock}
              onChange={(e) => { if (e.target.value) { setPlaying(false); jump(clockToMin(e.target.value)); } }} />
          </label>
          <span className="muted small">Quick:</span>
          {(machinesOnly ? MACHINE_JUMPS : JUMPS).filter((j) => j.m < T).map((j) => (
            <button key={j.m} className="small-btn" onClick={() => jump(j.m)}>{j.label}</button>
          ))}
          {(pb.stage ?? []).map((e) => (
            <button key={`s${e.start}`} className="small-btn" title="Two minutes before it starts" onClick={() => jump(Math.max(0, e.start - 2))}>{minToClock(e.start)} {(e.title || e.kind).toLowerCase()}</button>
          ))}
        </div>
        <div className="live-jumps">
          <span className="muted small">View:</span>
          <div className="seg" role="group" aria-label="View">
            <button className={is3d ? "" : "on"} onClick={() => show3d(false)}>2D plan</button>
            <button className={is3d ? "on" : ""} onClick={() => show3d(true)} disabled={no3d}
              title={no3d ? "This browser can't show 3D (WebGL is off or not supported)" : "Walk through the same day in 3D"}>3D room</button>
          </div>
          <span className="muted small">Heatmap:</span>
          <div className="seg" role="group" aria-label="Heatmap">
            <button className={heatMode === "none" ? "on" : ""} onClick={() => setHeatMode("none")}>None</button>
            <button className={heatMode === "traffic" ? "on" : ""} onClick={() => setHeatMode("traffic")}>Traffic (last {TRAFFIC_WINDOW_MIN} min)</button>
            <button className={heatMode === "noise" ? "on" : ""} onClick={() => setHeatMode("noise")} disabled={!pb.noise_grid}>Noise right now</button>
            <button className={heatMode === "both" ? "on" : ""} onClick={() => setHeatMode("both")} disabled={!pb.noise_grid}>Traffic + noise</button>
          </div>
        </div>
        <div className="plan-wrap">
          {(showNoise || heatMode !== "none") && (
            <div className="map-legend-float">
              {(showNoise || heatMode === "noise" || heatMode === "both") && (
                <NoiseLegend title={heatMode === "noise" || heatMode === "both" ? "Noise right now" : "Tables: noise right now"} />
              )}
              {heatMode === "traffic" && <RampLegend title={`People walking · last ${TRAFFIC_WINDOW_MIN} min`} low="few" high="many" colors={[0, 0.33, 0.66, 1].map((v) => rgbCss(trafficRgb(v)))} />}
              {heatMode === "both" && <RampLegend title="People walking (purple on top)" low="few" high="many" colors={[0.1, 0.4, 0.7, 1].map((v) => { const c = trafficOverlayRgba(v); return `rgba(${c[0]},${c[1]},${c[2]},${c[3]})`; })} />}
            </div>
          )}
          {is3d && minute3d ? (
            <Suspense fallback={<div className="live3d live3d-loading muted">Building the room…</div>}>
              <LiveView3D key={result.run_id} layout={layout} pb={pb} minute={minute3d} items={shownLayout.items} liveDb={showNoise ? dbNow : null} heat={heatLayers}
                slots={planSlots} itemsAt={itemsFor} finderAt={finderAt} time={timeNow} info={personInfo} onFail={() => setNo3d(true)} />
            </Suspense>
          ) : <Floorplan layout={shownLayout} selection={null} onSelect={noSelect} editable={false} overlay="none" period="lunch"
            validation={null} result={null} minute={m0} liveSource={dotSource} liveDb={showNoise ? dbNow : null}
            heatLayers={heatLayers} chairExtra={chairExtra} chairsTaken={minuteState?.taken} joinedBoxes={joinedBoxes} marks={planMarks} onStage={onStage} />}
        </div>
        <div className="map-legend">
          <label className="check"><input type="checkbox" checked={showNoise} onChange={(e) => setShowNoise(e.target.checked)} /> Colour tables by how loud it is there</label>
          <span className="muted">{is3d ? "Each figure is one person; the shirt colour is the dot colour" : "Each dot is one person"} · one simulated day (seed {pb.seed})</span>
        </div>
      </div>

      <aside className="live-side">
        <div className="now-card">
          <div className="now-row"><span>People inside</span><b>{inside}</b></div>
          <div className="now-row"><span>Noise at the seats</span><b className={roomDb > 70 ? "bad" : ""}>{roomDb?.toFixed(0)} dB</b></div>
          {!!pb.stage?.length && (
            <div className="now-row"><span>On the stage</span><b className="words">{onStage ? `${onStage.title || onStage.kind} · ${counts.listen ?? 0} listening` : "nothing right now"}</b></div>
          )}
          {planSlot && <div className="now-row"><span>Furniture plan</span><b className="words">{planSlot.replace(/\s*\(\d\d:\d\d\)$/, "")}</b></div>}
          {modularNow && (
            <div className="now-row" title="Modular high-back chairs: visitors lay a free one down as a table when they need a surface, and stand one up when they need a seat">
              <span>Modular chairs</span><b className="words">{modularNow.chairs} up · {modularNow.tables} as tables</b>
            </div>
          )}
          {stairWait && (
            <div className="now-row"><span>Waiting at the stairs</span><b className={`words ${stairWait[0] + stairWait[1] >= 8 ? "bad" : ""}`}>{stairWait[0]} up · {stairWait[1]} down</b></div>
          )}
          {machinesOnly ? (
            <div className="now-food bakery">No food counter: coffee, snacks and water from the machines (cash, coins or card)</div>
          ) : (
            <div className={`now-food ${hotFood ? "hot" : "bakery"}`}>
              {hotFood ? "Hot food is being served (from 11:00)" : "Before 11:00: croissants, pastries and coffee only"}
            </div>
          )}
        </div>

        {!!pb.stage?.length && (
          <div className="plan-card">
            <h3>On the stage today</h3>
            <div className="muted small">During an event the seats in front of the stage are its audience. The rest of the day people sit and work there. Click one to watch it.</div>
            {pb.stage.map((e) => (
              <button key={e.start} className={`slot${e === onStage ? " on" : ""}`} onClick={() => jump(Math.max(0, e.start - 2))}>
                <b>{minToClock(e.start)}–{minToClock(e.end)} · {e.title || (e.kind === "music" ? "Music" : "Talk")}</b>
                <span className="muted small">{e.kind === "music" ? "music" : "talk"}, {Math.round(e.db)} dB at 1 m · {e.audience.length} seats face the stage</span>
              </button>
            ))}
          </div>
        )}
        {planSlots.length > 0 && (() => {
          const k = slotIndex(pb, mNow);
          const store = storageSummary(itemsFor(mNow)).text;
          return (
            <div className="plan-card">
              <h3>Furniture plan by time of day</h3>
              <div className="muted small">Staff rearrange at these times. Click one to watch it happen.</div>
              {planSlots.map((sl, j) => (
                <button key={j} className={`slot${j === k ? " on" : ""}`} onClick={() => jump(Math.max(0, sl.start - (j ? 16 : 0)))}
                  title={j ? "Jumps to 16 minutes before: the furniture that will move is marked, then staff carry it over" : "The set-up at opening"}>
                  <b>{minToClock(sl.start)} · {sl.label.replace(/\s*\(\d\d:\d\d\)$/, "")}</b>
                  {sl.note && <span className="muted small">{sl.note}</span>}
                  {planChanges[j].length > 0 && (
                    <ul>{(j ? planChanges[j] : planChanges[j].map((c) => `${c} (before opening)`)).map((c) => <li key={c}>{c}</li>)}</ul>
                  )}
                </button>
              ))}
              <div className="store">
                <b>In the storage room now:</b> {store.length ? store.join(", ") : "nothing (all furniture is out)"}
              </div>
              <div className="muted small">On the plan: dashed orange = moves at the next change, green = just set up by staff, ×n = a stack.</div>
            </div>
          );
        })()}

        {pb.menu && (
          <>
            <h3>Today's menu · {pb.menu.weekday} {pb.menu.date}</h3>
            <ul className="menu-list">
              {Object.entries(pb.menu.by_slot).map(([sl, names]) => (
                <li key={sl}><b>Counter {sl}:</b> {names.join(" · ") || "–"}</li>
              ))}
            </ul>
            <p className="muted small">Friends who want different dishes split up, queue at different counters and meet again at their table.</p>
          </>
        )}
        {pb.staff && Object.keys(pb.staff).length > 0 && (
          <>
            <h3>Cashiers on duty</h3>
            <ul className="staff-list">
              {Object.entries(pb.staff).map(([fid, st]) => (
                <li key={fid}>
                  <b>{layout.room.features.find((f) => f.id === fid)?.label ?? fid}:</b> {st.name}
                  <span className="muted small"> ×{st.time_factor} time</span>
                </li>
              ))}
            </ul>
          </>
        )}
        {joinedBoxes.length > 0 && (
          <p className="muted small"><i className="joined-swatch" /> {joinedBoxes.length} groups sitting at tables pushed together right now (dashed blue outline).</p>
        )}
        {chairExtra.some((v) => v > 0) && (
          <p className="muted small"><i className="chair-swatch" /> {chairExtra.filter((v) => v > 0).reduce((a, b) => a + b, 0)} chairs pulled up to other tables right now (orange). You see them carried over from a nearby table or the storage room, and back when the group leaves; modular chairs turn to face each other when a group takes them together.</p>
        )}

        <h3>The visitor journey</h3>
        <p className="muted small">Live headcount at every step. {is3d ? "Shirt colours match." : "Dot colours on the map match."}</p>
        <ol className="journey">
          {steps.map((j, i) => (
            <li key={j.key}>
              <span className="jnum" style={{ background: j.color, color: inkOn(j.color) }}>{i + 1}</span>
              <span className="jlabel">{j.label}</span>
              <span className="jbar"><i style={{ width: `${Math.min(100, (100 * (counts[j.key] ?? 0)) / Math.max(20, inside))}%`, background: j.color }} /></span>
              <b className="jcount">{counts[j.key] ?? 0}</b>
            </li>
          ))}
          <li className="exit-step"><span className="jnum exit"><Icon name="check" size={12} strokeWidth={2.4} /></span><span className="jlabel">Exit</span></li>
        </ol>
        <p className="muted small">{machinesOnly
          ? "Eating, studying, talking and listening are the time spent on a seat. Many visitors skip the machines and go straight to a seat."
          : "Steps 6–8 (eat, study, talk) are the time spent at a table. Coffee-only visitors skip the tray and food queue."}</p>

        <h3>{is3d ? "Shirt colour" : "Dot colour"}</h3>
        <div className="seg">
          <button className={colorBy === "step" ? "on" : ""} onClick={() => setColorBy("step")}>Journey step</button>
          <button className={colorBy === "persona" ? "on" : ""} onClick={() => setColorBy("persona")}>Who (persona)</button>
        </div>
        {colorBy === "persona" && (
          <ul className="persona-legend">
            {result.persona_kpis.map((pk, i) => (
              <li key={pk.persona_id}><i className="dot" style={{ background: personaColor[i] }} /> {pk.name}</li>
            ))}
          </ul>
        )}
      </aside>
    </div>
  );
}

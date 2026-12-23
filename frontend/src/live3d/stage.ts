import * as THREE from "three";
import type { Layout, Playback } from "../types";
import { stagePlan, type StagePlan } from "../util";
import { pathLength, pointAlong, type PathFinder, type Pt } from "../movement";
import { box, merge, paint, type Actor } from "./people";

type Event3D = NonNullable<Playback["stage"]>[number];
const smooth = (f: number) => { const q = Math.max(0, Math.min(1, f)); return q * q * (3 - 2 * q); };
const APPLAUSE_S = 14, STAY_S = 25, WALK = 1.2;

/** One slide: a title page, a chart or a list, drawn so that it reads as a slide from the back row. */
function slide(title: string, k: number): THREE.CanvasTexture {
  const c = document.createElement("canvas"); c.width = 640; c.height = 360;
  const x = c.getContext("2d")!;
  x.fillStyle = "#fdfcf9"; x.fillRect(0, 0, 640, 360);
  x.fillStyle = "#e8843c"; x.fillRect(0, 0, 640, k ? 10 : 24);
  x.fillStyle = "#2b1d14"; x.textBaseline = "middle";
  if (k === 0) {
    let size = 62; do { x.font = `700 ${size}px Inter, system-ui, sans-serif`; size -= 4; } while (x.measureText(title).width > 560 && size > 24);
    x.textAlign = "center"; x.fillText(title, 320, 180); x.fillStyle = "#e8843c"; x.fillRect(260, 236, 120, 6);
  } else if (k === 1) {
    x.fillRect(60, 40, 260, 18);
    [0.35, 0.6, 0.48, 0.85, 0.7].forEach((v, i) => { x.fillStyle = i === 3 ? "#e8843c" : "#8fb2c4"; x.fillRect(90 + i * 95, 310 - v * 210, 60, v * 210); });
    x.fillStyle = "#2b1d14"; x.fillRect(60, 310, 520, 4);
  } else {
    x.fillRect(60, 40, 320, 18);
    [0.9, 0.7, 0.82, 0.55].forEach((v, i) => { x.fillStyle = "#e8843c"; x.beginPath(); x.arc(78, 112 + i * 58, 9, 0, 7); x.fill(); x.fillStyle = "#5b5048"; x.fillRect(104, 104 + i * 58, 440 * v, 16); });
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

/** What happens on the stage: somebody comes in, presents in front of a screen (or two people play), is applauded and
 *  leaves. When and what comes from the simulation (`playback.stage`); how it looks is staged here. */
export class Stage3D {
  readonly group = new THREE.Group();
  private plan: StagePlan | null;
  private top = 0.4;
  private screen = new THREE.Group();
  private cloth: THREE.Mesh | null = null;
  private gear = new THREE.Group();
  private guitar: THREE.Mesh | null = null;
  private slides = new Map<string, THREE.Texture>();
  private paths = new Map<number, { path: Pt[]; L: number }>();
  constructor(private pb: Playback, layout: Layout, private finderAt: (m: number) => PathFinder | null) {
    const st = layout.items.find((it) => it.decor === "stage"), ev = pb.stage ?? [];
    this.plan = st && ev.length ? stagePlan(st, ev[0].audience.map((i) => layout.items[i]).filter(Boolean)) : null;
    if (!st || !this.plan) return;
    this.top = st.dimensions_m.height;
    const P = this.plan, dark = new THREE.MeshStandardMaterial({ color: "#33383e", metalness: 0.4, roughness: 0.5 }), W = P.screenW, H = (W * 9) / 16, up = 0.72;
    const add = (g: THREE.BufferGeometry, m: THREE.Material, to: THREE.Group) => { const o = new THREE.Mesh(g, m); o.castShadow = o.receiveShadow = true; to.add(o); return o; };
    // a screen on two feet at the back edge of the stage; it rolls down for a talk
    add(merge([box(0.03, up + H + 0.06, 0.03, -W / 2 - 0.03, (up + H + 0.06) / 2, 0), box(0.03, up + H + 0.06, 0.03, W / 2 + 0.03, (up + H + 0.06) / 2, 0), box(W + 0.12, 0.07, 0.07, 0, up + H + 0.08, 0), box(0.05, 0.02, 0.2, -W / 2 - 0.03, 0.01, 0), box(0.05, 0.02, 0.2, W / 2 + 0.03, 0.01, 0)]), dark, this.screen);
    this.cloth = add(new THREE.PlaneGeometry(W, H).translate(0, -H / 2, 0.012), new THREE.MeshStandardMaterial({ color: "#ffffff", emissive: "#ffffff", emissiveIntensity: 0.75, side: THREE.DoubleSide, roughness: 1 }), this.screen);
    this.cloth.position.y = up + H + 0.05;
    this.screen.position.set(P.screen[0], this.top, P.screen[1]); this.screen.rotation.y = Math.PI / 2 - P.front;
    const cm = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6 });
    add(merge([paint(new THREE.CylinderGeometry(0.012, 0.012, 1.42, 8).translate(0, 0.71, 0), "#33383e"), paint(new THREE.CylinderGeometry(0.13, 0.14, 0.02, 18).translate(0, 0.01, 0), "#33383e"), paint(new THREE.SphereGeometry(0.03, 10, 8).translate(0, 1.44, -0.02), "#8f969c")]), cm, this.gear);
    this.guitar = new THREE.Mesh(merge([paint(new THREE.SphereGeometry(0.17, 16, 10).scale(1.05, 0.95, 0.32).translate(-0.1, 0, 0), "#b9793f"), paint(new THREE.SphereGeometry(0.125, 16, 10).scale(1, 1, 0.38).translate(0.1, 0, 0), "#b9793f"),
      paint(new THREE.CylinderGeometry(0.045, 0.045, 0.008, 14).rotateX(Math.PI / 2).translate(0, 0, 0.052), "#3a2415"), paint(box(0.5, 0.045, 0.025, 0.44, 0, 0.03), "#4b3020"), paint(box(0.11, 0.07, 0.02, 0.73, 0, 0.025), "#3a2415")]), cm);
    this.guitar.castShadow = true; this.guitar.matrixAutoUpdate = false;
    this.group.add(this.screen, this.gear, this.guitar);
    this.screen.visible = this.gear.visible = this.guitar.visible = false;
  }
  private way(e: Event3D, who: number): { path: Pt[]; L: number } {
    const id = e.start * 4 + who; let w = this.paths.get(id);
    if (!w) {
      const P = this.plan!, door = this.pb.entrances[0], f = this.finderAt(e.start), side: Pt = who ? P.stepB : P.stepA;
      const path = f ? f.path(door, side) : [door, side];
      w = { path, L: Math.max(0.1, pathLength(path)) }; this.paths.set(id, w);
    }
    return w;
  }
  /** Adds who is on stage at simulated minute t (or on the way) and lets the audience look at them. Returns what is on. */
  add(t: number, actors: Actor[]): Event3D | null {
    const P = this.plan;
    if (!P) return null;
    let on: Event3D | null = null;
    this.screen.visible = this.gear.visible = false;
    if (this.guitar) this.guitar.visible = false;
    for (const e of this.pb.stage ?? []) {
      const s = (t - e.start) * 60, dur = (e.end - e.start) * 60, music = e.kind === "music", n = music ? 2 : 1;
      if (s < -120 || s > dur + 120) continue;
      if (t >= e.start && t < e.end) on = e;
      const fx = Math.cos(P.front), fy = Math.sin(P.front), rx = -fy, ry = fx;
      for (let who = 0; who < n; who++) {
        const { path, L } = this.way(e, who), way = L / WALK, up = 1.4, ready = -12 - who * 3, leave = dur + STAY_S + who * 2;
        // where they stand: beside the screen, or next to each other to play; a presenter walks a few steps now and then
        const step = Math.floor((s + 40) / 38), f = smooth(((s + 40) / 38 - step) * 6), pos = (k: number) => (music ? 0 : 0.5 + 0.5 * Math.sin(k * 2.4 + e.start));
        const m = pos(step - 1) + (pos(step) - pos(step - 1)) * f, spot: Pt = music ? (who ? P.playB : P.playA) : [P.talkA[0] + (P.talkB[0] - P.talkA[0]) * m, P.talkA[1] + (P.talkB[1] - P.talkA[1]) * m];
        const a: Actor = { key: `stage_${e.start}_${who}`, x: spot[0], y: spot[1], z: this.top, heading: P.front, pose: music ? (who ? "guitar" : "sing") : "present", seat: null, surface: null, shirt: music ? (who ? "#5b3b6b" : "#b23a48") : "#c2622d", k: who, n: 1, gi: 300 + Math.round(e.start / 5) + who, staff: true };
        const from: Pt = path[path.length - 1];
        const walk = (d: number, back: boolean) => {
          const [x, y] = pointAlong(path, d), [x1, y1] = pointAlong(path, Math.max(0, d - 0.15)), [x2, y2] = pointAlong(path, Math.min(L, d + 0.15));
          a.x = x; a.y = y; a.z = 0; a.pose = "walk"; a.speed = WALK; a.moving = true; a.heading = Math.atan2(y2 - y1, x2 - x1) + (back ? Math.PI : 0);
        };
        const climb = (q: number, back: boolean) => {
          a.x = from[0] + (spot[0] - from[0]) * q; a.y = from[1] + (spot[1] - from[1]) * q; a.z = this.top * smooth(q * 1.8); a.pose = "walk"; a.moving = true; a.speed = 0.8;
          a.heading = Math.atan2(spot[1] - from[1], spot[0] - from[0]) + (back ? Math.PI : 0);
        };
        if (s < ready - up - way) continue;
        if (s < ready - up) walk((s - (ready - up - way)) * WALK, false);
        else if (s < ready) climb((s - ready + up) / up, false);
        else if (s < leave) {
          if (!music && f > 0.02 && f < 0.98) { a.moving = true; a.speed = 0.5; a.pose = "stroll"; }
          // looks over the rows, and now and then at the screen
          const sweep = 0.45 * Math.sin(s * 0.31) + 0.15 * Math.sin(s * 0.83), point = !music && Math.sin(s * 0.17 + e.start) > 0.72;
          a.watch = point ? Math.atan2(P.screen[1] - a.y, P.screen[0] - a.x) : P.front + sweep; a.point = point;
          a.heading = P.front + (point ? 0.5 * Math.sign(Math.sin(Math.atan2(P.screen[1] - a.y, P.screen[0] - a.x) - P.front)) : 0.25 * Math.sin(s * 0.31));
          if (s > dur - 2 || s < 0) a.pose = "bow";
        } else if (s < leave + up) climb(1 - (s - leave) / up, true);
        else if (s < leave + up + way) walk(L - (s - leave - up) * WALK, true);
        else continue;
        actors.push(a);
        if (music && who === 1 && this.guitar && a.z > 0.2) {
          const h = a.heading; this.guitar.visible = true;
          this.guitar.matrix.makeRotationFromEuler(new THREE.Euler(0, Math.PI / 2 - h, 0.32, "YXZ")).setPosition(a.x + Math.cos(h) * 0.2, a.z + 1.03, a.y + Math.sin(h) * 0.2);
        }
      }
      if (music) { this.gear.visible = s > -100 && s < dur + 100; this.gear.position.set(P.playA[0] + fx * 0.3, this.top, P.playA[1] + fy * 0.3); this.gear.rotation.y = Math.PI / 2 - P.front; }
      else if (this.cloth) {
        this.screen.visible = true;
        this.cloth.scale.y = Math.max(0.02, smooth((s + 70) / 14) * (1 - smooth((s - dur - 60) / 14)));
        const k = s < 90 || s > dur - 60 ? 0 : 1 + (Math.floor(s / 240) % 2), id = `${e.title}|${k}`; let q = this.slides.get(id);
        if (!q) { q = slide(e.title || "Talk", k); this.slides.set(id, q); }
        const mt = this.cloth.material as THREE.MeshStandardMaterial;
        if (mt.map !== q) { mt.map = mt.emissiveMap = q; mt.needsUpdate = true; }
      }
      const eyes = actors.find((q) => q.key === `stage_${e.start}_0`);
      // questions in the last three minutes of a talk: somebody raises a hand, the presenter looks at them
      const q0 = Math.floor((s - (dur - 180)) / 40), inQ = (s - (dur - 180)) / 40 - q0, rows = actors.filter((q) => q.pose === "listen").sort((p, q) => (p.key < q.key ? -1 : 1));
      if (!music && eyes && rows.length && q0 >= 0 && s < dur - APPLAUSE_S - 6) {
        const asks = rows[(q0 * 7 + e.start) % rows.length]; asks.ask = inQ < 0.45;
        eyes.watch = Math.atan2(asks.y - eyes.y, asks.x - eyes.x); eyes.point = false;
        for (const q of rows) if (q !== asks && inQ < 0.75 && (q.k + q.gi) % 3 === 0) q.watch = Math.atan2(asks.y - q.y, asks.x - q.x);
      }
      for (const q of actors) if (q.pose === "listen") {
        const [tx, ty] = eyes ? [eyes.x, eyes.y] : [this.plan!.stage[0] + rx * 0, this.plan!.stage[1] + ry * 0];
        q.watch ??= Math.atan2(ty - q.y, tx - q.x); q.clap = s > dur - APPLAUSE_S;
      }
    }
    return on;
  }
  dispose() { for (const t of this.slides.values()) t.dispose(); }
}

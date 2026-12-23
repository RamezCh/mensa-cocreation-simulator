import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

/** What a person is doing with their body. */
export type Pose =
  | "walk" | "stand" | "queue" | "use" | "sit" | "eat" | "work" | "team" | "talk" | "call"
  | "carry" | "grab" | "settle" | "tray" | "push" | "tennis" | "soccer" | "cashier"
  | "wave" | "listen" | "present" | "stroll" | "bow" | "sing" | "guitar";

export interface Actor {
  key: string;
  x: number;           // metres on the plan
  y: number;
  z: number;           // height of the feet (stairs)
  heading: number;     // direction on the plan, radians (x to y)
  pose: Pose;
  /** height of the seat, when sitting */
  seat: number | null;
  /** height of the table in front, or null: things are on the lap */
  surface: number | null;
  /** the item whose top that is */
  on?: number;
  /** a coffee or a snack in the hand */
  cup?: boolean;
  /** direction of a friend who is leaving: they wave back */
  bye?: number;
  shirt: string;
  /** index in the group and group size: friends take turns talking */
  k: number;
  n: number;
  gi: number;
  /** whose looks (hair, skin, clothes) they have, when that isn't gi and k: somebody who came on their own and joined friends */
  look?: [number, number];
  /** getting up or sitting down: 1 = still standing, 0 or none = sitting */
  rise?: number;
  /** walking speed (m/s) and how fast it changes (m/s²): the body leans into it */
  speed?: number; accel?: number;
  /** looking around for a free seat */
  search?: boolean;
  /** direction on the plan of what they look at (worked out from who speaks) */
  gaze?: number | null;
  speaks?: boolean;
  /** direction of what they look at: the audience at the stage, the presenter at the rows or the screen */
  watch?: number;
  /** applauding; pointing at the screen */
  clap?: boolean; point?: boolean;
  /** on the way (false: standing still, for example in a queue with a tray) */
  moving?: boolean;
  staff?: boolean;
  bag?: boolean;
  mensa?: boolean;
}

const SKIN = ["#f2cfb3", "#e6b898", "#d29c78", "#b57b55", "#8d5a3b", "#6b432c"];
const HAIR = ["#2a211c", "#3d2b1f", "#5b3d28", "#8a6238", "#b98d55", "#1b1a1d", "#6d3b24", "#a7a29b"];
const TROUSERS = ["#2f3a4d", "#3b3f46", "#4a5a75", "#23262d", "#6a5c4d", "#54614f"];
const SHOES = ["#24262b", "#f1f0ec", "#6b4a33", "#3d4450"];
const BAGS = ["#37474f", "#7a4b3a", "#46605a", "#8c6d2f", "#5a4a72"];

const hash = (a: number, b: number) => {
  let h = (Math.imul(a + 1, 374761393) + Math.imul(b + 1, 668265263)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

/** Paint a geometry one colour, so differently coloured parts can be merged into one mesh. */
export function paint(g: THREE.BufferGeometry, color: string): THREE.BufferGeometry {
  const q = g.index ? g.toNonIndexed() : g;
  const c = new THREE.Color(color), n = q.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
  q.setAttribute("color", new THREE.BufferAttribute(a, 3));
  q.deleteAttribute("uv");
  return q;
}
export const box = (w: number, h: number, d: number, x = 0, y = 0, z = 0) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
export const merge = (gs: THREE.BufferGeometry[]) => mergeGeometries(gs, false)!;

/** how high things on the lap lie above the seat: on the thighs */
const LAP = 0.135;
const UPPER = 0.27, FORE = 0.24, THIGH = 0.42, SHIN = 0.42, STAND_HIP = 0.9;

// set per scene: round shapes with fewer faces in a hall with hundreds of people
let Q = 1;
const seg = (n: number) => Math.max(4, Math.round(n * Q));

function limb(r0: number, r1: number, L: number): THREE.BufferGeometry {
  const g = new THREE.CapsuleGeometry(1, 1, seg(3) > 4 ? 3 : Q < 1 ? 1 : 3, seg(8));
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i), t = Math.max(0, Math.min(1, 0.5 - y)), r = r0 + (r1 - r0) * t;   // t: 0 at the joint, 1 at the end
    const cap = y > 0.5 ? (y - 0.5) * r0 : y < -0.5 ? (y + 0.5) * r1 : 0;
    p.setXYZ(i, p.getX(i) * r, -t * L + cap, p.getZ(i) * r);
  }
  g.computeVertexNormals();
  return g;
}

function headGeo() {
  const skin = new THREE.SphereGeometry(0.115, seg(16), seg(12)).scale(0.92, 1.1, 1);
  const parts = [paint(skin, "#ffffff"), paint(new THREE.SphereGeometry(0.02, 6, 5).translate(0, -0.012, 0.115), "#f2dccf"),
    paint(new THREE.CylinderGeometry(0.045, 0.05, 0.12, 8).translate(0, -0.14, -0.01), "#f0f0f0")];
  for (const s of [-1, 1]) parts.push(paint(new THREE.SphereGeometry(0.0135, 6, 5).translate(0.04 * s, 0.012, 0.107), "#1d1a1a"));
  return merge(parts);
}
function hairShort() {
  const cap = new THREE.SphereGeometry(0.126, seg(14), seg(10), 0, Math.PI * 2, 0, Math.PI * 0.52).scale(0.95, 1.1, 1).rotateX(-0.42).translate(0, 0.012, -0.006);
  return merge([paint(cap, "#ffffff")]);
}
function hairLong() {
  const cap = new THREE.SphereGeometry(0.127, seg(14), seg(10), 0, Math.PI * 2, 0, Math.PI * 0.53).scale(0.97, 1.1, 1.02).rotateX(-0.42).translate(0, 0.012, -0.006);
  const back = new THREE.CapsuleGeometry(0.085, 0.16, Q < 1 ? 1 : 3, seg(10)).scale(1.15, 1, 0.5).translate(0, -0.1, -0.075);
  return merge([paint(cap, "#ffffff"), paint(back, "#f4f4f4")]);
}
function torsoGeo() {
  const g = new THREE.CapsuleGeometry(1, 1, Q < 1 ? 2 : 5, seg(14));
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i), t = Math.max(0, Math.min(1, y + 0.5));          // 0 at the hips, 1 at the shoulders
    const w = 0.135 + 0.045 * t, cap = y > 0.5 ? (y - 0.5) * 0.09 : y < -0.5 ? (y + 0.5) * 0.06 : 0;
    p.setXYZ(i, p.getX(i) * w, 0.02 + 0.45 * t + cap, p.getZ(i) * (0.1 + 0.012 * t));
  }
  g.computeVertexNormals();
  return g;
}
const PROPS = {
  laptop: () => {
    const lid = paint(box(0.32, 0.21, 0.01, 0, 0.105, 0), "#5b626c"), scr = paint(box(0.29, 0.18, 0.004, 0, 0.108, -0.007), "#bfe0f5");
    for (const g of [lid, scr]) g.rotateX(0.3).translate(0, 0.012, 0.11);
    return merge([paint(box(0.32, 0.015, 0.22, 0, 0.008, 0), "#6d747e"), lid, scr]);
  },
  meal: () => merge([paint(box(0.42, 0.015, 0.3, 0, 0.008, 0), "#7a4b35"), paint(new THREE.CylinderGeometry(0.11, 0.08, 0.02, 16).translate(-0.05, 0.026, 0), "#fbfaf6"),
    paint(new THREE.SphereGeometry(0.05, 8, 6).scale(1, 0.5, 1).translate(-0.08, 0.04, 0.01), "#c9713a"), paint(new THREE.SphereGeometry(0.045, 8, 6).scale(1, 0.5, 1).translate(-0.02, 0.038, -0.02), "#6f9a45"),
    paint(new THREE.CylinderGeometry(0.03, 0.026, 0.1, 10).translate(0.14, 0.06, -0.06), "#cfe6ee")]),
  snack: () => merge([paint(new THREE.CylinderGeometry(0.036, 0.028, 0.1, 12).translate(0.07, 0.05, 0), "#f4efe6"), paint(new THREE.CylinderGeometry(0.038, 0.038, 0.012, 12).translate(0.07, 0.105, 0), "#5a3d2b"),
    paint(new THREE.SphereGeometry(0.055, 10, 6).scale(1.3, 0.55, 0.8).translate(-0.08, 0.03, 0.02), "#c98b4a")]),
  phone: () => merge([paint(box(0.07, 0.14, 0.012), "#20242b")]),
  cup: () => merge([paint(new THREE.CylinderGeometry(0.036, 0.028, 0.1, 12), "#f4efe6"), paint(new THREE.CylinderGeometry(0.038, 0.038, 0.012, 12).translate(0, 0.055, 0), "#5a3d2b")]),
  bag: () => merge([paint(new THREE.CapsuleGeometry(0.13, 0.16, 3, 10).scale(1, 1, 0.6), "#ffffff"), paint(box(0.16, 0.12, 0.05, 0, -0.06, -0.08), "#dddddd")]),
  papers: () => merge([paint(box(0.21, 0.004, 0.3, -0.1, 0.004, 0).rotateY(0.15), "#fdfcf7"), paint(box(0.21, 0.004, 0.3, 0.12, 0.007, 0.03).rotateY(-0.2), "#eaf1f7")]),
  paddle: () => merge([paint(new THREE.CylinderGeometry(0.08, 0.08, 0.012, 14).rotateX(Math.PI / 2).translate(0, -0.12, 0), "#c23b32"), paint(box(0.025, 0.1, 0.02), "#b98a55")]),
};
type PropName = keyof typeof PROPS;

/** joints: hip height, lean, head turn, head nod, thigh L/R, knee L/R, shoulder forward L/R, shoulder out L/R, elbow L/R */
const J = 14;
interface Memory { j: Float32Array; phase: number; heading: number; x: number; y: number; seen: number }

/** All people in the scene: one instanced mesh per body part, so 300 people cost about 20 draw calls. */
export class People {
  readonly group = new THREE.Group();
  private parts: Record<string, THREE.InstancedMesh> = {};
  private props = {} as Record<PropName, THREE.InstancedMesh>;
  private mem = new Map<string, Memory>();
  private frame = 0;
  private tgt = new Float32Array(J);
  private root = new THREE.Matrix4(); private hip = new THREE.Matrix4(); private spine = new THREE.Matrix4();
  private head = new THREE.Matrix4(); private a = new THREE.Matrix4(); private b = new THREE.Matrix4(); private t = new THREE.Matrix4();
  private c = new THREE.Color();

  constructor(private cap: number) {
    Q = cap > 180 ? 0.62 : 1;
    const mat = () => new THREE.MeshStandardMaterial({ roughness: 0.82, metalness: 0 });
    const vmat = () => new THREE.MeshStandardMaterial({ roughness: 0.8, metalness: 0, vertexColors: true });
    const add = (name: string, g: THREE.BufferGeometry, n: number, m: THREE.Material) => {
      const im = new THREE.InstancedMesh(g, m, n);
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      im.castShadow = true;
      im.frustumCulled = false;
      im.count = 0;
      im.setColorAt(0, this.c.set("#ffffff"));
      this.group.add(im);
      return im;
    };
    this.parts.torso = add("torso", torsoGeo(), cap, mat());
    this.parts.pelvis = add("pelvis", new THREE.CapsuleGeometry(0.1, 0.09, 3, 10).rotateZ(Math.PI / 2).scale(0.95, 1, 0.95), cap, mat());
    this.parts.thigh = add("thigh", limb(0.082, 0.06, THIGH), cap * 2, mat());
    this.parts.shin = add("shin", limb(0.058, 0.042, SHIN), cap * 2, mat());
    this.parts.shoe = add("shoe", new THREE.CapsuleGeometry(0.044, 0.13, 3, 8).rotateX(Math.PI / 2).scale(1, 0.85, 1).translate(0, -0.012, 0.045), cap * 2, mat());
    this.parts.upper = add("upper", limb(0.055, 0.045, UPPER), cap * 2, mat());
    this.parts.fore = add("fore", limb(0.04, 0.033, FORE), cap * 2, mat());
    this.parts.head = add("head", headGeo(), cap, vmat());
    this.parts.short = add("short", hairShort(), cap, vmat());
    this.parts.long = add("long", hairLong(), cap, vmat());
    for (const k of Object.keys(PROPS) as PropName[]) this.props[k] = add(k, PROPS[k](), cap, vmat());
  }

  /** forget how everyone moved (after a jump in time) */
  reset() { this.mem.clear(); }

  dispose() {
    for (const m of [...Object.values(this.parts), ...Object.values(this.props)]) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); m.dispose(); }
  }

  /** dt: real seconds since the last frame; clock: real seconds, drives gestures */
  update(actors: Actor[], dt: number, clock: number) {
    this.frame++;
    const n = Math.min(actors.length, this.cap);
    const cnt: Record<string, number> = {};
    const put = (im: THREE.InstancedMesh, name: string, m: THREE.Matrix4, col?: string) => {
      const i = cnt[name] ?? 0;
      im.setMatrixAt(i, m);
      im.setColorAt(i, this.c.set(col ?? "#ffffff"));
      cnt[name] = i + 1;
    };
    const { parts, props, t, a, b } = this;
    this.lookAtEachOther(actors, n, clock);
    for (let q = 0; q < n; q++) {
      const p = actors[q];
      const [lg, lk] = p.look ?? [p.gi, p.k], id = p.staff ? 100000 + lg : lg;
      const h1 = hash(id, lk), h2 = hash(id + 17, lk), h3 = hash(id + 91, lk), h4 = hash(id + 233, lk);
      let mm = this.mem.get(p.key);
      const fresh = !mm;
      if (!mm) { mm = { j: new Float32Array(J), phase: h1 * 6.28, heading: p.heading, x: p.x, y: p.y, seen: 0 }; this.mem.set(p.key, mm); }
      mm.seen = this.frame;
      const moved = Math.hypot(p.x - mm.x, p.y - mm.y);
      mm.x = p.x; mm.y = p.y;
      // one stride (two steps) is 1.45 m; when time runs fast the legs don't go faster than a jog
      if (moved < 3 && p.moving !== false) mm.phase += Math.min((moved / 1.45) * 2 * Math.PI, dt * 13);
      let dh = p.heading - mm.heading;
      dh = Math.atan2(Math.sin(dh), Math.cos(dh));
      // nobody spins on the spot: at most about one full turn in 1.4 s
      { const step = dh * (fresh ? 1 : 1 - Math.exp(-dt * 11)), max = fresh ? 9 : Math.max(dt * 4.5, moved * 5); mm.heading += Math.max(-max, Math.min(max, step)); }

      const g = this.tgt;
      const s = 0.93 + 0.13 * h2;
      this.pose(p, mm.phase, clock + h1 * 40, h2, g, s, mm.heading);
      const f = fresh ? 1 : 1 - Math.exp(-dt * (p.pose === "walk" || p.pose === "stroll" || p.pose === "tray" || p.pose === "carry" ? 22 : p.pose === "settle" ? 14 : 8));
      for (let i = 0; i < J; i++) mm.j[i] += (g[i] - mm.j[i]) * f;
      const j = mm.j;

      this.root.makeRotationY(Math.PI / 2 - mm.heading);
      this.root.scale(_v.set(s, s, s));
      this.root.setPosition(p.x, p.z, p.y);
      this.hip.multiplyMatrices(this.root, t.makeTranslation(0, j[0], 0));
      const skin = SKIN[Math.floor(h3 * SKIN.length)], hair = HAIR[Math.floor(h4 * HAIR.length)];
      const pants = p.staff ? "#3a3f47" : TROUSERS[Math.floor(h1 * TROUSERS.length)], shoe = SHOES[Math.floor(h2 * 7.9) % SHOES.length];
      put(parts.pelvis, "pelvis", this.hip, pants);
      this.spine.multiplyMatrices(this.hip, t.makeRotationX(j[1]));
      put(parts.torso, "torso", this.spine, p.shirt);
      this.head.multiplyMatrices(this.spine, t.makeRotationFromEuler(_e.set(j[3], j[2], 0, "YXZ")).setPosition(0, 0.665, 0.01));
      put(parts.head, "head", this.head, skin);
      const long = h1 > 0.52;
      put(long ? parts.long : parts.short, long ? "long" : "short", this.head, hair);
      for (let side = 0; side < 2; side++) {
        const sg = side ? 1 : -1;
        a.multiplyMatrices(this.hip, t.makeRotationX(-j[4 + side]).setPosition(0.085 * sg, -0.01, 0));
        put(parts.thigh, "thigh", a, pants);
        b.multiplyMatrices(a, t.makeRotationX(j[6 + side]).setPosition(0, -THIGH, 0));
        put(parts.shin, "shin", b, pants);
        a.multiplyMatrices(b, t.makeRotationX(j[4 + side] - j[6 + side]).setPosition(0, -SHIN, 0));   // feet stay level
        put(parts.shoe, "shoe", a, shoe);
        a.multiplyMatrices(this.spine, t.makeRotationFromEuler(_e.set(-j[8 + side], 0, sg * j[10 + side], "ZXY")).setPosition(0.185 * sg, 0.46, 0));
        put(parts.upper, "upper", a, p.shirt);
        b.multiplyMatrices(a, t.makeRotationX(-j[12 + side]).setPosition(0, -UPPER, 0));
        put(parts.fore, "fore", b, h3 > 0.35 ? skin : p.shirt);
        if (side && (p.pose === "call" || (p.pose === "queue" && h4 < 0.35))) {
          a.multiplyMatrices(b, t.makeRotationX(p.pose === "call" ? 0.2 : -1.2).setPosition(0, -FORE - 0.03, 0.03));
          put(props.phone, "phone", a);
        }
        if (side && p.cup) { a.multiplyMatrices(b, t.makeRotationX(j[12 + side] + j[8 + side] - j[1]).setPosition(0, -FORE - 0.02, 0.03)); put(props.cup, "cup", a); }
        if (side && p.pose === "tennis") { a.multiplyMatrices(b, t.makeTranslation(0, -FORE - 0.02, 0)); put(props.paddle, "paddle", a); }
      }
      // things on the table, on the lap or in the hands
      const front = (name: PropName, y: number, z: number, x = 0) => {
        a.makeRotationY(Math.PI / 2 - mm!.heading).setPosition(p.x, p.z, p.y);
        a.multiply(t.makeTranslation(x, y, z));
        put(props[name], name, a);
      };
      if (p.pose === "work") front("laptop", p.surface ?? (p.seat ?? 0.42) + LAP, p.surface != null ? 0.45 : 0.3);
      else if (p.pose === "team" && p.surface != null) front(p.k % 2 ? "papers" : "laptop", p.surface, 0.45);
      else if (p.pose === "eat") {
        if (p.surface != null) front(p.mensa ? "meal" : "snack", p.surface, 0.46);
        else front("snack", (p.seat ?? 0.42) + LAP, 0.28);
      } else if (p.pose === "tray") front("meal", 1.02 * s, 0.36);
      if (p.bag && !p.staff) {
        const col = BAGS[Math.floor(h2 * BAGS.length)];
        if (p.seat == null) { a.multiplyMatrices(this.spine, t.makeTranslation(0, 0.29, -0.155)); put(props.bag, "bag", a, col); }
        else if (p.pose !== "tennis" && p.pose !== "soccer") {
          a.makeRotationY(Math.PI / 2 - mm.heading).setPosition(p.x, p.z, p.y);
          a.multiply(t.makeTranslation(0.29, 0.19, 0.12));
          put(props.bag, "bag", a, col);
        }
      }
    }
    for (const [name, im] of [...Object.entries(parts), ...Object.entries(props)]) {
      im.count = cnt[name] ?? 0;
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
    }
    if (this.frame % 120 === 0) for (const [k, v] of this.mem) if (v.seen < this.frame - 60) this.mem.delete(k);
  }

  /** At a table one person speaks at a time; the others look at them, and the speaker looks round the group. */
  private lookAtEachOther(actors: Actor[], n: number, clock: number) {
    const groups = new Map<number, Actor[]>();
    for (let i = 0; i < n; i++) { const q = actors[i]; q.gaze = null; q.speaks = false; if (q.n > 1 && !q.staff && (q.pose === "talk" || q.pose === "team" || q.pose === "eat")) { const l = groups.get(q.gi); if (l) l.push(q); else groups.set(q.gi, [q]); } }
    for (const [gi, l] of groups) {
      if (l.length < 2) continue;
      l.sort((x, y) => x.k - y.k);
      const turn = Math.floor(clock / (3 + 2 * hash(gi, 5)) + gi), who = l[Math.floor(hash(gi, turn) * l.length)];
      for (const q of l) {
        const to = q === who ? l[(l.indexOf(who) + 1 + (Math.floor(clock / 1.7) % (l.length - 1))) % l.length] : who;
        q.speaks = q === who; q.gaze = Math.atan2(to.y - q.y, to.x - q.x);
      }
    }
  }

  private pose(p: Actor, ph: number, c: number, h: number, g: Float32Array, scale: number, heading: number) {
    const S = Math.sin;
    // the head turns up to about 65 degrees towards something, the rest of the way is left
    const toward = (a: number) => { const d = a - heading; return Math.max(-1.1, Math.min(1.1, -Math.atan2(S(d), Math.cos(d)))); };
    g.fill(0);
    g[0] = STAND_HIP;
    g[10] = g[11] = 0.09;
    if (p.seat != null) {
      const up = p.rise ?? 0, sat = (p.seat + 0.075) / scale;
      g[0] = sat + (STAND_HIP - sat) * up;
      g[4] = g[5] = 1.5 * Math.sqrt(1 - up * up * 0.98);
      // the feet stand on the floor (on the foot ring of a high stool): the knees bend as far as that takes
      const foot = p.seat > 0.6 ? 0.36 : 0.06, plant = (th: number, x: number) => th - Math.acos(Math.max(-1, Math.min(1, (g[0] - foot / scale - THIGH * Math.cos(th)) / SHIN))) * x;
      g[6] = plant(g[4], h > 0.5 ? 1 : 0.35); g[7] = plant(g[5], h > 0.25 ? 0.35 : 1);
      if (up > 0) g[6] = g[7] = plant(g[4], -1);
      g[1] = 0.05 + 0.75 * up * (1 - up) * 2;              // leans forward to get up or sit down
      g[8] = g[9] = 0.45; g[12] = g[13] = 0.95;
    }
    switch (p.pose) {
      case "walk": case "tray": case "carry": {
        // longer steps at speed, short ones when creeping
        const A = (p.pose === "carry" ? 0.36 : 0.46) * Math.max(0.35, Math.min(1.25, (p.speed ?? 1.3) / 1.3)), on = p.moving !== false;
        if (!on) ph = 0;
        if (on) {
          g[4] = A * S(ph); g[5] = -A * S(ph);
          const K = 1.6 * A; g[6] = 0.12 + K * Math.max(0, S(ph + 1.9)); g[7] = 0.12 + K * Math.max(0, S(ph + 1.9 + Math.PI));
          g[0] = STAND_HIP - 0.035 + 0.02 * Math.cos(2 * ph);
        }
        g[1] = 0.04 + Math.max(-0.12, Math.min(0.16, 0.09 * (p.accel ?? 0)));
        if (p.search) { g[2] = 0.75 * S(c * 1.1) + 0.2 * S(c * 2.7); g[3] = 0.05; }
        if (p.pose === "walk") { g[8] = on ? -0.9 * A * S(ph) : 0.05; g[9] = on ? 0.9 * A * S(ph) : 0.05; g[12] = g[13] = on ? 0.4 : 0.2; }
        else if (p.pose === "tray") { g[8] = g[9] = 0.3; g[12] = g[13] = 1.25; }
        else { g[8] = g[9] = 0.75; g[12] = g[13] = 0.75; g[1] = -0.06; }
        break;
      }
      case "grab": g[0] = STAND_HIP - 0.2; g[1] = 0.75; g[4] = g[5] = 0.55; g[6] = g[7] = 1.1; g[8] = g[9] = 1.25; g[12] = g[13] = 0.25; g[3] = 0.2; break;
      case "settle": g[8] = g[9] = 0.35; g[12] = g[13] = 0.7; break;
      case "listen":
        g[2] = p.watch != null ? toward(p.watch) : 0; g[3] = -0.04 + 0.07 * Math.max(0, S(c * 0.9)) * (S(c * 0.13) > 0.3 ? 1 : 0); g[1] = h > 0.6 ? -0.08 : 0.06 + 0.05 * S(c * 0.11);
        if (p.clap) { const q = S(c * 15); g[8] = g[9] = 0.95; g[12] = g[13] = 1.35; g[10] = g[11] = -0.16 - 0.14 * q; g[3] = -0.05; }
        else { g[8] = g[9] = 0.42; g[12] = g[13] = 1.0; g[10] = g[11] = 0.0; }
        break;
      case "present": case "stroll": {
        if (p.pose === "stroll") { g[4] = 0.25 * S(ph); g[5] = -0.25 * S(ph); g[6] = 0.1 + 0.4 * Math.max(0, S(ph + 1.9)); g[7] = 0.1 + 0.4 * Math.max(0, S(ph + 1.9 + Math.PI)); g[0] = STAND_HIP - 0.012; }
        g[2] = p.watch != null ? toward(p.watch) : 0; g[3] = 0.12;                // looks down from the stage to the rows
        const talk = 0.5 + 0.5 * S(c * 0.6);
        g[8] = 0.45 + 0.3 * talk * S(c * 1.9); g[12] = 1.15 + 0.35 * S(c * 2.3); g[10] = 0.12 + 0.12 * talk;
        if (p.point) { g[9] = 1.25; g[13] = 0.15; g[11] = 0.55; } else { g[9] = 0.5 + 0.35 * talk * S(c * 1.5 + 1); g[13] = 1.1 + 0.4 * S(c * 2.0 + 2); g[11] = 0.14 + 0.14 * talk; }
        break;
      }
      case "bow": g[1] = 0.12 + 0.3 * Math.max(0, S(c * 0.8)); g[3] = 0.1; g[12] = g[13] = 0.25; break;
      case "sing": g[2] = 0.2 * S(c * 0.5); g[3] = -0.08 + 0.06 * S(c * 2.2); g[1] = 0.04 + 0.03 * S(c * 2.2); g[9] = 0.95; g[13] = 1.45; g[11] = -0.12; g[8] = 0.35 + 0.3 * S(c * 1.1); g[12] = 0.7; g[10] = 0.25; g[4] = 0.05 * S(c * 2.2); g[6] = 0.1 + 0.08 * S(c * 2.2); break;
      case "guitar": g[1] = 0.08; g[3] = 0.25 + 0.05 * S(c * 2.2); g[2] = -0.2; g[8] = 0.3 + 0.1 * S(c * 8.8); g[12] = 1.45; g[10] = 0.22; g[9] = 0.75; g[13] = 1.05; g[11] = 0.5; g[4] = 0.05 * S(c * 2.2); g[6] = 0.1; break;
      case "queue":
        g[2] = 0.35 * S(c * 0.37); g[4] = 0.03; g[5] = -0.02;
        g[9] = 0.15; g[13] = 0.3;
        if (hash(p.gi + 233, p.k) < 0.35) { g[9] = 0.55; g[13] = 1.7; g[3] = 0.38; g[2] = 0; }
        break;
      case "wave": g[8] = 0.05; g[12] = 0.25; g[9] = 2.5; g[11] = 0.35 + 0.28 * S(c * 9); g[13] = 0.45; g[3] = 0.12; break;
      case "use": g[9] = 0.95 + 0.12 * S(c * 2.3); g[13] = 0.65; g[3] = 0.15; g[1] = 0.05; break;
      case "stand": g[2] = (p.search ? 0.95 : 0.6) * S(c * 0.8) + 0.15 * S(c * 2.1); g[4] = 0.05 + 0.04 * S(c * 0.4); g[6] = 0.1 + 0.08 * Math.max(0, S(c * 0.4)); g[8] = 0.05; g[12] = g[13] = 0.2; break;
      case "cashier": g[8] = 0.6 + 0.15 * S(c * 1.7); g[9] = 0.7 + 0.2 * S(c * 2.1); g[12] = g[13] = 1.05; g[3] = 0.2; break;
      case "work": {
        g[8] = 0.62; g[9] = 0.62; g[12] = 1.05 + 0.05 * S(c * 9); g[13] = 1.05 + 0.05 * S(c * 9 + 1.7);
        g[3] = 0.32 + 0.06 * S(c * 0.3); g[1] = 0.1;
        if (S(c * 0.21) > 0.93) { g[2] = 0.7; g[3] = 0; }
        break;
      }
      case "eat": {
        const bite = Math.pow(Math.max(0, S(c * 1.15)), 3);
        g[8] = 0.55; g[12] = 1.0;
        g[9] = 0.55 + 0.45 * bite; g[13] = 1.0 + 1.0 * bite;
        g[3] = 0.3 - 0.2 * bite; g[1] = 0.12; g[2] = 0.06 * S(c * 0.31);
        if (p.gaze != null && S(c * 0.35) > -0.2 && bite < 0.3) { g[2] = 0.85 * toward(p.gaze); g[3] = 0.05; }
        break;
      }
      case "team": case "talk": {
        const speaking = !!p.speaks;
        g[2] = p.gaze != null ? 0.9 * toward(p.gaze) + 0.05 * S(c * 0.7) : 0.3 * S(c * 0.45);
        if (speaking) { g[8] = 0.6 + 0.25 * S(c * 2.6); g[9] = 0.7 + 0.3 * S(c * 3.1); g[12] = 1.25 + 0.3 * S(c * 2.2); g[13] = 1.3 + 0.35 * S(c * 2.9); g[3] = -0.04 + 0.06 * S(c * 3); g[1] = 0.1; }
        else { g[3] = 0.05 + 0.09 * Math.max(0, S(c * 1.6)); }
        if (p.pose === "team") g[1] += 0.12;
        break;
      }
      case "call": g[9] = 0.75; g[11] = 0.35; g[13] = 2.25; g[2] = 0.25 * S(c * 0.6); break;
      case "push": g[8] = g[9] = 1.05; g[12] = g[13] = 0.3; g[1] = 0.28; g[4] = 0.3; g[5] = -0.2; g[6] = 0.35; g[7] = 0.25; g[0] = STAND_HIP - 0.05; break;
      case "tennis": g[1] = 0.22; g[9] = 0.8 + 0.6 * S(c * 3.4); g[11] = 0.3 + 0.25 * S(c * 3.4 + 1); g[13] = 0.9; g[8] = 0.4; g[12] = 0.9; g[4] = 0.35; g[5] = 0.25; g[6] = 0.6; g[7] = 0.55; g[0] = STAND_HIP - 0.08; break;
      case "soccer": g[1] = 0.25; g[8] = 0.75 + 0.12 * S(c * 7); g[9] = 0.75 + 0.12 * S(c * 8 + 2); g[12] = g[13] = 0.75; g[3] = 0.4; break;
    }
    if (p.bye != null) { g[2] = toward(p.bye); g[3] = -0.12; g[9] = 2.3; g[11] = 0.3 + 0.25 * S(c * 8.5 + h * 6); g[13] = 0.5; }
    if (p.cup) { g[9] = 0.35; g[13] = 1.25; g[11] = 0.06; }
  }
}
const _v = new THREE.Vector3();
const _e = new THREE.Euler();

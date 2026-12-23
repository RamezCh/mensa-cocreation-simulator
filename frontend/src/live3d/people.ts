import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

/** What a person is doing with their body. */
export type Pose =
  | "walk" | "stand" | "queue" | "use" | "sit" | "eat" | "work" | "team" | "talk" | "call"
  | "carry" | "grab" | "settle" | "tray" | "push" | "tennis" | "soccer" | "cashier"
  | "wave" | "listen" | "present" | "stroll" | "bow" | "sing" | "guitar";

/** What exactly they do while they work, work together, talk or listen. The simulation only knows the activity and how
 *  loud it is; which of these somebody does is staged here and changes nothing in the results. */
export type Act =
  | "laptop" | "book" | "notes" | "tablet" | "draw"        // alone
  | "poster"                                                  // a team around one big sheet
  | "chat" | "cards" | "board" | "sketch" | "phone" | "show"; // friends: talk, play, draw, look at something on a phone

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
  act?: Act;
  /** the middle of what the group does together, on the plan, and the height it lies at (null: nothing in reach) */
  mid?: [number, number]; top?: number | null;
  /** tipping a modular chair: 0 = it stands, 1 = it lies */
  low?: number;
  /** raises a hand to ask something */
  ask?: boolean;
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
  phone: () => merge([paint(box(0.07, 0.14, 0.012), "#20242b")]),
  cup: () => merge([paint(new THREE.CylinderGeometry(0.036, 0.028, 0.1, 12), "#f4efe6"), paint(new THREE.CylinderGeometry(0.038, 0.038, 0.012, 12).translate(0, 0.055, 0), "#5a3d2b")]),
  bag: () => merge([paint(new THREE.CapsuleGeometry(0.13, 0.16, 3, 10).scale(1, 1, 0.6), "#ffffff"), paint(box(0.16, 0.12, 0.05, 0, -0.06, -0.08), "#dddddd")]),
  book: () => merge([-1, 1].flatMap((q) => [paint(box(0.15, 0.012, 0.21, 0.075 * q, 0, 0).rotateZ(0.16 * q), q < 0 ? "#8d4a3c" : "#8d4a3c"), paint(box(0.138, 0.016, 0.198, 0.072 * q, 0.01, 0).rotateZ(0.16 * q), "#fbf8ef")])),
  pad: () => merge([paint(box(0.2, 0.014, 0.27, 0, 0.007, 0), "#3f5a78"), paint(box(0.188, 0.004, 0.255, 0.003, 0.016, 0), "#fdfcf7"), ...[0, 1, 2, 3, 4, 5].map((k) => paint(box(k % 3 === 2 ? 0.09 : 0.14, 0.001, 0.004, k % 3 === 2 ? 0.025 : 0, 0.0185, 0.1 - k * 0.032), "#6b7f95"))]),
  sketch: () => merge([paint(box(0.3, 0.006, 0.4, 0, 0.003, 0), "#fffdf6"), ...[["#2f6f9f", -0.06, 0.05, 0.12, 0.012], ["#c65a3a", 0.05, -0.02, 0.012, 0.16], ["#5a9a5e", -0.03, -0.1, 0.14, 0.012], ["#2b1d14", -0.09, -0.02, 0.012, 0.14], ["#e2b34a", 0.06, 0.12, 0.06, 0.05]].map(([c, x, z, w, d]) => paint(box(w as number, 0.002, d as number, x as number, 0.007, z as number), c as string))]),
  tablet: () => merge([paint(box(0.19, 0.01, 0.26, 0, 0.005, 0), "#2a2f36"), paint(box(0.17, 0.003, 0.235, 0, 0.011, 0), "#cfe6f5"), paint(box(0.12, 0.002, 0.012, 0, 0.013, -0.08), "#5b8fb0"), paint(box(0.13, 0.002, 0.07, 0, 0.013, 0.0), "#e8f1e4")]),
  pencil: () => merge([paint(new THREE.CylinderGeometry(0.005, 0.005, 0.15, 6).translate(0, 0.05, 0).rotateX(-0.5), "#e2b34a")]),
  // a sandwich
  roll: () => merge([paint(box(0.12, 0.018, 0.075, 0, 0.022, 0), "#c98b4a"), paint(box(0.126, 0.01, 0.08, 0, 0.008, 0), "#7da24e"), paint(box(0.118, 0.01, 0.074, 0, -0.002, 0), "#d9694a"), paint(box(0.12, 0.018, 0.075, 0, -0.016, 0), "#d9a05c")]),
  fork: () => merge([paint(box(0.012, 0.004, 0.17, 0, 0, 0.05), "#c7ccd1"), paint(box(0.024, 0.004, 0.035, 0, 0, 0.145), "#c7ccd1")]),
  // a hand of cards, seen by the person from behind; cards on the table; a board game; a big sheet with notes on it
  fan: () => merge([-2, -1, 0, 1, 2].flatMap((k) => [paint(box(0.055, 0.085, 0.0016, 0, 0.05, 0.001 * k).rotateZ(-0.22 * k), "#fdfcf9"), paint(box(0.047, 0.077, 0.0008, 0, 0.05, 0.001 * k + 0.0011).rotateZ(-0.22 * k), "#b23a48")])),
  deck: () => merge([paint(box(0.06, 0.026, 0.09, -0.11, 0.013, 0), "#b23a48"), ...[0, 1, 2, 3, 4].map((k) => paint(box(0.058, 0.002, 0.088, 0.02 + 0.03 * Math.cos(k * 2.3), 0.002 + 0.002 * k, 0.03 * Math.sin(k * 2.3)).rotateY(k * 0.5 - 1), "#fdfcf9")), paint(box(0.018, 0.002, 0.018, 0.02, 0.012, 0), "#c23b32")]),
  board: () => merge([paint(box(0.44, 0.012, 0.44, 0, 0.006, 0), "#7a4b35"), ...Array.from({ length: 36 }, (_, k) => paint(box(0.066, 0.003, 0.066, -0.165 + (k % 6) * 0.066, 0.0135, -0.165 + Math.floor(k / 6) * 0.066), (k + Math.floor(k / 6)) % 2 ? "#e9d9b8" : "#5f8f7b")),
    ...[[0, 1], [2, 3], [4, 0], [1, 4], [3, 5], [5, 2], [2, 0]].map(([a, b], k) => paint(new THREE.ConeGeometry(0.017, 0.045, 8).translate(-0.165 + a * 0.066, 0.036, -0.165 + b * 0.066), ["#c23b32", "#2f5f9f", "#e2b34a"][k % 3]))]),
  poster: () => merge([paint(box(0.78, 0.004, 0.54, 0, 0.003, 0), "#fffdf8"), ...[["#f6d365", -0.28, -0.15], ["#f6d365", -0.18, -0.13], ["#f2a78e", -0.27, 0.02], ["#a9d6c5", 0.02, -0.16], ["#a9d6c5", 0.13, -0.14], ["#a9d6c5", 0.05, -0.05], ["#a9c6dc", 0.27, 0.12], ["#f2a78e", -0.16, 0.05]].map(([c, x, z]) => paint(box(0.075, 0.003, 0.075, x as number, 0.0075, z as number), c as string)),
    ...[[-0.05, 0.14, 0.3, 0.008], [0.2, 0.02, 0.008, 0.2], [-0.05, 0.19, 0.22, 0.008], [0.28, -0.06, 0.14, 0.008]].map(([x, z, w, d]) => paint(box(w, 0.002, d, x, 0.006, z), "#1b5a8a"))]),
  paddle: () => merge([paint(new THREE.CylinderGeometry(0.08, 0.08, 0.012, 14).rotateX(Math.PI / 2).translate(0, -0.12, 0), "#c23b32"), paint(box(0.025, 0.1, 0.02), "#b98a55")]),
};
type PropName = keyof typeof PROPS;

/** joints: hip height, lean, head turn, head nod, thigh L/R, knee L/R, shoulder forward L/R, shoulder out L/R, elbow L/R */
const J = 14;
interface Memory { j: Float32Array; phase: number; heading: number; x: number; y: number; seen: number; /** what they hold, and how far it is taken out (0 to 1) */ has: string; out: number }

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
    this.together(actors, n, (name, m) => put(props[name], name, m));
    for (let q = 0; q < n; q++) {
      const p = actors[q];
      const [lg, lk] = p.look ?? [p.gi, p.k], id = p.staff ? 100000 + lg : lg;
      const h1 = hash(id, lk), h2 = hash(id + 17, lk), h3 = hash(id + 91, lk), h4 = hash(id + 233, lk);
      let mm = this.mem.get(p.key);
      const fresh = !mm;
      if (!mm) { mm = { j: new Float32Array(J), phase: h1 * 6.28, heading: p.heading, x: p.x, y: p.y, seen: 0, has: "", out: 1 }; this.mem.set(p.key, mm); }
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
      // things are taken out and put away, they don't pop up
      const has = p.seat != null && !(p.rise && p.rise > 0.3 && p.act !== "poster") ? (p.pose === "eat" ? "eat" : p.pose === "work" || p.pose === "team" || p.pose === "talk" ? p.act ?? "" : p.pose === "listen" && p.act === "notes" && !p.clap ? "notes" : "") : "";
      if (fresh) { mm.has = has; mm.out = 1; }
      else if (mm.has !== has) { mm.out = mm.has ? mm.out - dt * 4 : 0; if (mm.out <= 0) { mm.has = has; mm.out = 0; } }
      else mm.out = Math.min(1, mm.out + dt * 3);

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
        const hold = (name: PropName, up = 0.03, tilt = 0) => {      // in the hand, upright whatever the arm does
          a.multiplyMatrices(b, t.makeRotationX(j[12 + side] + j[8 + side] - j[1] + tilt).setPosition(0, -FORE - 0.02, up));
          if (mm!.out < 1) a.multiply(t.makeScale(mm!.out + 1e-3, mm!.out + 1e-3, mm!.out + 1e-3));
          put(props[name], name, a);
        };
        if (mm.has === "eat" && p.pose === "eat") {
          if (side) hold(p.mensa ? "fork" : "roll"); else if (!p.mensa && (p.surface == null || this.sip(clock + h1 * 40) > 0.12)) hold("cup");
        } else if (mm.has === "cards") { if (!side) hold("fan", 0.04, -0.15); }
        else if (side && (mm.has === "notes" || mm.has === "draw" || mm.has === "sketch" || mm.has === "poster")) hold("pencil");
        else if (side && (mm.has === "phone" || (mm.has === "show" && p.k === 0))) hold("phone", 0.05, -0.9);
        if (side && (p.pose === "call" || (p.pose === "queue" && h4 < 0.35))) {
          a.multiplyMatrices(b, t.makeRotationX(p.pose === "call" ? 0.2 : -1.2).setPosition(0, -FORE - 0.03, 0.03));
          put(props.phone, "phone", a);
        }
        if (side && p.cup) { a.multiplyMatrices(b, t.makeRotationX(j[12 + side] + j[8 + side] - j[1]).setPosition(0, -FORE - 0.02, 0.03)); put(props.cup, "cup", a); }
        if (side && p.pose === "tennis") { a.multiplyMatrices(b, t.makeTranslation(0, -FORE - 0.02, 0)); put(props.paddle, "paddle", a); }
      }
      // things on the table, on the lap or in the hands
      const front = (name: PropName, y: number, z: number, x = 0, tilt = 0) => {
        a.makeRotationY(Math.PI / 2 - mm!.heading).setPosition(p.x, p.z, p.y);
        a.multiply(t.makeRotationX(tilt).setPosition(x, y, z));
        if (mm!.out < 1) a.multiply(t.makeScale(mm!.out + 1e-3, mm!.out + 1e-3, mm!.out + 1e-3));
        put(props[name], name, a);
      };
      const lap = (p.seat ?? 0.42) + LAP, desk = p.surface;
      switch (mm.has) {
        case "laptop": front("laptop", desk ?? lap, desk != null ? 0.45 : 0.3); break;
        case "book": if (desk != null) front("book", desk + 0.02, 0.42); else front("book", lap + 0.2, 0.33, 0, -0.75); break;
        case "tablet": front("tablet", (desk ?? lap) + 0.17, desk != null ? 0.38 : 0.33, 0, -0.85); break;
        case "notes": if (desk != null) front("pad", desk, 0.42, -0.02); else front("pad", lap + 0.02, 0.32, -0.02, -0.3); break;
        case "draw": if (desk != null) front("sketch", desk, 0.42); else front("sketch", lap + 0.06, 0.34, 0, -0.45); break;
        case "eat": if (desk != null) { if (p.mensa) front("meal", desk, 0.46); else if (this.sip(clock + h1 * 40) <= 0.12) front("cup", desk + 0.05, 0.4, -0.16); } break;
      }
      if (p.pose === "tray") front("meal", 1.02 * s, 0.36);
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

  /** the cup goes to the mouth now and then (0 = on the table, 1 = drinking) */
  private sip(c: number) { return ramp((Math.sin(c * 0.55) - 0.72) / 0.2); }

  /** What a group has in its middle: cards, a board game, a drawing or a big sheet, once per group, on a table they share. */
  private together(actors: Actor[], n: number, put: (name: PropName, m: THREE.Matrix4) => void) {
    const groups = new Map<number, Actor[]>();
    for (let i = 0; i < n; i++) {
      const q = actors[i]; q.mid = undefined; q.top = null;
      if (q.n > 1 && !q.staff && q.seat != null && (q.pose === "talk" || q.pose === "team") && q.act && q.act !== "chat") { const l = groups.get(q.gi); if (l) l.push(q); else groups.set(q.gi, [q]); }
    }
    for (const l of groups.values()) {
      if (l.length < 2) { if (l[0].act !== "phone" && l[0].act !== "notes") l[0].act = "chat"; continue; }
      l.sort((x, y) => x.k - y.k);
      let x = 0, y = 0, far = 0; for (const q of l) { x += (q.x + Math.cos(q.heading) * 0.5) / l.length; y += (q.y + Math.sin(q.heading) * 0.5) / l.length; }
      for (const q of l) far = Math.max(far, Math.hypot(q.x - x, q.y - y));
      const own = l.find((q) => q.surface != null), same = own && far < 1.5 && l.filter((q) => q.surface != null && Math.abs(q.surface - own.surface!) < 0.06).length * 2 > l.length, act = l[0].act!;
      if (own && far >= 1.5) { const near = l.filter((q) => q.surface != null && Math.hypot(q.x - own.x, q.y - own.y) < 1.6); x = own.x + Math.cos(own.heading) * 0.55; y = own.y + Math.sin(own.heading) * 0.55; if (near.length < 2) { for (const q of l) q.act = q.act === "poster" ? "notes" : q.act === "cards" ? "cards" : "chat"; continue; } }
      // without a table in the middle: cards in the hand, notes on the knee, or just a talk
      if (!same) { for (const q of l) { q.mid = [x, y]; if (q.act === "board" || q.act === "sketch") q.act = "chat"; if (q.act === "poster") q.act = "notes"; } continue; }
      for (const q of l) { q.mid = [x, y]; q.top = own!.surface; }
      const thing: PropName | null = act === "cards" ? "deck" : act === "board" ? "board" : act === "sketch" ? "sketch" : act === "poster" ? "poster" : null;
      if (thing) put(thing, this.a.makeRotationY(Math.PI / 2 - own!.heading).setPosition(x, own!.surface!, y));
    }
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

  /** Somebody who speaks: the hands open, count, point, come together or rest, one after the other. */
  private gesture(c: number, h: number, g: Float32Array, scale: number, hand: (side: number, x: number, y: number, z: number) => void) {
    const S = Math.sin, k = Math.floor(c / 2.4 + h * 11) % 6, b = 0.03 * S(c * 5.2), chest = (g[0] + 0.3) * scale;
    g[3] = -0.02 + 0.05 * S(c * 2.6); g[1] += 0.03 * S(c * 1.3);
    if (k === 0) { hand(0, 0.24, chest - 0.02 + b, 0.36); hand(1, 0.24, chest - 0.02 - b, 0.36); }                      // open hands
    else if (k === 1) { hand(0, 0.12, chest - 0.14, 0.24); hand(1, 0.16 + 2 * b, chest + 0.06 + b, 0.42); }              // one hand explains
    else if (k === 2) { hand(0, 0.02, chest, 0.3); hand(1, 0.03, chest + 0.05 + Math.abs(b) * 1.6, 0.31); }             // counts on the fingers
    else if (k === 3) { hand(0, 0.36, chest + 0.06 + b, 0.3); hand(1, 0.36, chest + 0.06 + b, 0.3); g[3] = -0.08; }       // so big
    else if (k === 4) { hand(0, 0.12, chest - 0.16, 0.22); hand(1, 0.0, chest + 0.02, 0.15); }                            // hand on the chest
    else { hand(0, 0.06, chest - 0.08 + b, 0.28); hand(1, 0.06, chest - 0.08 + b, 0.28); }                                // hands together
  }

  private pose(p: Actor, ph: number, c: number, h: number, g: Float32Array, scale: number, heading: number) {
    const S = Math.sin;
    // the head turns up to about 65 degrees towards something, the rest of the way is left
    const toward = (a: number) => { const d = a - heading; return Math.max(-1.1, Math.min(1.1, -Math.atan2(S(d), Math.cos(d)))); };
    /** puts a hand (0 or 1) at a place: x = outwards from the middle of the body, y = height above the floor, z = ahead */
    const hand = (side: number, x: number, y: number, z: number) => {
      const y0 = y / scale - g[0], z0 = z / scale, cl = Math.cos(g[1]), sl = S(g[1]);
      let hx = x / scale - 0.185, hy = y0 * cl + z0 * sl - 0.46; const hz = z0 * cl - y0 * sl;
      const out = Math.max(-0.75, Math.min(0.9, Math.atan2(hx, Math.max(0.12, Math.abs(hy))) * (hy > 0 ? -1 : 1)));
      hy = Math.min(hy, 0.3); hx = 0; void hx;
      const Y = hy / Math.cos(out), D = Math.max(0.12, Math.min(UPPER + FORE - 0.004, Math.hypot(Y, hz))), e = Math.acos(Math.max(-1, Math.min(1, (D * D - UPPER * UPPER - FORE * FORE) / (2 * UPPER * FORE))));
      g[8 + side] = Math.atan2(hz, -Y) - Math.atan2(FORE * S(e), UPPER + FORE * Math.cos(e)); g[12 + side] = e; g[10 + side] = out;
    };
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
        else if (p.ask) { hand(0, 0.12, (p.seat ?? 0.42) + LAP + 0.05, 0.22); g[9] = 2.75; g[13] = 0.25; g[11] = 0.12 + 0.05 * S(c * 2); g[1] = 0.02; }
        else if (p.act === "notes" && S(c * 0.31) > -0.2) { const lap = (p.seat ?? 0.42) + LAP; g[1] = 0.08; hand(0, 0.12, lap + 0.05, 0.28); hand(1, 0.04 + 0.05 * S(c * 0.9), lap + 0.07, 0.31); if (S(c * 0.31) > 0.25) { g[3] = 0.42; g[2] *= 0.2; } }
        else {
          const lap = (p.seat ?? 0.42) + LAP, how = Math.floor(c / 21 + h * 9) % 4;
          if (how === 0) { hand(0, -0.09, (g[0] + 0.24) * scale, 0.2); hand(1, -0.09, (g[0] + 0.21) * scale, 0.23); }      // arms folded
          else if (how === 1) { g[1] = 0.22; hand(0, 0.02, lap + 0.06, 0.26); hand(1, 0.05, (g[0] + 0.55) * scale, 0.22); }    // chin in the hand
          else { hand(0, 0.06, lap + 0.05, 0.2); hand(1, 0.03, lap + 0.06, 0.22); }
        }
        break;
      case "present": case "stroll": {
        if (p.pose === "stroll") { g[4] = 0.25 * S(ph); g[5] = -0.25 * S(ph); g[6] = 0.1 + 0.4 * Math.max(0, S(ph + 1.9)); g[7] = 0.1 + 0.4 * Math.max(0, S(ph + 1.9 + Math.PI)); g[0] = STAND_HIP - 0.012; }
        g[2] = p.watch != null ? toward(p.watch) : 0; g[3] = 0.12;                // looks down from the stage to the rows
        if (p.point) { const chest = (g[0] + 0.3) * scale; hand(0, 0.12, chest - 0.12, 0.26); g[9] = 1.35 + 0.05 * S(c * 2); g[13] = 0.12; g[11] = 0.75; }
        else this.gesture(c * 0.8, h, g, scale, hand);
        g[2] = p.watch != null ? toward(p.watch) : 0; g[3] = 0.1 + 0.04 * S(c * 2.6);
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
        const lap = (p.seat ?? 0.42) + LAP, desk = p.surface, at = desk ?? lap, z = desk != null ? 0.4 : 0.27;
        g[1] = desk != null ? 0.14 : 0.06; g[3] = 0.34 + 0.05 * S(c * 0.3);
        if (p.act === "book") {
          const page = Math.pow(Math.max(0, S(c * 0.32)), 40);           // turns a page
          if (desk != null) { hand(0, 0.15, desk + 0.05, 0.38); hand(1, 0.15 - 0.22 * page, desk + 0.05 + 0.08 * page, 0.38); g[3] = 0.45; }
          else { g[1] = -0.04; hand(0, 0.14, lap + 0.17, 0.33); hand(1, 0.14 - 0.2 * page, lap + 0.17 + 0.06 * page, 0.33); g[3] = 0.42; }
        } else if (p.act === "tablet") {
          g[1] = desk != null ? 0.06 : -0.03; hand(0, 0.1, at + 0.14, z + 0.03);
          hand(1, 0.03 + 0.03 * S(c * 1.9), at + 0.2 + 0.05 * Math.max(0, S(c * 1.1)), z + 0.02);
        } else if (p.act === "notes" || p.act === "draw") {
          const think = S(c * 0.23) > 0.8, wide = p.act === "draw" ? 0.09 : 0.05;
          hand(0, 0.13, at + 0.04, z);
          if (think) { hand(1, 0.07, (g[0] + 0.56) * scale, 0.17); g[3] = 0.08; g[2] = 0.35 * S(c * 0.4); }
          else { hand(1, 0.05 + wide * S(c * (p.act === "draw" ? 2.1 : 0.9)) + 0.01 * S(c * 11), at + 0.045, z + 0.03 + 0.5 * wide * S(c * 1.3 + 1)); g[3] = 0.44; }
        } else {
          hand(0, 0.08 + 0.025 * S(c * 3.1), at + 0.05 + 0.012 * S(c * 13), z); hand(1, 0.08 + 0.025 * S(c * 2.7 + 2), at + 0.05 + 0.012 * S(c * 12 + 1.7), z);
          const rest = S(c * 0.17 + h * 6);
          if (rest > 0.9) { hand(1, 0.08, (g[0] + 0.55) * scale, 0.18); g[3] = 0.22; }              // chin in the hand, reading
          else if (rest < -0.93) { g[1] = -0.12; hand(0, 0.12, lap + 0.05, 0.22); hand(1, 0.12, lap + 0.05, 0.22); g[3] = -0.05; g[2] = 0.6; }   // leans back and looks up
        }
        break;
      }
      case "eat": {
        const sip = p.mensa ? 0 : this.sip(c), bite = sip > 0 ? 0 : ramp((S(c * 0.95) - 0.45) / 0.4), mouth = (g[0] + 0.6) * scale, lap = (p.seat ?? 0.42) + LAP, at = p.surface ?? lap, z = p.surface != null ? 0.36 : 0.26;
        g[1] = 0.1 + 0.06 * bite;
        const to = (side: number, f: number, x: number, y: number, zz: number) => hand(side, x + (0.03 - x) * f, y + (mouth - y) * f, zz + (0.2 - zz) * f);
        to(1, bite, 0.12, at + (p.mensa ? 0.07 : p.surface != null ? 0.06 : 0.12), z);
        if (p.surface != null) to(0, sip, 0.16, at + 0.06, z + 0.02); else to(0, sip, 0.13, at + 0.1, 0.27);
        g[3] = 0.28 - 0.2 * Math.max(bite, sip) - 0.18 * sip + (bite < 0.1 ? 0.025 * S(c * 7) : 0);           // chews in between
        if (p.gaze != null && bite < 0.1 && sip < 0.1 && S(c * 0.35) > -0.3) { g[2] = 0.85 * toward(p.gaze); g[3] = 0.05 + 0.025 * S(c * 7); }
        break;
      }
      case "team": case "talk": {
        const speaking = !!p.speaks, up = p.rise ?? 0, lap = (p.seat ?? 0.42) + LAP, act = p.act ?? "chat", desk = p.top ?? p.surface, rest = desk ?? lap;
        g[2] = p.gaze != null ? 0.9 * toward(p.gaze) + 0.05 * S(c * 0.7) : 0.3 * S(c * 0.45);
        g[1] += p.pose === "team" ? 0.12 : 0;
        // the middle of the table as this person sees it
        let ahead = 0.42, side = 0;
        if (p.mid) { const dx = p.mid[0] - p.x, dy = p.mid[1] - p.y; ahead = Math.max(0.3, Math.min(0.56, dx * Math.cos(heading) + dy * S(heading))); side = Math.max(-0.22, Math.min(0.22, dx * S(heading) - dy * Math.cos(heading))); }
        const mine = Math.floor(c * 0.23 + h * 5) % 3 === 0;
        if (act === "cards") {
          const play = Math.pow(Math.max(0, S(c * 0.8 + h * 6)), 8);
          hand(0, 0.05, rest + 0.17, 0.3);
          if (desk != null) hand(1, 0.06 + (side - 0.06) * play, rest + 0.15 - 0.09 * play, 0.3 + (ahead - 0.3) * play); else hand(1, 0.02 + 0.04 * play, rest + 0.2, 0.3);
          g[3] = 0.3 - 0.2 * play; g[2] *= play > 0.2 || speaking ? 1 : 0.15; g[1] = 0.1;
        } else if (act === "board") {
          const move = mine ? Math.max(0, S(c * 0.9)) : 0;
          g[1] = 0.2 + 0.08 * move; hand(0, 0.12, rest + 0.04, 0.3);
          if (mine) hand(1, 0.1 + (side - 0.1) * move + 0.04 * S(c * 0.5), rest + 0.09 + 0.04 * (1 - move), 0.3 + (ahead - 0.3) * move); else hand(1, 0.07, (g[0] + 0.55) * scale, 0.18);
          g[3] = 0.36; g[2] *= speaking ? 0.8 : 0.2;
        } else if (act === "sketch" || act === "poster") {
          // one writes, one points, the others lean in; now and then one of a team stands up for it
          g[1] = 0.22 + 0.3 * up; const role = (p.k + Math.floor(c / 9)) % 3, w = 0.07 * S(c * 1.7) + 0.012 * S(c * 9);
          hand(0, 0.17, rest + 0.04, 0.3 + 0.08 * up);
          if (role === 0) { hand(1, Math.max(-0.1, side * 0.6 + w), rest + 0.05, ahead + 0.02 + 0.4 * w); g[3] = 0.42; g[2] *= 0.15; }
          else if (role === 1) { hand(1, side * 0.7 + 0.03 * S(c * 2.3), rest + 0.1 + 0.03 * Math.abs(S(c * 2.6)), ahead); g[3] = 0.25; g[2] *= 0.6; }
          else { hand(1, 0.15, rest + 0.05, 0.32 + 0.08 * up); g[3] = 0.3; g[2] *= speaking ? 1 : 0.3; }
        } else if (act === "phone" || act === "show") {
          const has = act === "phone" || p.k === 0;
          g[1] = 0.08; hand(0, 0.12, lap + 0.05, 0.24);
          if (has) { hand(1, 0.04, lap + 0.24, 0.3); g[3] = 0.42; g[2] *= speaking ? 0.5 : 0.1; } else { hand(1, 0.12, lap + 0.06, 0.24); g[3] = 0.22; g[1] = 0.16; }
        } else if (act === "notes" || act === "laptop") {
          if (act === "laptop" && !speaking) { hand(0, 0.08, rest + 0.05 + 0.012 * S(c * 13), desk != null ? 0.4 : 0.27); hand(1, 0.08, rest + 0.05 + 0.012 * S(c * 12), desk != null ? 0.4 : 0.27); g[3] = 0.3; g[2] *= 0.4; }
          else if (!speaking) { hand(0, 0.13, rest + 0.04, 0.36); hand(1, 0.05 + 0.04 * S(c * 0.9), rest + 0.045, 0.4); g[3] = S(c * 0.5) > 0 ? 0.42 : 0.05; if (S(c * 0.5) > 0) g[2] *= 0.15; }
          else this.gesture(c, h, g, scale, hand);
        } else if (speaking) this.gesture(c, h, g, scale, hand);
        else {
          // listens: hands on the lap or the table, arms folded, chin in the hand; nods, and laughs now and then
          const how = Math.floor(c / 13 + h * 7) % 4, laugh = Math.pow(Math.max(0, S(c * 0.21 + h * 9)), 24);
          if (how === 0) { hand(0, 0.1, rest + 0.05, desk != null ? 0.34 : 0.22); hand(1, 0.06, rest + 0.05, desk != null ? 0.36 : 0.23); }
          else if (how === 1) { g[1] = -0.1; hand(0, -0.09, (g[0] + 0.24) * scale, 0.2); hand(1, -0.09, (g[0] + 0.21) * scale, 0.23); }
          else if (how === 2 && desk != null) { g[1] = 0.2; hand(0, 0.12, rest + 0.05, 0.3); hand(1, 0.06, (g[0] + 0.55) * scale, 0.2); }
          else { g[1] = -0.05; hand(0, 0.14, lap + 0.04, 0.2); hand(1, 0.14, lap + 0.04, 0.24); }
          g[3] = 0.03 + 0.1 * Math.max(0, S(c * 1.6)) * (S(c * 0.4) > 0 ? 1 : 0.2);
          if (laugh > 0.05) { g[1] += -0.1 * laugh + 0.035 * laugh * S(c * 17); g[3] = -0.22 * laugh; }
        }
        break;
      }
      case "call": g[9] = 0.75; g[11] = 0.35; g[13] = 2.25; g[2] = 0.25 * S(c * 0.6); break;
      case "push": {
        // both hands on the piece all the way down: they bend their knees and back as it gets lower
        const low = p.low ?? 0; g[1] = 0.16 + 0.5 * low; g[4] = 0.3 + 0.45 * low; g[5] = -0.15 + 0.6 * low; g[6] = 0.4 + 0.75 * low; g[7] = 0.3 + 0.85 * low; g[0] = STAND_HIP - 0.05 - 0.13 * low; { const w = 0.28 * (1 - low) * S(ph); g[4] += w; g[5] -= w; }
        hand(0, 0.2, 1.15 - 0.52 * low, 0.46); hand(1, 0.2, 1.15 - 0.52 * low, 0.46); g[3] = 0.25; break;
      }
      case "tennis": g[1] = 0.22; g[9] = 0.8 + 0.6 * S(c * 3.4); g[11] = 0.3 + 0.25 * S(c * 3.4 + 1); g[13] = 0.9; g[8] = 0.4; g[12] = 0.9; g[4] = 0.35; g[5] = 0.25; g[6] = 0.6; g[7] = 0.55; g[0] = STAND_HIP - 0.08; break;
      case "soccer": g[1] = 0.25; g[8] = 0.75 + 0.12 * S(c * 7); g[9] = 0.75 + 0.12 * S(c * 8 + 2); g[12] = g[13] = 0.75; g[3] = 0.4; break;
    }
    if (p.bye != null) { g[2] = toward(p.bye); g[3] = -0.12; g[9] = 2.3; g[11] = 0.3 + 0.25 * S(c * 8.5 + h * 6); g[13] = 0.5; }
    if (p.cup) { g[9] = 0.35; g[13] = 1.25; g[11] = 0.06; }
  }
}
const ramp = (f: number) => { const q = Math.max(0, Math.min(1, f)); return q * q * (3 - 2 * q); };
const _v = new THREE.Vector3();
const _e = new THREE.Euler();

import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { HeatLayer, Item, Layout, Playback } from "../types";
import { noiseCss } from "../util";
import { heatCanvas } from "./heat";
import { buildPiece, chairFacing, chairGeometry, isSingleChair, itemMatrix, stoolGeometry, tableChairs, type ChairSpot, type Piece } from "./furniture";
import { Minute, Staff, stackOffsets, trayTimes, type Frame, type MinuteInput } from "./director";
import { People, type Actor } from "./people";
import { buildRoom, type Room3D, makeLabel } from "./room";
import { Stage3D } from "./stage";
import type { PathFinder } from "../movement";

export type CameraView = "overview" | "top" | "inside";
export interface SceneOptions { cutaway: boolean; labels: boolean }

/** The 3D live view: owns the canvas, the camera and everything in the room. LiveView feeds it one minute at a time. */
export class Scene3D {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private cam = new THREE.PerspectiveCamera(38, 1, 0.1, 400);
  private ctl: OrbitControls;
  private sun = new THREE.DirectionalLight("#fff1dc", 2.6);
  private sky = new THREE.HemisphereLight("#ffffff", "#c9b9a4", 1.35);
  private room: Room3D;
  private people: People;
  private pieces: (Piece | null)[] = [];
  private single: THREE.InstancedMesh; private singleIdx: number[] = [];
  private chairs: THREE.InstancedMesh; private stools: THREE.InstancedMesh; private hands: THREE.InstancedMesh;
  private marker = new THREE.Group();
  private heat: { key: unknown; mesh: THREE.Mesh }[] = [];
  private minute: Minute | null = null; private input: MinuteInput | null = null;
  private staff: Staff | null = null; private trays: Map<number, [number, number]>;
  private items: Item[] = []; private chairKey = ""; private itemsKey: Item[] | null = null;
  private raf = 0; private last = performance.now(); private clock = 0; private dirty = 3; private lastT = -1;
  private center = new THREE.Vector3(); private radius = 10; private fly: { p: THREE.Vector3; t: THREE.Vector3; f: number } | null = null;
  private ro: ResizeObserver; private bounds: number[] = [0, 0, 1, 1];
  private actors: Actor[] = [];
  private sel: string | null = null; private follow = new THREE.Vector3(); private following = false;
  opts: SceneOptions = { cutaway: true, labels: true };
  /** simulated time now (minutes) and whether the day is playing */
  time: () => { t: number; playing: boolean } = () => ({ t: 0, playing: false });
  onSelect: (key: string | null) => void = () => {};
  onGone: () => void = () => {};

  constructor(private el: HTMLElement, private layout: Layout, private pb: Playback) {
    const r = (this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" }));
    r.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.toneMapping = THREE.NeutralToneMapping; r.toneMappingExposure = 0.92;   // keeps the legend's colours
    el.appendChild(r.domElement);
    r.domElement.style.display = "block"; r.domElement.style.touchAction = "none";
    const poly = layout.room.vertices_m;
    // frame the room itself, without terraces and stairs outside its walls
    const outside = layout.room.features.filter((f) => f.type === "zone" && !f.zone_kind && /outside/i.test(f.label ?? ""));
    const pts = poly.filter(([x, y]) => !outside.some((f) => Math.abs(x - f.x!) <= (f.width_m ?? 0) / 2 + 0.05 && Math.abs(y - f.y!) <= (f.depth_m ?? 0) / 2 + 0.05));
    const xs = (pts.length > 2 ? pts : poly).map((v) => v[0]), ys = (pts.length > 2 ? pts : poly).map((v) => v[1]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    this.bounds = [x0, y0, x1, y1]; this.center.set((x0 + x1) / 2, 0, (y0 + y1) / 2); this.radius = Math.hypot(x1 - x0, y1 - y0) / 2;
    this.room = buildRoom(layout, pb); this.scene.add(this.room.group, this.sky, this.sun, this.sun.target, this.marker);
    this.sun.castShadow = true; this.sun.shadow.mapSize.set(2048, 2048); this.sun.shadow.bias = -0.0004; this.sun.shadow.normalBias = 0.02;
    const sc = this.sun.shadow.camera, e = this.radius * 1.15; sc.left = -e; sc.right = e; sc.top = e; sc.bottom = -e; sc.near = 1; sc.far = this.radius * 8 + 20; sc.updateProjectionMatrix();

    /* furniture: one model per piece; plain chairs share instanced meshes */
    const cm = () => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75 });
    const inst = (g: THREE.BufferGeometry, n: number) => { const m = new THREE.InstancedMesh(g, cm(), Math.max(1, n)); m.castShadow = m.receiveShadow = true; m.frustumCulled = false; m.count = 0; m.setColorAt(0, new THREE.Color("#fff")); this.scene.add(m); return m; };
    layout.items.forEach((it, i) => {
      if (isSingleChair(it)) { this.singleIdx.push(i); this.pieces.push(null); return; }
      const p = buildPiece(it, layout.items, layout.room); p.object.matrixAutoUpdate = false; this.scene.add(p.object); this.pieces.push(p);
    });
    const seats = layout.items.reduce((s, it) => s + Math.max(0, ...it.modes.map((m) => m.seat_capacity)), 0);
    this.single = inst(chairGeometry(), this.singleIdx.length); this.chairs = inst(chairGeometry(), seats + 160); this.stools = inst(stoolGeometry(), 80); this.hands = inst(chairGeometry(), 60);
    let max = 0; for (const fr of pb.frames) { let n = 0; for (let i = 0; i < fr.length; i += 6) n += pb.groups[fr[i]]?.[1] ?? 1; if (n > max) max = n; }
    this.people = new People(Math.ceil(max * 1.35) + 40); this.scene.add(this.people.group);
    this.trays = trayTimes(pb);

    const ring = new THREE.Mesh(new THREE.RingGeometry(0.34, 0.43, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: "#e8843c", depthTest: false, transparent: true })); ring.position.y = 0.02; ring.renderOrder = 10;
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.22, 4).rotateX(Math.PI), new THREE.MeshBasicMaterial({ color: "#e8843c" })); tip.position.y = 2.15;
    this.marker.add(ring, tip); this.marker.visible = false;

    this.ctl = new OrbitControls(this.cam, r.domElement);
    this.ctl.enableDamping = true; this.ctl.dampingFactor = 0.09; this.ctl.maxPolarAngle = Math.PI * 0.485; this.ctl.minDistance = 1.2; this.ctl.maxDistance = this.radius * 6;
    this.ctl.addEventListener("change", () => { this.dirty = Math.max(this.dirty, 2); });
    this.ctl.addEventListener("start", () => { this.fly = null; });
    let down: [number, number] | null = null;
    r.domElement.addEventListener("pointerdown", (ev) => { down = [ev.clientX, ev.clientY]; });
    r.domElement.addEventListener("pointerup", (ev) => { if (down && Math.hypot(ev.clientX - down[0], ev.clientY - down[1]) < 5) this.pick(ev.clientX, ev.clientY); down = null; });
    this.ro = new ResizeObserver(() => this.resize()); this.ro.observe(el); this.resize();
    this.view("overview", true);
    this.raf = requestAnimationFrame(this.tick);
  }

  dispose() {
    this.show?.dispose();
    cancelAnimationFrame(this.raf); this.ro.disconnect(); this.ctl.dispose(); this.people.dispose();
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh; m.geometry?.dispose?.();
      for (const q of Array.isArray(m.material) ? m.material : m.material ? [m.material] : []) { (q as THREE.MeshStandardMaterial).map?.dispose(); q.dispose(); }
    });
    this.renderer.dispose(); this.renderer.forceContextLoss(); this.renderer.domElement.remove();
  }

  private resize() {
    const w = Math.max(50, this.el.clientWidth), h = Math.max(50, this.el.clientHeight);
    this.renderer.setSize(w, h); this.cam.aspect = w / h; this.cam.updateProjectionMatrix(); this.dirty = 3;
  }

  view(v: CameraView, now = false) {
    const c = this.center;
    const t = c.clone(), p = new THREE.Vector3();
    if (v === "top") this.frame(p, t, new THREE.Vector3(0, 1, 0.0015));
    else if (v === "inside") {
      const [a, d] = this.eyeSpot();
      p.set(a[0], 1.72, a[1]); t.set(a[0] + d[0] * 3.5, 1.2, a[1] + d[1] * 3.5);
    } else this.frame(p, t, new THREE.Vector3(0.36, 0.68, 0.66));
    this.select(null);
    if (now) { this.cam.position.copy(p); this.ctl.target.copy(t); this.ctl.update(); } else this.fly = { p, t, f: 0 };
    this.dirty = 3;
  }

  /** Camera place in direction `dir` from which the whole room just fits, and the point it looks at. */
  private frame(p: THREE.Vector3, t: THREE.Vector3, dir: THREE.Vector3) {
    dir.normalize();
    const cam = this.cam.clone(), v = new THREE.Vector3(), [x0, y0, x1, y1] = this.bounds;
    let d = this.radius * 2;
    for (let i = 0; i < 24; i++) {
      cam.position.copy(t).addScaledVector(dir, d); cam.lookAt(t); cam.updateMatrixWorld();
      let l = 9, r = -9, b = 9, o = -9;
      for (const x of [x0, x1]) for (const z of [y0, y1]) for (const h of [0, 2.4]) { v.set(x, h, z).project(cam); l = Math.min(l, v.x); r = Math.max(r, v.x); b = Math.min(b, v.y); o = Math.max(o, v.y); }
      // slide the view so the room sits in the middle, a little lower because of the buttons on top
      const side = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0), up = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 1); up.y = 0;
      if (up.lengthSq() < 1e-6) up.set(0, 0, -1);
      const k = d * Math.tan((cam.fov * Math.PI) / 360);
      t.addScaledVector(side, ((l + r) / 2) * k * cam.aspect).addScaledVector(up.normalize(), ((b + o) / 2 + 0.05) * k);
      d *= Math.max((r - l) / 1.86, (o - b) / 1.74);
    }
    p.copy(t).addScaledVector(dir, d);
  }

  /** Labels that would cover each other: the bigger and nearer one stays. */
  private sortLabels() {
    const v = new THREE.Vector3(), k = 1 / Math.tan((this.cam.fov * Math.PI) / 360), kept: number[][] = [];
    const ls = (this.room.labels.children as THREE.Sprite[]).map((s) => ({ s, d: s.position.distanceTo(this.cam.position) - (s.userData.big ? 1000 : 0) })).sort((a, b) => a.d - b.d);
    for (const { s, d } of ls) {
      v.copy(s.position).project(this.cam);
      const w = (s.userData.w * k) / this.cam.aspect / 2, h = (s.userData.h * k) / 2;
      const hit = s.userData.off || v.z > 1 || (d > 0 && d > 45) || kept.some((q) => Math.abs(q[0] - v.x) < q[2] + w && Math.abs(q[1] - v.y) < (q[3] + h) * 1.05);
      s.visible = !hit;
      if (!hit) kept.push([v.x, v.y, w, h]);
    }
  }

  /** A place to stand with a wide view of the room: the free floor cell that sees farthest over a 90 degree fan. */
  private eyeSpot(): [[number, number], [number, number]] {
    const g = this.pb.nav, c = this.center;
    let best: [[number, number], [number, number]] = [[c.x, c.z], [1, 0]], bs = -1;
    if (!g) return best;
    const seats = this.layout.items.filter((it) => it.modes.some((m) => m.seat_capacity > 0)), step = Math.max(2, Math.round(this.radius / 8 / g.cell));
    const free = (x: number, y: number) => { const i = Math.floor((x - g.x0) / g.cell), j = Math.floor((y - g.y0) / g.cell); return i >= 0 && j >= 0 && i < g.nx && j < g.ny && g.walk[j][i] !== "0"; };
    const low = (x: number, y: number) => this.layout.items.some((it) => it.dimensions_m.height < 1.3 && Math.hypot(it.x_m - x, it.y_m - y) < Math.max(it.dimensions_m.width, it.dimensions_m.depth) / 2 + 0.4);
    for (let j = 0; j < g.ny; j += step) for (let i = 0; i < g.nx; i += step) {
      if (g.walk[j][i] !== "1") continue;
      const x = g.x0 + (i + 0.5) * g.cell, y = g.y0 + (j + 0.5) * g.cell;
      if (Math.abs(x - c.x) > this.radius || Math.abs(y - c.z) > this.radius) continue;
      for (let k = 0; k < 8; k++) {
        const a = (k * Math.PI) / 4; let s = 0;
        // seats in view count, as long as no wall stands in between
        for (const it of seats) {
          const dx = it.x_m - x, dy = it.y_m - y, L = Math.hypot(dx, dy);
          if (L < 1.6 || L > 14 || (dx * Math.cos(a) + dy * Math.sin(a)) / L < 0.76) continue;
          let ok = true; for (let q = 0.4; q < L - 0.4 && ok; q += 0.3) { const px = x + (dx / L) * q, py = y + (dy / L) * q; ok = free(px, py) || low(px, py); }
          if (ok) s += 1 + 1 / L;
        }
        if (s > bs) { bs = s; best = [[x, y], [Math.cos(a), Math.sin(a)]]; }
      }
    }
    return best;
  }

  setOptions(o: SceneOptions) { this.opts = o; this.dirty = 3; }
  select(key: string | null) { if (key === this.sel) return; this.sel = key; this.following = false; this.dirty = 3; this.onSelect(key); }

  setStaff(slots: { start: number; items: Item[] }[], itemsAt: (m: number) => Item[], finderAt: (m: number) => PathFinder | null) {
    this.staff = slots.length > 1 ? new Staff(this.pb, slots, itemsAt, finderAt, this.layout) : null;
  }
  /** who presents or plays on the stage */
  private show: Stage3D | null = null;
  private showLabels: { s: THREE.Sprite; e: number | null }[] = [];
  setStage(finderAt: (m: number) => PathFinder | null) {
    if (!this.layout.items.some((it) => it.decor === "stage")) return;
    this.show = new Stage3D(this.pb, this.layout, finderAt); this.scene.add(this.show.group);
    const st = this.layout.items.find((it) => it.decor === "stage")!;
    const add = (text: string, e: number | null) => { const s = makeLabel(text, true); s.position.set(st.x_m, st.dimensions_m.height + (e == null ? 0.55 : 2.35), st.y_m); s.userData = { big: true, w: s.scale.x, h: s.scale.y, off: false }; this.room.labels.add(s); this.showLabels.push({ s, e }); };
    add("Stage", null); for (const e of this.pb.stage ?? []) add(e.title || (e.kind === "music" ? "Music" : "Talk"), e.start);
  }
  setMinute(inp: MinuteInput) {
    if (this.input && Math.abs(inp.m0 - this.input.m0) > 1) this.people.reset();     // jumped in time
    this.input = inp; this.minute = new Minute(inp, this.room.portals, this.trays); this.chairKey = ""; this.dirty = 3;
  }
  /** furniture as it stands now, and how loud it is there (null: natural colours) */
  setItems(items: Item[], db: number[] | null) {
    this.items = items; this.itemsKey = null; this.dirty = 3;
    const c = new THREE.Color();
    items.forEach((it, i) => {
      const lv = db?.[i], seat = it.modes.some((m) => m.seat_capacity > 0), p = this.pieces[i];
      if (p?.tint) p.tint.color.set(db && seat && lv != null ? noiseCss(lv) : p.base);
      const k = this.singleIdx.indexOf(i);
      if (k >= 0) this.single.setColorAt(k, c.set(db && seat && lv != null ? noiseCss(lv) : "#f4f2ee"));
    });
    if (this.single.instanceColor) this.single.instanceColor.needsUpdate = true;
  }
  setHeat(layers: HeatLayer[]) {
    if (layers.length === this.heat.length && layers.every((l, i) => l === this.heat[i].key)) return;
    for (const h of this.heat) { this.scene.remove(h.mesh); const m = h.mesh.material as THREE.MeshBasicMaterial; m.map?.dispose(); m.dispose(); h.mesh.geometry.dispose(); }
    this.heat = [];
    layers.forEach((l, i) => {
      const cv = heatCanvas(l); if (!cv) return;
      const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.flipY = false; t.minFilter = THREE.LinearFilter; t.generateMipmaps = false;
      const g = this.room.floorGeo.clone(), p = g.attributes.position, uv = g.attributes.uv;
      for (let k = 0; k < p.count; k++) uv.setXY(k, (p.getX(k) - l.x0) / (l.nx * l.cell), (p.getZ(k) - l.y0) / (l.ny * l.cell));
      const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false, toneMapped: false })); mesh.position.y = 0.011 + 0.003 * i; mesh.renderOrder = 2 + i;
      this.scene.add(mesh); this.heat.push({ key: l, mesh });
    });
    this.dirty = 3;
  }

  private pick(cx: number, cy: number) {
    const b = this.renderer.domElement.getBoundingClientRect(), v = new THREE.Vector3();
    let best: string | null = null, bd = 34;
    for (const a of this.actors) {
      if (a.staff) continue;
      for (const h of a.seat != null ? [0.7, 1.1] : [0.6, 1.1, 1.5]) {
        v.set(a.x, a.z + h, a.y).project(this.cam); if (v.z > 1) continue;
        const d = Math.hypot(b.left + ((v.x + 1) / 2) * b.width - cx, b.top + ((1 - v.y) / 2) * b.height - cy);
        if (d < bd) { bd = d; best = a.key; }
      }
    }
    this.select(best);
  }

  private light(t: number) {
    const h = 8 + t / 60, day = Math.max(0, Math.min(1, (h - 7.4) / 1.6)) * Math.max(0, Math.min(1, (17.2 - h) / 1.8)), a = ((h - 12.5) / 5) * 1.15;
    const c = this.center, R = this.radius * 3 + 6;
    // after dark the light comes from lamps above, so everything stays readable
    this.sun.position.set(c.x - Math.sin(a) * R * 0.55 * day - R * 0.12, R * (0.72 + 0.22 * (1 - day)), c.z + R * 0.42 * day - R * 0.1); this.sun.target.position.copy(c);
    this.sun.color.set("#ffe9cf").lerp(new THREE.Color("#fff8ee"), day); this.sun.intensity = 1.9 + 0.9 * day;
    this.sky.color.set("#fff4e6").lerp(new THREE.Color("#ffffff"), day); this.sky.intensity = 1.1 + 0.35 * day;
    this.scene.background = new THREE.Color("#5b6478").lerp(new THREE.Color("#e9eff2"), day);
  }

  private placeItems(fr: Frame) {
    const st = stackOffsets(this.items);
    for (let i = 0; i < this.items.length; i++) {
      const p = this.pieces[i]; if (!p) continue;
      p.object.matrix.copy(fr.poses.get(i) ?? itemMatrix(this.items[i], st[i])); p.object.matrixWorldNeedsUpdate = true;
    }
    this.singleIdx.forEach((i, k) => {
      const it = this.items[i]; if (!it) return;
      this.single.setMatrixAt(k, fr.poses.get(i) ?? new THREE.Matrix4().makeRotationY(Math.PI / 2 - chairFacing(this.items, it, this.layout.room)).setPosition(it.x_m, st[i], it.y_m));
    });
    this.single.count = this.singleIdx.length; this.single.instanceMatrix.needsUpdate = true;
  }

  /** Chairs that someone is pulling out or pushing in at the moment. */
  private spots = new Map<string, { i: number; s: ChairSpot }>();
  private out = new Set<string>();
  private slideChairs(fr: Frame) {
    if (!fr.pulled.size && !this.out.size) return;
    const m = new THREE.Matrix4();
    for (const k of new Set([...this.out, ...fr.pulled.keys()])) {
      const q = this.spots.get(k), d = fr.pulled.get(k) ?? 0;
      if (q && q.i < this.chairs.instanceMatrix.count) this.chairs.setMatrixAt(q.i, m.makeRotationY(Math.PI / 2 - q.s.face).setPosition(q.s.x - Math.cos(q.s.face) * d, 0, q.s.y - Math.sin(q.s.face) * d));
      if (d) this.out.add(k); else this.out.delete(k);
    }
    this.chairs.instanceMatrix.needsUpdate = true;
  }
  private placeChairs(fr: Frame) {
    const m = new THREE.Matrix4(), c = new THREE.Color(); let a = 0, b = 0;
    this.spots.clear(); this.out.clear();
    for (const s of tableChairs(this.layout, this.items, fr.extra, this.minute!.occA, this.minute!.occB)) {
      const im = s.stool ? this.stools : this.chairs, i = s.stool ? b++ : a++;
      if (i >= im.instanceMatrix.count) continue;
      if (!s.stool) this.spots.set(s.key, { i, s });
      im.setMatrixAt(i, m.makeRotationY(Math.PI / 2 - s.face).setPosition(s.x, s.stool ? s.h - 0.76 : 0, s.y)); im.setColorAt(i, c.set(s.stool ? "#f4f2ee" : s.color));
    }
    this.chairs.count = Math.min(a, this.chairs.instanceMatrix.count); this.stools.count = Math.min(b, this.stools.instanceMatrix.count);
    for (const im of [this.chairs, this.stools]) { im.instanceMatrix.needsUpdate = true; if (im.instanceColor) im.instanceColor.needsUpdate = true; }
  }

  private wasPoses = false;
  private tick = (now: number) => {
    this.raf = requestAnimationFrame(this.tick);
    const dt = Math.min(0.1, (now - this.last) / 1000); this.last = now;
    if (!this.minute || !this.items.length && this.layout.items.length) return;
    const { t: raw, playing } = this.time();
    const m0 = this.minute.m0, t = Math.max(m0, Math.min(m0 + 0.9999, raw));
    if (this.fly) {
      this.fly.f = Math.min(1, this.fly.f + dt * 1.6); const k = 1 - Math.exp(-dt * 7);
      this.cam.position.lerp(this.fly.p, k); this.ctl.target.lerp(this.fly.t, k); this.dirty = 3;
      if (this.fly.f >= 1 && this.cam.position.distanceTo(this.fly.p) < 0.05) { this.cam.position.copy(this.fly.p); this.ctl.target.copy(this.fly.t); this.fly = null; }
    }
    this.ctl.update();
    if (!playing && this.dirty <= 0 && t === this.lastT) return;
    if (playing) this.clock += dt;
    this.dirty--;
    const fr = this.minute.at((t - m0) * 60);
    const staff = this.staff?.add(t, fr, this.items) ?? false;
    for (const c of this.room.cashiers) if (this.pb.staff?.[c.fid]) fr.actors.push({ key: `till_${c.fid}`, x: c.x, y: c.y, z: 0, heading: c.face, pose: "cashier", seat: null, surface: null, shirt: "#8c2f39", k: 0, n: 1, gi: 50 + c.fid.charCodeAt(c.fid.length - 1), staff: true });
    const on = this.show?.add(t, fr.actors) ?? null;
    for (const l of this.showLabels) l.s.userData.off = (on?.start ?? null) !== l.e;
    if (staff || fr.poses.size || this.wasPoses || this.itemsKey !== this.items) { this.placeItems(fr); this.itemsKey = this.items; }
    this.wasPoses = staff || fr.poses.size > 0;
    const ck = `${m0}|${fr.chairStep}`;
    if (ck !== this.chairKey) { this.placeChairs(fr); this.chairKey = ck; }
    this.slideChairs(fr);
    fr.carried.forEach((m, i) => { if (i < 60) { this.hands.setMatrixAt(i, m); this.hands.setColorAt(i, ORANGE); } });
    this.hands.count = Math.min(60, fr.carried.length); this.hands.instanceMatrix.needsUpdate = true; if (this.hands.instanceColor) this.hands.instanceColor.needsUpdate = true;
    this.people.update(fr.actors, Math.max(dt, 1 / 120), this.clock);
    this.actors = fr.actors;
    const me = this.sel ? fr.actors.find((q) => q.key === this.sel) : null;
    if (this.sel && !me && this.following) { /* between two minutes a person can be hidden for a moment; gone for good is checked by the view */ }
    this.marker.visible = !!me;
    if (me) {
      const top = me.seat != null ? me.seat - 0.42 : 0;
      this.marker.position.set(me.x, me.z, me.y); this.marker.children[1].position.y = (me.seat != null ? 1.78 + top : 2.12) + 0.05 * Math.sin(now / 260);
      const p = new THREE.Vector3(me.x, me.z + 1, me.y);
      if (!this.following) { this.following = true; this.follow.copy(p); const off = this.cam.position.clone().sub(this.ctl.target).normalize().multiplyScalar(Math.min(7.5, this.cam.position.distanceTo(p))); if (off.y < 1.5) off.y = 1.5; this.fly = { p: p.clone().add(off), t: p.clone(), f: 0 }; }
      const d = p.clone().sub(this.follow);
      if (this.fly) { this.fly.p.add(d); this.fly.t.add(d); } else { this.cam.position.add(d); this.ctl.target.add(d); }
      this.follow.copy(p);
    }
    const w = this.room.updateWalls(this.cam.position, this.center, this.opts.cutaway, dt), dr = this.room.updateDoors(fr.actors, dt);
    if (w || dr) this.dirty = Math.max(this.dirty, 1);
    this.room.labels.visible = this.opts.labels;
    if (this.opts.labels) this.sortLabels();
    if (Math.abs(t - this.lightT) > 1) { this.light(t); this.lightT = t; }
    this.lastT = t;
    this.renderer.render(this.scene, this.cam);
  };
  private lightT = -99;
}
const ORANGE = new THREE.Color("#e8843c");

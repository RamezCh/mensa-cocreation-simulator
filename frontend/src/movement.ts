export interface NavGrid {
  x0: number;
  y0: number;
  cell: number;
  nx: number;
  ny: number;
  code: Uint8Array;
  inside: Uint8Array;
  walk: Uint8Array;
  main: Uint8Array;
  clear: Uint8Array;
}

export type Pt = [number, number];

const SOFT_COST = 2.5;
const HARD_COST = 40;
const SOLID_COST = 160;       // on the furniture itself (code 4); 3 = right beside it
const EDGE_COST = 0.6;

export function makeNav(raw: { x0: number; y0: number; cell: number; nx: number; ny: number; walk: string[] }): NavGrid {
  const { nx, ny } = raw;
  const N = nx * ny;
  const code = new Uint8Array(N);
  raw.walk.forEach((row, j) => {
    for (let i = 0; i < nx; i++) code[j * nx + i] = Math.max(0, Math.min(4, row.charCodeAt(i) - 48));
  });
  const inside = new Uint8Array(N);
  const walk = new Uint8Array(N);
  const free = new Uint8Array(N);
  for (let c = 0; c < N; c++) {
    inside[c] = code[c] > 0 ? 1 : 0;
    walk[c] = code[c] === 1 || code[c] === 2 ? 1 : 0;
    free[c] = code[c] === 1 ? 1 : 0;
  }
  const clear = new Uint8Array(N);
  for (let j = 1; j < ny - 1; j++)
    for (let i = 1; i < nx - 1; i++) {
      const c = j * nx + i;
      if (!free[c]) continue;
      let ok = 1;
      for (let dj = -1; dj <= 1 && ok; dj++)
        for (let di = -1; di <= 1; di++)
          if (!free[c + dj * nx + di]) { ok = 0; break; }
      clear[c] = ok;
    }
  return { x0: raw.x0, y0: raw.y0, cell: raw.cell, nx, ny, code, inside, walk, main: walk, clear };
}

/** The walking grid with some more things standing in it: [x, y, width, depth, turned by degrees]. */
export function withThings(g: NavGrid, things: [number, number, number, number, number][]): NavGrid {
  const rows = Array.from({ length: g.ny }, (_, j) => Array.from(g.code.subarray(j * g.nx, (j + 1) * g.nx)));
  for (const [x, y, w, d, deg] of things) {
    const a = (-deg * Math.PI) / 180, R = Math.hypot(w, d) / 2 + g.cell;
    for (let j = Math.max(0, Math.floor((y - R - g.y0) / g.cell)); j < Math.min(g.ny, (y + R - g.y0) / g.cell); j++)
      for (let i = Math.max(0, Math.floor((x - R - g.x0) / g.cell)); i < Math.min(g.nx, (x + R - g.x0) / g.cell); i++) {
        const dx = g.x0 + (i + 0.5) * g.cell - x, dy = g.y0 + (j + 0.5) * g.cell - y;
        const u = Math.abs(dx * Math.cos(a) - dy * Math.sin(a)) - w / 2, v = Math.abs(dx * Math.sin(a) + dy * Math.cos(a)) - d / 2;
        if (!rows[j][i]) continue;
        if (u < 0 && v < 0) rows[j][i] = 4;
        else if (u < 0.1 && v < 0.1 && rows[j][i] < 3) rows[j][i] = 3;
      }
  }
  return makeNav({ x0: g.x0, y0: g.y0, cell: g.cell, nx: g.nx, ny: g.ny, walk: rows.map((r) => r.join("")) });
}

export function cellOf(g: NavGrid, x: number, y: number): number {
  const i = Math.min(g.nx - 1, Math.max(0, Math.floor((x - g.x0) / g.cell)));
  const j = Math.min(g.ny - 1, Math.max(0, Math.floor((y - g.y0) / g.cell)));
  return j * g.nx + i;
}

export function cellCenter(g: NavGrid, c: number): Pt {
  const i = c % g.nx, j = Math.floor(c / g.nx);
  return [g.x0 + (i + 0.5) * g.cell, g.y0 + (j + 0.5) * g.cell];
}

export function isWalkable(g: NavGrid, x: number, y: number): boolean {
  const i = Math.floor((x - g.x0) / g.cell), j = Math.floor((y - g.y0) / g.cell);
  return i >= 0 && j >= 0 && i < g.nx && j < g.ny && g.walk[j * g.nx + i] === 1;
}

function snapInside(g: NavGrid, start: number, maxR = 60): number {
  if (g.inside[start]) return start;
  const si = start % g.nx, sj = Math.floor(start / g.nx);
  for (let r = 1; r <= maxR; r++) {
    let best = -1, bestD = Infinity;
    for (let dj = -r; dj <= r; dj++)
      for (let di = -r; di <= r; di++) {
        if (Math.max(Math.abs(di), Math.abs(dj)) !== r) continue;
        const i = si + di, j = sj + dj;
        if (i < 0 || j < 0 || i >= g.nx || j >= g.ny) continue;
        const c = j * g.nx + i;
        const d = di * di + dj * dj;
        if (g.inside[c] && d < bestD) { best = c; bestD = d; }
      }
    if (best >= 0) return best;
  }
  return start;
}

const N8: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];

function stepOk(g: NavGrid, ci: number, cj: number, di: number, dj: number): boolean {
  const i = ci + di, j = cj + dj;
  if (i < 0 || j < 0 || i >= g.nx || j >= g.ny || !g.inside[j * g.nx + i]) return false;
  // no corner cutting: a diagonal step needs both cells beside it to be walkable (as in NavRouter)
  if (di && dj && (!g.walk[cj * g.nx + i] || !g.walk[j * g.nx + ci])) return false;
  return true;
}

export function nearestFree(g: NavGrid, start: number, taken?: Set<number>, maxCells = 4000, offChairs = false): number {
  const s = snapInside(g, start);
  const ok = (c: number) => (offChairs ? g.code[c] === 1 : g.walk[c] === 1) && !(taken && taken.has(c));
  if (ok(s)) return s;
  const seen = new Uint8Array(g.nx * g.ny);
  const q = [s];
  seen[s] = 1;
  for (let h = 0; h < q.length && h < maxCells; h++) {
    const c = q[h];
    if (ok(c)) return c;
    const ci = c % g.nx, cj = Math.floor(c / g.nx);
    for (const [di, dj] of N8) {
      if (!stepOk(g, ci, cj, di, dj)) continue;
      const n = (cj + dj) * g.nx + ci + di;
      if (!seen[n]) { seen[n] = 1; q.push(n); }
    }
  }
  return s;
}

/** Places for n friends in a circle near p: free floor, not on or right beside a seat, not where others stand, everyone in view
 *  of the middle. Null if there is no room for that nearby. */
export function standInCircle(g: NavGrid, p: Pt, n: number, taken: Set<number>, seed = 0): { mid: Pt; at: Pt[] } | null {
  const r = n < 2 ? 0 : Math.max(0.36, 0.3 / Math.sin(Math.PI / n));
  const free = (x: number, y: number) => { const c = cellOf(g, x, y); return g.code[c] === 1 && !taken.has(c); };
  const from = cellCenter(g, nearestFree(g, cellOf(g, p[0], p[1])));
  for (let d = 0; d <= 2.4; d += 0.2) {
    const m = Math.max(1, Math.round((2 * Math.PI * d) / 0.3));
    for (let i = 0; i < m; i++) {
      const a = (2 * Math.PI * (i + (seed % 7) / 7)) / m, mid: Pt = [from[0] + d * Math.cos(a), from[1] + d * Math.sin(a)];
      if (!free(mid[0], mid[1]) || (d > 0 && !lineOfSight(g, from, mid))) continue;
      for (let t = 0; t < 6; t++) {
        const at = Array.from({ length: n }, (_, k): Pt => { const b = (2 * Math.PI * (k + t / 6)) / n + seed; return [mid[0] + r * Math.cos(b), mid[1] + r * Math.sin(b)]; });
        if (at.every((q) => free(q[0], q[1]) && lineOfSight(g, mid, q))) return { mid, at };
        if (n < 2) break;
      }
    }
  }
  return null;
}

export function lineOfSight(g: NavGrid, a: Pt, b: Pt, grid: Uint8Array = g.walk): boolean {
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const steps = Math.max(1, Math.ceil(L / (g.cell * 0.25)));
  for (let s = 0; s <= steps; s++) {
    const f = s / steps;
    const x = a[0] + (b[0] - a[0]) * f, y = a[1] + (b[1] - a[1]) * f;
    const i = Math.floor((x - g.x0) / g.cell), j = Math.floor((y - g.y0) / g.cell);
    if (i < 0 || j < 0 || i >= g.nx || j >= g.ny || !grid[j * g.nx + i]) return false;
  }
  return true;
}

class Heap {
  private k: number[] = [];
  private v: number[] = [];
  get size() { return this.k.length; }
  push(key: number, val: number) {
    const k = this.k, v = this.v;
    k.push(key); v.push(val);
    let i = k.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (v[p] <= v[i]) break;
      [k[p], k[i]] = [k[i], k[p]]; [v[p], v[i]] = [v[i], v[p]];
      i = p;
    }
  }
  pop(): number {
    const k = this.k, v = this.v;
    const top = k[0];
    const lk = k.pop()!, lv = v.pop()!;
    if (k.length) {
      k[0] = lk; v[0] = lv;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < k.length && v[l] < v[m]) m = l;
        if (r < k.length && v[r] < v[m]) m = r;
        if (m === i) break;
        [k[m], k[i]] = [k[i], k[m]]; [v[m], v[i]] = [v[i], v[m]];
        i = m;
      }
    }
    return top;
  }
}

const SQ2 = Math.SQRT2;

function cellCost(g: NavGrid, c: number): number {
  const k = g.code[c];
  if (k === 1) return g.clear[c] ? 0 : EDGE_COST;
  return k === 2 ? SOFT_COST : k === 3 ? HARD_COST : SOLID_COST;
}

function astar(g: NavGrid, s: number, t: number): number[] | null {
  const N = g.nx * g.ny;
  const gs = new Float32Array(N).fill(Infinity);
  const from = new Int32Array(N).fill(-1);
  const closed = new Uint8Array(N);
  const ti = t % g.nx, tj = Math.floor(t / g.nx);
  const h = (c: number) => {
    const dx = Math.abs((c % g.nx) - ti), dy = Math.abs(Math.floor(c / g.nx) - tj);
    return dx + dy + (SQ2 - 2) * Math.min(dx, dy);
  };
  const open = new Heap();
  gs[s] = 0;
  open.push(s, h(s));
  let expanded = 0;
  while (open.size) {
    const c = open.pop();
    if (closed[c]) continue;
    if (c === t) break;
    closed[c] = 1;
    if (++expanded > 250000) return null;
    const ci = c % g.nx, cj = Math.floor(c / g.nx);
    for (const [di, dj] of N8) {
      if (!stepOk(g, ci, cj, di, dj)) continue;
      const n = (cj + dj) * g.nx + ci + di;
      if (closed[n]) continue;
      // Same step cost as NavRouter in backend/app/engine/navigation.py: length x (1 + mean of the two cells' costs)
      const ng = gs[c] + (di && dj ? SQ2 : 1) * (1 + 0.5 * (cellCost(g, c) + cellCost(g, n)));
      if (ng < gs[n]) {
        gs[n] = ng;
        from[n] = c;
        open.push(n, ng + h(n));
      }
    }
  }
  if (from[t] < 0 && s !== t) return null;
  const path: number[] = [];
  for (let c = t; c !== -1; c = from[c]) {
    path.push(c);
    if (c === s) break;
  }
  return path.reverse();
}

/** Walking routes for the live view. Kept in step with NavRouter (backend/app/engine/navigation.py):
 *  same grid, same costs, same smoothing, so the dots walk the routes the simulation counted. */
export class PathFinder {
  private cache = new Map<string, Pt[]>();
  constructor(private g: NavGrid) {}

  path(a: Pt, b: Pt): Pt[] {
    const g = this.g;
    const aFree = isWalkable(g, a[0], a[1]), bFree = isWalkable(g, b[0], b[1]);
    if (aFree && bFree && lineOfSight(g, a, b, g.clear)) return [a, b];
    const s = snapInside(g, cellOf(g, a[0], a[1]));
    const t = snapInside(g, cellOf(g, b[0], b[1]));
    const key = `${s}|${t}`;
    let mid = this.cache.get(key);
    if (!mid) {
      const cells = s === t ? [s] : astar(g, s, t);
      mid = cells ? this.smooth(cells) : [cellCenter(g, s), cellCenter(g, t)];
      if (this.cache.size > 20000) this.cache.clear();
      this.cache.set(key, mid);
    }
    const out: Pt[] = [a];
    let body = mid;
    if (aFree && body.length > 1 && lineOfSight(g, a, body[1], g.clear)) body = body.slice(1);
    if (bFree && body.length > 1 && lineOfSight(g, body[body.length - 2], b, g.clear)) body = body.slice(0, -1);
    for (const p of body) {
      const last = out[out.length - 1];
      if (Math.hypot(p[0] - last[0], p[1] - last[1]) > 1e-6) out.push(p);
    }
    out.push(b);
    return out;
  }

  /** String-pull a grid path over its turning points: from each point go to the farthest later
   *  turning point visible over clear cells, else follow the path to the next one.
   *  Same rules as NavRouter.smooth in backend/app/engine/navigation.py. */
  private smooth(cells: number[]): Pt[] {
    const g = this.g;
    const n = cells.length;
    if (n <= 2) return cells.map((c) => cellCenter(g, c));
    const turns = [0];
    for (let k = 1; k < n - 1; k++) if (cells[k] - cells[k - 1] !== cells[k + 1] - cells[k]) turns.push(k);
    turns.push(n - 1);
    const pts = turns.map((k) => cellCenter(g, cells[k]));
    const okEnd = turns.map((k) => g.walk[cells[k]] === 1);
    const out: Pt[] = [pts[0]];
    let i = 0;
    while (i < pts.length - 1) {
      let j = i + 1;
      if (okEnd[i])
        for (let k = pts.length - 1; k > i; k--)
          if (okEnd[k] && lineOfSight(g, pts[i], pts[k], g.clear)) { j = k; break; }
      out.push(pts[j]);
      i = j;
    }
    return out;
  }
}

// People don't all walk the exact shortest line: each group gets one of ROUTE_VARIANTS ways of walking, from its id.
// 2 of 6 take the shortest line, 2 keep a lane a little to the left or right, 2 make a small detour halfway.
// Same rules and numbers as NavRouter.vary and route_variant in backend/app/engine/navigation.py and constants.py,
// so the live view walks the routes the heat map counts.
const ROUTE_VARIANTS = 6, ROUTE_LANE_M = 0.3, ROUTE_DETOUR_FRAC = 0.12, ROUTE_DETOUR_MAX_M = 1.0, ROUTE_MIN_LEN_M = 2.5;

export function routeVariant(gid: number): number {
  return ((Math.imul(gid, 2654435761) >>> 0) >>> 7) % ROUTE_VARIANTS;
}

function along(p: Pt[], d: number): [Pt, number] {
  for (let k = 1; k < p.length; k++) {
    const seg = Math.hypot(p[k][0] - p[k - 1][0], p[k][1] - p[k - 1][1]);
    if (d <= seg || k === p.length - 1) {
      const f = seg > 1e-9 ? Math.min(1, d / seg) : 1;
      return [[p[k - 1][0] + (p[k][0] - p[k - 1][0]) * f, p[k - 1][1] + (p[k][1] - p[k - 1][1]) * f], k];
    }
    d -= seg;
  }
  return [p[p.length - 1], p.length - 1];
}

function dir(a: Pt, b: Pt): Pt {
  const dx = b[0] - a[0], dy = b[1] - a[1], n = Math.hypot(dx, dy);
  return n > 1e-9 ? [dx / n, dy / n] : [0, 0];
}

function onClear(g: NavGrid, q: Pt): boolean {
  const i = Math.floor((q[0] - g.x0) / g.cell), j = Math.floor((q[1] - g.y0) / g.cell);
  return i >= 0 && j >= 0 && i < g.nx && j < g.ny && g.clear[j * g.nx + i] === 1;
}

/** A leg is walkable; the last half metre at the route's own start or end (a door, a seat) is not checked. */
function legOk(g: NavGrid, a: Pt, b: Pt, aEnd: boolean, bEnd: boolean): boolean {
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (L < 1e-9) return true;
  const cut = Math.min(0.5, 0.45 * L);
  const fa = aEnd ? cut / L : 0, fb = bEnd ? 1 - cut / L : 1;
  return lineOfSight(g, [a[0] + (b[0] - a[0]) * fa, a[1] + (b[1] - a[1]) * fa], [a[0] + (b[0] - a[0]) * fb, a[1] + (b[1] - a[1]) * fb], g.walk);
}

/** The way of walking v of the route p: each turning point moves sideways as far as it can (all, half or none)
 *  while it stands on clear floor and the leg to it stays walkable; else the shortest route is kept. */
export function varyPath(g: NavGrid, p: Pt[], v: number): Pt[] {
  if (v < 2 || p.length < 2) return p;
  const L = pathLength(p);
  if (L < ROUTE_MIN_LEN_M) return p;
  const side = v % 2 === 0 ? -1 : 1;
  let anchors: [Pt, Pt][], off: number, head: Pt[], tail: Pt[];
  if (v < 4) {
    const e = Math.min(1, 0.25 * L);
    const [p0, k0] = along(p, e), [p1, k1] = along(p, L - e);
    anchors = [[p0, dir(p[k0 - 1], p[k0])]];
    for (let k = k0; k < k1; k++) anchors.push([p[k], dir(p[k - 1], p[k + 1])]);
    anchors.push([p1, dir(p[k1 - 1], p[k1])]);
    off = side * ROUTE_LANE_M;
    head = p.slice(0, k0); tail = p.slice(k1);
  } else {
    const [q, k] = along(p, 0.5 * L);
    anchors = [[q, dir(p[k - 1], p[k])]];
    off = side * Math.min(ROUTE_DETOUR_FRAC * L, ROUTE_DETOUR_MAX_M);
    head = p.slice(0, k); tail = p.slice(k);
  }
  const out: Pt[] = [...head];
  for (const [q, d] of anchors) {
    let done = false;
    for (const f of [1, 0.5, 0]) {
      const r: Pt = [q[0] - d[1] * off * f, q[1] + d[0] * off * f];
      if ((f === 0 || onClear(g, r)) && legOk(g, out[out.length - 1], r, out.length === 1, false)) { out.push(r); done = true; break; }
    }
    if (!done) return p;
  }
  if (!legOk(g, out[out.length - 1], tail[0], out.length === 1, tail.length === 1)) return p;
  return [...out, ...tail];
}

export function pathLength(p: Pt[]): number {
  let L = 0;
  for (let i = 1; i < p.length; i++) L += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]);
  return L;
}

export function pointAlong(p: Pt[], d: number): Pt {
  if (d <= 0 || p.length === 1) return p[0];
  for (let i = 1; i < p.length; i++) {
    const seg = Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]);
    if (d <= seg) {
      const f = seg ? d / seg : 1;
      return [p[i - 1][0] + (p[i][0] - p[i - 1][0]) * f, p[i - 1][1] + (p[i][1] - p[i - 1][1]) * f];
    }
    d -= seg;
  }
  return p[p.length - 1];
}

/** One person's walk within a minute: where from and to, when they set off (seconds), how far they go and how fast; `hold` = seconds
 *  they are still busy at their place before that. */
export interface Walk { from: Pt; to: Pt; t0: number; L: number; v: number; hold?: number }
/** Seats and places in a queue that change hands within a minute: the person leaving goes early, the next one arrives
 *  after that. */
export function handOver(walks: Walk[]) {
  const NEAR = 0.42, go = walks.filter((w) => w.L > 0), at = new Map<string, Walk[]>(), pairs: [Walk, Walk][] = [];
  const cell = (x: number, y: number) => `${Math.floor(x / NEAR)},${Math.floor(y / NEAR)}`;
  for (const w of go) { const c = cell(w.from[0], w.from[1]), l = at.get(c); if (l) l.push(w); else at.set(c, [w]); }
  for (const w of go)
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++)
      for (const o of at.get(cell(w.to[0] + i * NEAR, w.to[1] + j * NEAR)) ?? [])
        if (o !== w && Math.hypot(o.from[0] - w.to[0], o.from[1] - w.to[1]) < NEAR) pairs.push([o, w]);
  for (const [o] of pairs) o.t0 = Math.min(o.t0, (o.t0 % 1) * 8);
  for (let n = 0; n < 6; n++) {         // a queue moves up one after the other
    let same = true;
    for (const [o, w] of pairs) { const t = o.t0 + (o.hold ?? 0) + 2.5 - w.L / w.v; if (t > w.t0 + 0.01) { w.t0 = t; same = false; } }
    if (same) break;
  }
}

export function separate(dots: { x: number; y: number; moving: boolean }[], g: NavGrid, minD = 0.38, iters = 2) {
  const cs = minD;
  for (let it = 0; it < iters; it++) {
    const buckets = new Map<number, number[]>();
    const key = (x: number, y: number) => Math.floor(x / cs) * 100003 + Math.floor(y / cs);
    dots.forEach((d, i) => {
      const k = key(d.x, d.y);
      const b = buckets.get(k);
      if (b) b.push(i); else buckets.set(k, [i]);
    });
    dots.forEach((d, i) => {
      if (!d.moving) return;
      const bx = Math.floor(d.x / cs), by = Math.floor(d.y / cs);
      for (let ox = -1; ox <= 1; ox++)
        for (let oy = -1; oy <= 1; oy++) {
          const b = buckets.get((bx + ox) * 100003 + (by + oy));
          if (!b) continue;
          for (const j of b) {
            if (j === i) continue;
            const o = dots[j];
            const dx = d.x - o.x, dy = d.y - o.y;
            const dist = Math.hypot(dx, dy);
            if (dist >= minD) continue;
            const push = (minD - dist) * (o.moving ? 0.5 : 1);
            const ux = dist > 1e-6 ? dx / dist : Math.cos(i), uy = dist > 1e-6 ? dy / dist : Math.sin(i);
            const nx = d.x + ux * push, ny = d.y + uy * push;
            if (isWalkable(g, nx, ny)) { d.x = nx; d.y = ny; }
          }
        }
    });
  }
}

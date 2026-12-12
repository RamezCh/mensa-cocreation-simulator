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
const EDGE_COST = 0.6;

export function makeNav(raw: { x0: number; y0: number; cell: number; nx: number; ny: number; walk: string[] }): NavGrid {
  const { nx, ny } = raw;
  const N = nx * ny;
  const code = new Uint8Array(N);
  raw.walk.forEach((row, j) => {
    for (let i = 0; i < nx; i++) code[j * nx + i] = Math.max(0, Math.min(3, row.charCodeAt(i) - 48));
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
  if (di && dj && (!g.inside[cj * g.nx + i] || !g.inside[j * g.nx + ci])) return false;
  return true;
}

export function nearestFree(g: NavGrid, start: number, taken?: Set<number>, maxCells = 4000): number {
  const s = snapInside(g, start);
  const ok = (c: number) => g.walk[c] === 1 && !(taken && taken.has(c));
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
  return k === 2 ? SOFT_COST : HARD_COST;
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
      const ng = gs[c] + (di && dj ? SQ2 : 1) * (1 + cellCost(g, n));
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

  private smooth(cells: number[]): Pt[] {
    const g = this.g;
    const pts = cells.map((c) => cellCenter(g, c));
    if (pts.length <= 2) return pts;
    const out: Pt[] = [pts[0]];
    let i = 0;
    while (i < pts.length - 1) {
      let j = pts.length - 1;
      if (g.walk[cells[i]])
        while (j > i + 1 && !(g.walk[cells[j]] && lineOfSight(g, pts[i], pts[j], g.clear))) j--;
      else j = i + 1;
      if (j === i + 1 && g.walk[cells[i]]) {
        let k = Math.min(pts.length - 1, i + 6);
        while (k > i + 1 && !lineOfSight(g, pts[i], pts[k], g.walk)) k--;
        j = k;
      }
      out.push(pts[j]);
      i = j;
    }
    return out;
  }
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

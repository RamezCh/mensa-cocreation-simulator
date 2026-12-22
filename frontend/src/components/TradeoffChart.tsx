import type { RunSummary } from "../types";
import { PERSONA_FALLBACK } from "../util";

/**
 * The two ways a layout fails its visitors, against each other: people who give up without a seat and people who
 * leave because it is too loud. Bottom left is best. The crosses are the 95 % intervals; the circle's area shows the
 * hours of use, the number that counts both failures.
 */
export default function TradeoffChart({ runs, label }: { runs: RunSummary[]; label: (r: RunSummary) => string }) {
  const pts = runs.map((r, i) => ({
    r, i, x: r.kpis.balking_rate_pct, y: r.kpis.noise_exit_rate_pct, use: r.kpis.hours_of_use?.mean ?? null,
    color: PERSONA_FALLBACK[i % PERSONA_FALLBACK.length],
  })).filter((p) => p.x?.mean != null && p.y?.mean != null);
  if (pts.length < 2) return null;
  const W = 560, H = 330, l = 52, b = 46, t = 14, rgt = 16;
  const top = (v: number[]) => Math.max(10, Math.ceil((Math.max(...v) * 1.15) / 10) * 10);
  const mx = top(pts.map((p) => p.x.mean! + (p.x.ci95 ?? 0))), my = top(pts.map((p) => p.y.mean! + (p.y.ci95 ?? 0)));
  const X = (v: number) => l + (v / mx) * (W - l - rgt), Y = (v: number) => H - b - (v / my) * (H - b - t);
  const maxUse = Math.max(1, ...pts.map((p) => p.use ?? 0));
  const step = (m: number) => (m > 50 ? 20 : 10);
  const ticks = (m: number) => Array.from({ length: Math.floor(m / step(m)) + 1 }, (_, k) => k * step(m));
  // numbers of circles that lie on top of each other fan out around them, joined by a thin line
  const at = pts.map((p) => ({ x: X(p.x.mean!), y: Y(p.y.mean!) }));
  const tag = at.map((a, i) => {
    const near = at.map((_, j) => j).filter((j) => Math.hypot(at[j].x - a.x, at[j].y - a.y) < 26);
    if (near.length < 2) return a;
    const cx = near.reduce((s, j) => s + at[j].x, 0) / near.length, cy = near.reduce((s, j) => s + at[j].y, 0) / near.length;
    const order = [...near].sort((p, q) => Math.atan2(at[p].y - cy, at[p].x - cx) - Math.atan2(at[q].y - cy, at[q].x - cx));
    const ang = -Math.PI / 4 + (2 * Math.PI * order.indexOf(i)) / near.length;
    return { x: cx + 44 * Math.cos(ang), y: cy + 44 * Math.sin(ang) };
  });
  return (
    <div className="chart-card tradeoff">
      <h3>The trade-off: seats against quiet</h3>
      <div className="tradeoff-body">
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Share of visitors who gave up without a seat against the share who left because it was too loud, per layout">
          {ticks(mx).map((v) => <g key={`x${v}`}><line x1={X(v)} x2={X(v)} y1={t} y2={H - b} className="gridline" /><text x={X(v)} y={H - b + 16} textAnchor="middle" className="axis">{v} %</text></g>)}
          {ticks(my).map((v) => <g key={`y${v}`}><line x1={l} x2={W - rgt} y1={Y(v)} y2={Y(v)} className="gridline" /><text x={l - 6} y={Y(v) + 4} textAnchor="end" className="axis">{v} %</text></g>)}
          <text x={(l + W - rgt) / 2} y={H - 8} textAnchor="middle" className="axis">gave up: no seat or queue too long</text>
          <text transform={`translate(13 ${(t + H - b) / 2}) rotate(-90)`} textAnchor="middle" className="axis">left: too loud</text>
          <text x={l + 8} y={H - b - 8} className="axis best-corner">↙ best</text>
          {pts.map((p, n) => {
            const cx = X(p.x.mean!), cy = Y(p.y.mean!), ex = p.x.ci95 ?? 0, ey = p.y.ci95 ?? 0;
            return (
              <g key={p.r.run_id} stroke={p.color}>
                <line x1={X(Math.max(0, p.x.mean! - ex))} x2={X(p.x.mean! + ex)} y1={cy} y2={cy} strokeWidth={1.5} />
                <line x1={cx} x2={cx} y1={Y(Math.max(0, p.y.mean! - ey))} y2={Y(p.y.mean! + ey)} strokeWidth={1.5} />
                <circle cx={cx} cy={cy} r={p.use == null ? 7 : 15 * Math.sqrt(p.use / maxUse)} fill={p.color} fillOpacity={0.28} strokeWidth={1.5} />
                {tag[n].x !== cx && <line x1={cx} y1={cy} x2={tag[n].x} y2={tag[n].y} strokeWidth={1} strokeDasharray="2 2" />}
                {tag[n].x !== cx && <circle cx={tag[n].x} cy={tag[n].y} r={10} fill="#fff" strokeWidth={1.5} />}
                <text x={tag[n].x} y={tag[n].y + 4} textAnchor="middle" className="pt-num" stroke="none">{p.i + 1}</text>
                <title>{`${label(p.r)}: ${p.x.mean!.toFixed(1)} % gave up, ${p.y.mean!.toFixed(1)} % left because it was too loud${p.use != null ? `, ${p.use.toFixed(0)} hours of use` : ""}`}</title>
              </g>
            );
          })}
        </svg>
        <ol className="tradeoff-key">
          {pts.map((p) => (
            <li key={p.r.run_id}><i style={{ background: p.color }}>{p.i + 1}</i><span>{label(p.r)}<small className="muted">{p.use != null ? `${p.use.toFixed(0)} hours of use a day` : ""}</small></span></li>
          ))}
          <li className="muted small note">Bigger circle = more hours of use. Crosses: 95 % interval. Circles whose crosses overlap may only differ by chance.</li>
        </ol>
      </div>
    </div>
  );
}

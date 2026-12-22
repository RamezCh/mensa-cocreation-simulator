import type { SimResult } from "../types";
import { KPI_DEFS } from "../util";

const SHOWN = ["served_rate_pct", "noise_exit_rate_pct", "hours_of_use", "study_cocreation_hours"];

/**
 * With the results: visitor types that come but never get a seat (a layout rule, not a lack of seats), and how much
 * the key numbers rest on how much noise visitors tolerate, which nobody measured, drawn as a range per number.
 */
export default function RunNotes({ result }: { result: SimResult }) {
  const w = result.warnings ?? [];
  const rb = result.robustness;
  if (!w.length && !rb) return null;
  const rows = rb ? SHOWN.filter((k) => rb.kpis[k]) : [];
  const W = 300, H = 26, pad = 8;
  return (
    <div className="run-notes">
      {w.map((x) => <div key={x.persona_id} className="issue warning" role="note">{x.message}</div>)}
      {rb && (
        <div className="chart-card robust">
          <h3>How sure is this? What if visitors stand more or less noise</h3>
          <p className="muted small">
            How much noise people put up with was never measured, so {rb.n_seeds} of the days were run again with everyone
            tolerating {rb.delta_db} dB less and {rb.delta_db} dB more. A layout that wins at both ends wins either way.
          </p>
          <div className="robust-rows">
            {rows.map((k) => {
              const d = KPI_DEFS.find((q) => q.key === k), v = rb.kpis[k];
              const unit = d?.unit === "%" ? " %" : d?.unit ? ` ${d.unit}` : "";
              const top = d?.unit === "%" ? 100 : Math.max(v.less_tolerant, v.base, v.more_tolerant) * 1.15 || 1;
              const x = (q: number) => pad + (Math.min(top, q) / top) * (W - 2 * pad);
              const f = (q: number) => `${q.toFixed(0)}${unit}`;
              const lo = Math.min(v.less_tolerant, v.base, v.more_tolerant), hi = Math.max(v.less_tolerant, v.base, v.more_tolerant);
              return (
                <div key={k} className="robust-row">
                  <span>{d?.label ?? k}</span>
                  <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${d?.label ?? k}: ${f(v.less_tolerant)} if less tolerant, ${f(v.base)} as assumed, ${f(v.more_tolerant)} if more tolerant`}>
                    <line x1={pad} x2={W - pad} y1={H / 2} y2={H / 2} className="rb-axis" />
                    <line x1={x(lo)} x2={x(hi)} y1={H / 2} y2={H / 2} className="rb-range" />
                    <circle cx={x(v.less_tolerant)} cy={H / 2} r={5} className="rb-less"><title>{`${rb.delta_db} dB less tolerant: ${f(v.less_tolerant)}`}</title></circle>
                    <circle cx={x(v.more_tolerant)} cy={H / 2} r={5} className="rb-more"><title>{`${rb.delta_db} dB more tolerant: ${f(v.more_tolerant)}`}</title></circle>
                    <circle cx={x(v.base)} cy={H / 2} r={6} className="rb-base"><title>{`as assumed: ${f(v.base)}`}</title></circle>
                  </svg>
                  <span className="rb-num">{f(v.less_tolerant)}</span>
                  <b className="rb-num">{f(v.base)}</b>
                  <span className="rb-num">{f(v.more_tolerant)}</span>
                </div>
              );
            })}
            <div className="robust-row head muted small">
              <span /><span className="rb-key"><i className="rb-less" />stand less noise <i className="rb-base" />as assumed <i className="rb-more" />stand more</span>
              <span className="rb-num">−{rb.delta_db} dB</span><span className="rb-num">assumed</span><span className="rb-num">+{rb.delta_db} dB</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

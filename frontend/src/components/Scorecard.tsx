import { useEffect, useMemo, useState } from "react";
import { api } from "../api";
import type { RunSummary } from "../types";
import { KPI_DEFS, minToClock } from "../util";
import { useDialog } from "./Dialog";

interface Props {
  runs: RunSummary[];
  refresh: () => void;
  onOpen: (id: string) => void;
}

function fmt(v: number | null | undefined, d: number) {
  return v == null ? "–" : v.toFixed(d);
}

export default function Scorecard({ runs, refresh, onOpen }: Props) {
  const dialog = useDialog();
  const [error, setError] = useState<string | null>(null);
  const latestPerLayout = useMemo(() => {
    const seen = new Set<string>();
    const ids: string[] = [];
    for (const r of runs) if (!seen.has(r.layout_id)) { seen.add(r.layout_id); ids.push(r.run_id); }
    return ids;
  }, [runs]);
  const [picked, setPicked] = useState<string[]>([]);
  useEffect(() => setPicked((p) => (p.length && p.every((id) => runs.some((r) => r.run_id === id)) ? p : latestPerLayout)), [runs, latestPerLayout]);

  const cols = picked.map((id) => runs.find((r) => r.run_id === id)).filter(Boolean) as RunSummary[];
  const label = (r: RunSummary) =>
    `${r.layout_name}${r.params?.ceiling_baffles ? " + baffles" : ""} · γ ${r.params?.gamma_effective ?? "?"}`;

  if (!runs.length) return <div className="empty">No runs yet. Run a simulation on each layout, then compare them here.</div>;

  return (
    <div className="scorecard">
      {error && <div className="issue error" role="alert">{error}</div>}
      <div className="row between">
        <h3>Layout comparison scorecard</h3>
        <span className="muted small">mean ± 95 % confidence interval across simulated days · best value per row highlighted when the layouts differ</span>
      </div>
      <div className="table-wrap">
        <table className="score">
          <thead>
            <tr>
              <th>KPI</th>
              {cols.map((r) => (
                <th key={r.run_id}>
                  <div>{label(r)}</div>
                  <div className="muted small">{new Date(r.created_at).toLocaleString()} · {r.n_seeds} seeds</div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {KPI_DEFS.map((k) => {
              const vals = cols.map((r) => r.kpis[k.key]?.mean ?? null);
              const valid = vals.filter((v): v is number => v != null);
              const best = valid.length ? (k.better === "low" ? Math.min(...valid) : Math.max(...valid)) : null;
              const maxAbs = Math.max(1e-9, ...valid.map(Math.abs));
              return (
                <tr key={k.key}>
                  <td>
                    {k.label} <span className="muted small">({k.unit || "count"}, {k.better === "low" ? "lower" : "higher"} is better)</span>
                  </td>
                  {cols.map((r, i) => {
                    const s = r.kpis[k.key];
                    const v = vals[i];
                    // only worth pointing out when the layouts differ: a row where everyone ties has no best
                    const spread = valid.length > 1 ? Math.max(...valid) - Math.min(...valid) : 0;
                    const isBest = v != null && best != null && spread > 1e-9 && Math.abs(v - best) < 1e-9;
                    return (
                      <td key={r.run_id} className={isBest ? "best" : ""}>
                        <div className="cell-val">
                          {fmt(v, k.digits)}{k.unit && k.unit !== "count" ? ` ${k.unit}` : ""}
                          {s?.ci95 ? <span className="muted small"> ± {fmt(s.ci95, k.digits)}</span> : null}
                          {isBest && <span className="best-tag">best</span>}
                        </div>
                        <div className="bar"><div style={{ width: `${v == null ? 0 : (100 * Math.abs(v)) / maxAbs}%` }} /></div>
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <h3>Persona outcomes</h3>
      <div className="table-wrap">
        <table className="score compact">
          <thead>
            <tr>
              <th>Persona</th>
              {cols.map((r) => <th key={r.run_id}>{r.layout_name}<div className="muted small">balk % · noise-exit %</div></th>)}
            </tr>
          </thead>
          <tbody>
            {(cols[0]?.persona_kpis ?? []).map((pk) => (
              <tr key={pk.persona_id}>
                <td>{pk.name}</td>
                {cols.map((r) => {
                  const q = r.persona_kpis.find((x) => x.persona_id === pk.persona_id);
                  return <td key={r.run_id}>{q ? `${q.balk_pct.toFixed(1)} · ${q.noise_exit_pct.toFixed(1)}` : "–"}</td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h3>All saved runs</h3>
      <div className="table-wrap">
        <table className="score compact runs">
          <thead>
            <tr><th>Compare</th><th>Layout</th><th>Created</th><th>Seeds</th><th>γ eff.</th><th>Baffles</th><th>Until</th><th /></tr>
          </thead>
          <tbody>
            {runs.map((r) => (
              <tr key={r.run_id}>
                <td>
                  <input type="checkbox" checked={picked.includes(r.run_id)} aria-label={`compare ${r.run_id}`}
                    onChange={(e) => setPicked(e.target.checked ? [...picked, r.run_id] : picked.filter((x) => x !== r.run_id))} />
                </td>
                <td>{r.layout_name}</td>
                <td>{new Date(r.created_at).toLocaleString()}</td>
                <td>{r.n_seeds}</td>
                <td>{r.params?.gamma_effective}</td>
                <td>{r.params?.ceiling_baffles ? "yes" : "no"}</td>
                <td>{minToClock(r.params?.end_minute ?? 390)}</td>
                <td className="actions">
                  <button className="small-btn" onClick={() => onOpen(r.run_id)}>Open</button>
                  {r.telemetry_file && <a className="small-btn" href={api.telemetryUrl(r.run_id)}>Telemetry</a>}
                  <button className="small-btn danger" onClick={async () => {
                    if (!(await dialog.confirm({ title: "Delete this run?", body: "Its results, playback and telemetry are deleted. This cannot be undone.", ok: "Delete", danger: true }))) return;
                    try { await api.deleteRun(r.run_id); } catch (e: any) { setError(`Could not delete the run: ${e.message}`); }
                    refresh();
                  }}>Delete</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

import { Fragment, useEffect, useMemo, useState } from "react";
import { api } from "../api";
import type { RunSummary } from "../types";
import { KPI_DEFS, minToClock, pairedDiff, type KpiDef } from "../util";
import TradeoffChart from "./TradeoffChart";
import { useDialog } from "./Dialog";

interface Props {
  runs: RunSummary[];
  refresh: () => void;
  onOpen: (id: string) => void;
}

function fmt(v: number | null | undefined, d: number) {
  return v == null ? "–" : v.toFixed(d);
}

/** The column that is really best: its lead over every other column must be more than chance (day by day where the
 *  runs share their days, else by their two intervals). null when nobody is clearly ahead. */
function bestIndex(cols: RunSummary[], k: KpiDef): number | null {
  if (k.better === "none" || cols.length < 2) return null;
  const sign = k.better === "low" ? -1 : 1;
  const st = cols.map((r) => r.kpis[k.key]);
  let b = -1;
  st.forEach((v, i) => { if (v?.mean != null && (b < 0 || sign * v.mean > sign * st[b].mean!)) b = i; });
  if (b < 0) return null;
  for (let i = 0; i < cols.length; i++) {
    if (i === b || st[i]?.mean == null) continue;
    const pd = pairedDiff(cols[b], cols[i], k.key);
    const real = pd ? pd.sig : Math.abs(st[b].mean! - st[i].mean!) > Math.hypot(st[b].ci95 ?? 0, st[i].ci95 ?? 0) + 1e-9;
    if (!real) return null;
  }
  return b;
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
  // runs ticked for deleting (separate from the ones compared above)
  const [marked, setMarked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  useEffect(() => setMarked((m) => new Set([...m].filter((id) => runs.some((r) => r.run_id === id)))), [runs]);
  const allMarked = runs.length > 0 && marked.size === runs.length;
  const toggleMark = (id: string, on: boolean) => setMarked((m) => { const n = new Set(m); if (on) n.add(id); else n.delete(id); return n; });
  const deleteMarked = async () => {
    const ids = [...marked];
    if (!ids.length) return;
    if (!(await dialog.confirm({
      title: ids.length === 1 ? "Delete 1 run?" : `Delete ${ids.length} runs?`,
      body: "Their results, playback and telemetry are deleted. This cannot be undone.", ok: "Delete", danger: true,
    }))) return;
    setBusy(true);
    try { await api.deleteRuns(ids); setMarked(new Set()); } catch (e: any) { setError(`Could not delete the runs: ${e.message}`); }
    setBusy(false);
    refresh();
  };
  useEffect(() => setPicked((p) => (p.length && p.every((id) => runs.some((r) => r.run_id === id)) ? p : latestPerLayout)), [runs, latestPerLayout]);

  const cols = picked.map((id) => runs.find((r) => r.run_id === id)).filter(Boolean) as RunSummary[];
  // only the rows that say something about these layouts (no "hot meals: 0" for a hub without food), by question
  const groups = useMemo(() => {
    const out = new Map<string, KpiDef[]>();
    for (const k of KPI_DEFS)
      if (cols.some((r) => r.kpis[k.key]?.mean)) out.set(k.group, [...(out.get(k.group) ?? []), k]);
    return [...out];
  }, [cols]);
  const label = (r: RunSummary) =>
    `${r.layout_name}${r.params?.ceiling_baffles ? " + baffles" : ""} · γ ${r.params?.gamma_effective ?? "?"}`;

  if (!runs.length) return <div className="empty">No runs yet. Run a simulation on each layout, then compare them here.</div>;

  return (
    <div className="scorecard">
      {error && <div className="issue error" role="alert">{error}</div>}
      <div className="row between">
        <h3>Compare layouts</h3>
        <span className="muted small">Average ± 95 % interval over the simulated days. Coloured: the difference to the first column, compared day by day. “best” only when the lead over all others is more than chance.</span>
      </div>
      <TradeoffChart runs={cols} label={label} />
      <div className="table-wrap">
        <table className="score">
          <thead>
            <tr>
              <th>Number</th>
              {cols.map((r, i) => (
                <th key={r.run_id}>
                  <div>{i + 1} · {label(r)}</div>
                  {i === 0 ? <span className="muted small">compared against this one</span>
                    : <button className="small-btn" onClick={() => setPicked([r.run_id, ...picked.filter((x) => x !== r.run_id)])}>Compare against this</button>}
                  <div className="muted small">{new Date(r.created_at).toLocaleString()} · {r.n_seeds} seeds</div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {groups.map(([group, defs]) => (
              <Fragment key={group}>
                <tr className="group-row"><th colSpan={cols.length + 1} scope="colgroup">{group}</th></tr>
                {defs.map((k) => {
                  const vals = cols.map((r) => r.kpis[k.key]?.mean ?? null);
                  const valid = vals.filter((v): v is number => v != null);
                  const best = bestIndex(cols, k);
                  const maxAbs = Math.max(1e-9, ...valid.map(Math.abs));
                  return (
                    <tr key={k.key}>
                      <td>
                        {k.label}
                        <span className="muted small"> {k.unit}{k.better === "none" ? "" : k.better === "low" ? " ↓ better" : " ↑ better"}</span>
                      </td>
                      {cols.map((r, i) => {
                        const st = r.kpis[k.key], v = vals[i];
                        const pd = i > 0 ? pairedDiff(r, cols[0], k.key) : null;
                        const good = pd && (k.better === "low" ? pd.mean < 0 : pd.mean > 0);
                        return (
                          <td key={r.run_id} className={best === i ? "best" : ""}>
                            <div className="cell-val">
                              {fmt(v, k.digits)}{v != null && k.unit ? ` ${k.unit}` : ""}
                              {st?.ci95 ? <span className="muted small"> ± {fmt(st.ci95, k.digits)}</span> : null}
                              {best === i && <span className="best-tag">best</span>}
                            </div>
                            {pd && (
                              <div className={`paired small ${!pd.sig || k.better === "none" ? "muted" : good ? "sig-good" : "sig-bad"}`}
                                title={`Day by day against the first column: ${pd.sig ? "a real difference" : "within chance"} (95 % interval)`}>
                                {pd.sig ? `${pd.mean >= 0 ? "+" : "−"}${fmt(Math.abs(pd.mean), k.digits)} ± ${fmt(pd.ci, k.digits)}` : "no real difference"}
                              </div>
                            )}
                            <div className="bar"><div style={{ width: `${v == null ? 0 : (100 * Math.abs(v)) / maxAbs}%` }} /></div>
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </Fragment>
            ))}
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

      <div className="row between">
        <h3>All saved runs</h3>
        <div className="row">
          <span className="muted small">{marked.size ? `${marked.size} selected` : "Tick runs to delete several at once"}</span>
          <button className="small-btn danger" disabled={!marked.size || busy} onClick={deleteMarked}>
            {busy ? "Deleting…" : marked.size ? `Delete selected (${marked.size})` : "Delete selected"}
          </button>
        </div>
      </div>
      <div className="table-wrap">
        <table className="score compact runs">
          <thead>
            <tr>
              <th>
                <input type="checkbox" checked={allMarked} aria-label="Select all runs"
                  ref={(el) => { if (el) el.indeterminate = marked.size > 0 && !allMarked; }}
                  onChange={(e) => setMarked(e.target.checked ? new Set(runs.map((r) => r.run_id)) : new Set())} />
              </th>
              <th>Compare</th><th>Layout</th><th>Created</th><th>Seeds</th><th>γ eff.</th><th>Baffles</th><th>Until</th><th />
            </tr>
          </thead>
          <tbody>
            {runs.map((r) => (
              <tr key={r.run_id} className={marked.has(r.run_id) ? "marked" : undefined}>
                <td>
                  <input type="checkbox" checked={marked.has(r.run_id)} aria-label={`select ${r.layout_name} run for deleting`}
                    onChange={(e) => toggleMark(r.run_id, e.target.checked)} />
                </td>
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

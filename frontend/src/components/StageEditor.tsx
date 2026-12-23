import type { Layout, StageEvent } from "../types";
import { clockToMin, minToClock } from "../util";

const DB = { talk: 66, music: 76 };

/** What happens on the stage and when. Only shown when the layout has a stage. */
export function StageBar({ layout, onChange }: { layout: Layout; onChange: (l: Layout) => void }) {
  if (!layout.items.some((it) => it.decor === "stage")) return null;
  const evs = layout.stage_programme ?? [], close = Math.min(720, layout.close_minute ?? 720);
  const put = (next: StageEvent[]) => onChange({ ...layout, stage_programme: [...next].sort((a, b) => a.start_min - b.start_min) });
  const edit = (k: number, p: Partial<StageEvent>) => put(evs.map((e, j) => {
    if (j !== k) return e;
    const n = { ...e, ...p };
    // the length stays when the start moves; an event lasts at least 5 minutes and ends before closing
    if (p.start_min != null) n.end_min = n.start_min + (e.end_min - e.start_min);
    n.start_min = Math.max(0, Math.min(close - 5, n.start_min)); n.end_min = Math.max(n.start_min + 5, Math.min(close, n.end_min));
    return n;
  }));
  const add = (kind: StageEvent["kind"]) => {
    const start = Math.min(close - 45, evs.length ? Math.max(...evs.map((e) => e.end_min)) + 30 : 570);
    put([...evs, { start_min: start, end_min: start + 45, kind, title: kind === "talk" ? "New talk" : "Live music" }]);
  };
  const clash = evs.some((e, k) => k > 0 && e.start_min < evs[k - 1].end_min);
  return (
    <div className="plan-bar event-bar" role="group" aria-label="Stage programme">
      <span className="bar-label">On the stage</span>
      {evs.map((e, k) => (
        <span key={k} className="stage-ev">
          <input type="time" step={300} value={minToClock(e.start_min)} aria-label="Starts at" onChange={(x) => { if (x.target.value) edit(k, { start_min: clockToMin(x.target.value) }); }} />–
          <input type="time" step={300} value={minToClock(e.end_min)} aria-label="Ends at" onChange={(x) => { if (x.target.value) edit(k, { end_min: clockToMin(x.target.value) }); }} />
          <select value={e.kind} aria-label="Kind" onChange={(x) => edit(k, { kind: x.target.value as StageEvent["kind"], noise_db: undefined })}><option value="talk">Talk</option><option value="music">Music</option></select>
          <input type="text" value={e.title} aria-label="Title" onChange={(x) => edit(k, { title: x.target.value })} />
          <label className="row" title="How loud it is 1 m in front of the stage. A talk with a raised voice is about 66 dB, with loudspeakers more."><input type="number" min={40} max={100} value={e.noise_db ?? DB[e.kind]} aria-label="Loudness in dB at 1 m" onChange={(x) => { const v = +x.target.value; if (v >= 40 && v <= 100) edit(k, { noise_db: v }); }} /> dB</label>
          <button className="small-btn danger" aria-label={`Remove ${e.title || e.kind}`} onClick={() => put(evs.filter((_, j) => j !== k))}>×</button>
        </span>
      ))}
      <button className="small-btn" onClick={() => add("talk")}>+ Talk</button>
      <button className="small-btn" onClick={() => add("music")}>+ Music</button>
      <span className="hint">{clash ? "Two events overlap: both are heard, and people listen to the earlier one." : evs.length ? "During these times the seats in front of the stage are the audience; otherwise anyone can sit there." : "Nothing on: the seats in front of the stage are ordinary seats all day."}</span>
    </div>
  );
}

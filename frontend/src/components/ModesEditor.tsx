import type { Mode } from "../types";
import { clockToMin, minToClock, TASK_LABEL, TASKS } from "../util";

interface Props {
  modes: Mode[];
  onChange: (m: Mode[]) => void;
}

/** Time-based multi-use modes: e.g. 2-seat laptop co-creation until 11:00, 4-seat dining afterwards. */
export default function ModesEditor({ modes, onChange }: Props) {
  const set = (i: number, patch: Partial<Mode>) => onChange(modes.map((m, k) => (k === i ? { ...m, ...patch } : m)));
  return (
    <div className="modes">
      {modes.length === 0 && <div className="muted small">No seats (e.g. divider). Add a mode to make it usable.</div>}
      {modes.map((m, i) => (
        <div key={i} className="mode-card">
          <div className="row">
            <input className="grow" value={m.name} onChange={(e) => set(i, { name: e.target.value })} aria-label="Mode name" />
            <button className="icon" title="Remove mode" onClick={() => onChange(modes.filter((_, k) => k !== i))}>✕</button>
          </div>
          <div className="row">
            <label className="small">from</label>
            <input type="time" step={300} value={minToClock(m.active_min[0])}
              onChange={(e) => set(i, { active_min: [clockToMin(e.target.value), m.active_min[1]] })} />
            <label className="small">to</label>
            <input type="time" step={300} value={minToClock(m.active_min[1])}
              onChange={(e) => set(i, { active_min: [m.active_min[0], clockToMin(e.target.value)] })} />
          </div>
          <div className="row">
            <label className="small">seats</label>
            <input type="number" min={0} max={20} value={m.seat_capacity} style={{ width: 56 }}
              onChange={(e) => set(i, { seat_capacity: Math.max(0, parseInt(e.target.value || "0")) })} />
          </div>
          <div className="chips">
            {TASKS.map((t) => (
              <label key={t} className={`chip ${m.allowed_tasks.includes(t) ? "on" : ""}`}>
                <input type="checkbox" checked={m.allowed_tasks.includes(t)}
                  onChange={(e) =>
                    set(i, { allowed_tasks: e.target.checked ? [...m.allowed_tasks, t] : m.allowed_tasks.filter((x) => x !== t) })
                  } />
                {TASK_LABEL[t]}
              </label>
            ))}
          </div>
        </div>
      ))}
      <button className="small-btn" onClick={() => {
        const last = modes[modes.length - 1];
        const start = last ? last.active_min[1] : 0;
        onChange([...modes, { name: `mode_${modes.length + 1}`, active_min: [Math.min(start, 590), 600], seat_capacity: 4, allowed_tasks: ["eat"] }]);
      }}>+ Add time-based mode</button>
    </div>
  );
}

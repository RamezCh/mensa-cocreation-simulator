import { useEffect, useState } from "react";
import type { StaffProfile } from "../types";
import { clone } from "../util";
import { Icon } from "../icons";
import { useUnsavedWarning } from "../hooks";
import { useDialog } from "./Dialog";

interface Props {
  staff: StaffProfile[];
  onSave: (s: StaffProfile[]) => Promise<void>;
  onReset: () => Promise<void>;
}

export default function StaffEditor({ staff, onSave, onReset }: Props) {
  const dialog = useDialog();
  const [draft, setDraft] = useState<StaffProfile[]>(clone(staff));
  const [msg, setMsg] = useState("");
  useEffect(() => setDraft(clone(staff)), [staff]);
  const dirty = JSON.stringify(draft) !== JSON.stringify(staff);
  useUnsavedWarning(dirty);
  const total = draft.reduce((s, x) => s + (x.weight || 0), 0) || 1;
  const set = (i: number, patch: Partial<StaffProfile>) => setDraft(draft.map((x, k) => (k === i ? { ...x, ...patch } : x)));

  return (
    <div className="staff-editor">
      <div className="row between">
        <h3>Cashier staff {dirty && <span className="badge warn">unsaved changes</span>}</h3>
        <div className="row">
          {msg && <span className="ok small">{msg}</span>}
          <button onClick={async () => {
            if (await dialog.confirm({ title: "Reset cashier staff?", body: "The cashier profiles go back to the built-in defaults.", ok: "Reset", danger: true })) { await onReset(); setMsg("Reset"); }
          }}>Reset to defaults</button>
          <button className="primary" disabled={!dirty} onClick={async () => {
            try { await onSave(draft); setMsg("Saved"); } catch (e: any) { setMsg(e.message); }
          }}>Save staff</button>
        </div>
      </div>
      <p className="muted small">
        Every simulated day, each cashier lane is staffed by one of these profiles, picked by <b>share</b> (or pin a profile to a lane in the
        lane's settings). <b>Speed</b> multiplies the lane's service time: 0.75 = fast, 1.3 = slow.
      </p>
      <table className="score compact staff-table">
        <thead><tr><th>Profile</th><th>Speed (× time)</th><th>Share of days</th><th /></tr></thead>
        <tbody>
          {draft.map((sp, i) => (
            <tr key={i}>
              <td><input value={sp.name} onChange={(e) => set(i, { name: e.target.value })} aria-label="Profile name" /></td>
              <td><input type="number" step={0.05} min={0.3} max={3} value={sp.time_factor} onChange={(e) => set(i, { time_factor: +e.target.value })} aria-label="Speed" /></td>
              <td><input type="number" step={0.05} min={0} value={sp.weight} onChange={(e) => set(i, { weight: +e.target.value })} aria-label="Share" />
                <span className="muted small"> {Math.round((100 * (sp.weight || 0)) / total)}%</span></td>
              <td><button className="icon" title="Remove" onClick={() => setDraft(draft.filter((_, k) => k !== i))} disabled={draft.length <= 1}><Icon name="close" size={14} /></button></td>
            </tr>
          ))}
        </tbody>
      </table>
      <button onClick={() => {
        let k = draft.length + 1;
        while (draft.some((d) => d.staff_id === `CASHIER_${k}`)) k++;
        setDraft([...draft, { staff_id: `CASHIER_${k}`, name: "New cashier", time_factor: 1, weight: 0.1 }]);
      }}>+ Add cashier profile</button>
    </div>
  );
}

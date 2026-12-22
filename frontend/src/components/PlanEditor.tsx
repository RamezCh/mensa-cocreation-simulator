import type { Layout, Placement, PlanSlot, Selection } from "../types";
import { clockToMin, minToClock } from "../util";
import { describeChanges, isModule, setPlacement, slotView, sortSlots, storageSummary } from "../furniturePlan";

/** Strip a trailing "(08:00)" the shipped labels carry; the bar shows the time itself. */
const short = (s: string) => s.replace(/\s*\(\d\d:\d\d\)$/, "");

interface BarProps {
  layout: Layout;
  slot: number | null;
  onSlot: (k: number | null) => void;
  onChange: (l: Layout) => void;
}

/**
 * The furniture plan by time of day, above the Architect canvas: "Layout" is the furniture as drawn; each time slot
 * lists what staff move, store, lay down or stand up from its start. Pick a slot to see and edit it on the plan:
 * dragging or turning a piece then changes only that slot.
 */
export function PlanBar({ layout, slot, onSlot, onChange }: BarProps) {
  const slots = layout.schedule ?? [];
  const close = layout.close_minute ?? 600;
  const put = (next: PlanSlot[], keep?: PlanSlot) => {
    const sorted = sortSlots(next);
    onChange({ ...layout, schedule: sorted.length ? sorted : undefined });
    onSlot(keep ? sorted.indexOf(keep) : null);
  };
  const add = () => {
    const cur = slot != null ? slots[slot] : null;
    const start = Math.min(close - 30, (slots.length ? Math.max(...slots.map((s) => s.start_min)) : -60) + 60);
    if (slots.some((s) => s.start_min === start)) return;
    // a new slot starts as a copy of the one shown, so only the differences need moving
    const s: PlanSlot = { start_min: Math.max(0, start), label: "New time slot", placements: cur ? structuredClone(cur.placements) : {} };
    put([...slots, s], s);
  };
  const cur = slot != null ? slots[slot] : null;
  const edit = (p: Partial<PlanSlot>) => {
    if (!cur) return;
    const n = { ...cur, ...p };
    put(slots.map((s) => (s === cur ? n : s)), n);
  };
  return (
    <div className="plan-bar" role="toolbar" aria-label="Furniture plan by time of day">
      <span className="bar-label">Furniture plan</span>
      <div className="seg" role="radiogroup" aria-label="Show the furniture at">
        <button role="radio" aria-checked={slot == null} className={slot == null ? "on" : ""} onClick={() => onSlot(null)}
          title="The furniture as drawn: what a time slot does not change stays like this">Layout</button>
        {slots.map((s, k) => (
          <button key={k} role="radio" aria-checked={slot === k} className={slot === k ? "on" : ""} onClick={() => onSlot(k)}
            title={s.note || s.label}>{minToClock(s.start_min)} {short(s.label).slice(0, 26)}</button>
        ))}
      </div>
      <button className="small-btn" onClick={add} title="Add a time slot from which staff arrange the furniture differently">+ Time slot</button>
      {cur ? (
        <>
          <label className="row" title="From this time on (staff rearrange then)">
            <span>from</span>
            <input type="time" value={minToClock(cur.start_min)} min="08:00" max={minToClock(close - 1)}
              onChange={(e) => { const m = clockToMin(e.target.value); if (Number.isFinite(m) && m >= 0 && m < close) edit({ start_min: m }); }} />
          </label>
          <input type="text" value={cur.label} aria-label="Name of the time slot" onChange={(e) => edit({ label: e.target.value })} />
          <button className="small-btn danger" onClick={() => put(slots.filter((s) => s !== cur))}>Delete slot</button>
          <span className="hint">Drag or turn furniture to place it for this time slot; select a piece to store it or change its form.</span>
        </>
      ) : (
        <span className="hint">{slots.length ? "Pick a time slot to see and edit it." : "Add a time slot to rearrange the furniture over the day (moved into the storage room, laid down, stood up)."}</span>
      )}
    </div>
  );
}

interface PanelProps {
  layout: Layout;
  slot: number;
  selection: Selection;
  onChange: (l: Layout) => void;
}

/** In a time slot: what the selected piece does then (stored, form, place), and what the slot changes overall. */
export function PlanPanel({ layout, slot, selection, onChange }: PanelProps) {
  const s = layout.schedule?.[slot];
  if (!s) return null;
  const view = slotView(layout, slot);
  const prevItems = slot > 0 ? slotView(layout, slot - 1).items : layout.items;
  const changes = describeChanges(prevItems, view.items);
  const store = storageSummary(view.items).text;
  const it = selection?.kind === "item" ? layout.items.find((i) => i.id === selection.id) : undefined;
  const pl = it ? s.placements[it.id] : undefined;
  const set = (p: Placement | null) => { if (it) onChange(setPlacement(layout, slot, it.id, p)); };
  const vit = it ? view.items.find((i) => i.id === it.id) : undefined;
  return (
    <div className="plan-panel">
      <h4>{minToClock(s.start_min)} · {short(s.label)}</h4>
      <label>
        <span>Note (shown in the live view)</span>
        <textarea rows={2} value={s.note ?? ""} onChange={(e) => onChange({ ...layout, schedule: layout.schedule!.map((x, k) => (k === slot ? { ...x, note: e.target.value } : x)) })} />
      </label>
      {it && vit ? (
        <>
          <div className="row"><b>{it.label || it.id}</b><span className="muted">{pl ? "changed in this slot" : "as in the layout"}</span></div>
          <div className="row">
            <label className="check">
              <input type="checkbox" checked={!!pl?.stored} onChange={(e) => set({ ...pl, stored: e.target.checked || undefined })} />
              In the storage room (no seats; drag it there, it still takes up the floor where it stands)
            </label>
          </div>
          {(isModule(it) || it.decor === "modular_table") && !pl?.stored && (
            <div className="row">
              <span>Modular chair:</span>
              <div className="seg">
                <button className={vit.decor === "modular_chair" ? "on" : ""} onClick={() => set({ ...pl, form: "chair" })}>Chair</button>
                <button className={vit.decor === "modular_table" ? "on" : ""} onClick={() => set({ ...pl, form: "table" })}>Laid down as a table</button>
              </div>
            </div>
          )}
          <div className="row">
            <button className="small-btn" disabled={!pl} onClick={() => set(null)}>Same as in the layout</button>
          </div>
        </>
      ) : (
        <div className="muted">Select a piece of furniture to store it, lay it down or stand it up in this time slot.</div>
      )}
      <h4>At {minToClock(s.start_min)} staff</h4>
      {changes.length ? <ul>{changes.map((c) => <li key={c}>{c}</li>)}</ul> : <div className="muted">change nothing yet.</div>}
      <div><b>In the storage room:</b> {store.length ? store.join(", ") : "nothing"}</div>
    </div>
  );
}

import { useMemo, useState } from "react";
import type { FurniturePreset, ItemProperties, Mode } from "../types";
import { Icon } from "../icons";
import { GROUPS, LIB_MIME, type Glyph, type GroupId, type LibEntry } from "../library";
import ModesEditor from "./ModesEditor";

interface Props {
  entries: LibEntry[];
  onPlace: (e: LibEntry) => void;
  onSaveCustom: (p: FurniturePreset) => void;
  onDeleteCustom: (presetId: string) => void;
}

const OPEN_KEY = "mensa.library.open.v1";

/** Small plan symbol for a library entry (top view, like on the plan). */
export function GlyphView({ g }: { g: Glyph }) {
  const W = 44, H = 32;
  const ink = "#3d434b";
  let body: JSX.Element;
  switch (g.kind) {
    case "rect": {
      const s = Math.min((g.seats && !g.tall ? 26 : 34) / g.w, (g.seats && !g.tall ? 13 : 20) / g.d, 20);
      const w = g.w * s, d = g.d * s;
      const chairs = g.seats && !g.tall ? Math.min(4, Math.ceil(g.seats / 2)) : 0;
      body = (
        <g>
          {Array.from({ length: chairs }, (_, k) => {
            const x = W / 2 - w / 2 + (w * (k + 0.5)) / chairs;
            return <g key={k}><rect x={x - 2.2} y={H / 2 - d / 2 - 5} width={4.4} height={3.4} rx={1} fill="#c9c3ba" />
              <rect x={x - 2.2} y={H / 2 + d / 2 + 1.6} width={4.4} height={3.4} rx={1} fill="#c9c3ba" /></g>;
          })}
          <rect x={W / 2 - w / 2} y={H / 2 - d / 2} width={w} height={d} rx={1.5} fill={g.tone ?? (g.tall ? "#59616b" : "#fff")} stroke={ink} strokeWidth={1} />
        </g>
      );
      break;
    }
    case "circle": {
      const r = Math.min(10, g.w * 7);
      const n = Math.min(6, g.seats ?? 0);
      body = (
        <g>
          {Array.from({ length: n }, (_, k) => {
            const a = (2 * Math.PI * k) / n - Math.PI / 2;
            return <circle key={k} cx={W / 2 + Math.cos(a) * (r + 3.5)} cy={H / 2 + Math.sin(a) * (r + 3.5)} r={2} fill="#c9c3ba" />;
          })}
          <circle cx={W / 2} cy={H / 2} r={r} fill={g.tone ?? "#fff"} stroke={ink} strokeWidth={1} />
        </g>
      );
      break;
    }
    case "door":
      body = (
        <g stroke={ink} strokeWidth={1.2} fill="none">
          <path d="M6 24H16M28 24H38" strokeWidth={2.4} />
          <path d="M16 24V10" />
          <path d="M16 10A14 14 0 0 1 28 24" strokeDasharray="2 2" />
          {g.tag && <text x={W - 4} y={10} fontSize={7} fill={ink} stroke="none" fontWeight={650} textAnchor="end">{g.tag === "in" ? "IN" : "OUT"}</text>}
        </g>
      );
      break;
    case "stairs":
      body = (
        <g stroke={ink} strokeWidth={1} fill="#fff">
          <rect x={12} y={4} width={20} height={24} />
          {[8, 12, 16, 20, 24].map((y) => <line key={y} x1={12} x2={32} y1={y} y2={y} />)}
          <path d={g.tag === "out" ? "M22 8v14m-3-3l3 3 3-3" : "M22 24V10m-3 3l3-3 3 3"} strokeWidth={1.3} fill="none" />
        </g>
      );
      break;
    case "spiral":
      body = (
        <g stroke={ink} strokeWidth={1} fill="#fff">
          <circle cx={W / 2} cy={H / 2} r={12} />
          {Array.from({ length: 10 }, (_, k) => {
            const a = (k * Math.PI) / 5;
            return <line key={k} x1={W / 2 + Math.cos(a) * 3} y1={H / 2 + Math.sin(a) * 3} x2={W / 2 + Math.cos(a) * 12} y2={H / 2 + Math.sin(a) * 12} />;
          })}
          <circle cx={W / 2} cy={H / 2} r={3} fill={ink} />
        </g>
      );
      break;
    case "lift":
      body = (
        <g stroke={ink} strokeWidth={1} fill="#fff">
          <rect x={12} y={5} width={20} height={22} />
          <line x1={22} x2={22} y1={5} y2={27} />
          <path d="M16 13l2-3 2 3M24 19l2 3 2-3" fill="none" />
        </g>
      );
      break;
    case "window":
      body = <g><line x1={5} x2={39} y1={16} y2={16} stroke={ink} strokeWidth={4} /><line x1={9} x2={35} y1={16} y2={16} stroke="#8fc1ea" strokeWidth={2} /></g>;
      break;
    case "column":
      body = <circle cx={W / 2} cy={H / 2} r={6} fill="#9aa1a9" stroke={ink} strokeWidth={1} />;
      break;
    case "outlet":
      body = <g><circle cx={W / 2} cy={H / 2} r={6.5} fill="#fff" stroke={ink} strokeWidth={1} /><line x1={20} x2={20} y1={14} y2={18} stroke={ink} strokeWidth={1.4} /><line x1={24} x2={24} y1={14} y2={18} stroke={ink} strokeWidth={1.4} /></g>;
      break;
    case "area":
      body = g.round
        ? <ellipse cx={W / 2} cy={H / 2} rx={11} ry={11} fill={g.solid ? "#cfdcc6" : "none"} stroke={g.tone} strokeWidth={1.2} strokeDasharray={g.dashed ? "3 2" : undefined} />
        : <rect x={7} y={7} width={30} height={18} rx={g.dashed ? 4 : 1.5} fill={g.solid ? "#d9d5cf" : `${g.tone}22`} stroke={g.tone} strokeWidth={1.2} strokeDasharray={g.dashed ? "3 2" : undefined} />;
      break;
    case "wall":
      body = <path d="M6 22 H24 V9 H38" fill="none" stroke={ink} strokeWidth={3} strokeLinejoin="miter" />;
      break;
    case "curtain": {
      const d = Array.from({ length: 33 }, (_, k) => `${6 + k} ${16 + 2.6 * Math.sin((k / 32) * Math.PI * 6)}`).join(" L ");
      body = <path d={`M ${d}`} fill="none" stroke={ink} strokeWidth={1.2} strokeLinecap="round" />;
      break;
    }
    case "service":
      body = g.lane
        ? <g stroke={ink} strokeWidth={1}><rect x={16} y={3} width={12} height={26} fill="#fff" /><rect x={16} y={3} width={12} height={6} fill="#d6e6cc" /><rect x={16} y={23} width={12} height={6} fill={g.tone} /></g>
        : <rect x={8} y={10} width={28} height={12} rx={1.5} fill={g.tone} stroke={ink} strokeWidth={1} />;
      break;
  }
  return <svg className="glyph" width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden>{body}</svg>;
}

const emptyProps: ItemProperties = {
  is_moveable: true, has_power: false, has_writable_surface: false, is_call_pod: false, acoustic_loss_db: 0, circular_repo_item: false, daisy_chain: false,
};

function CustomForm({ onSave, onCancel }: { onSave: (p: FurniturePreset) => void; onCancel: () => void }) {
  const [label, setLabel] = useState("Custom table");
  const [dims, setDims] = useState({ width: 1.6, depth: 0.8, height: 0.75 });
  const [round, setRound] = useState(false);
  const [props, setProps] = useState<ItemProperties>({ ...emptyProps });
  const [modes, setModes] = useState<Mode[]>([{ name: "all_day", active_min: [0, 600], seat_capacity: 4, allowed_tasks: ["eat", "socialize"] }]);
  const flag = (k: keyof ItemProperties, text: string) => (
    <label className="check"><input type="checkbox" checked={!!props[k]} onChange={(e) => setProps({ ...props, [k]: e.target.checked })} /> {text}</label>
  );
  return (
    <div className="lib-form">
      <div className="lib-form-head">
        <b>New item</b>
        <button className="icon-btn" onClick={onCancel} aria-label="Close"><Icon name="close" /></button>
      </div>
      <label>Name<input value={label} onChange={(e) => setLabel(e.target.value)} /></label>
      <div className="row3">
        {(["width", "depth", "height"] as const).map((k) => (
          <label key={k}>{k[0].toUpperCase() + k.slice(1)} (m)
            <input type="number" step={0.05} min={0.1} value={dims[k]} onChange={(e) => setDims({ ...dims, [k]: Math.max(0.05, parseFloat(e.target.value || "0")) })} />
          </label>
        ))}
      </div>
      <div className="checks">
        <label className="check"><input type="checkbox" checked={round} onChange={(e) => setRound(e.target.checked)} /> Round</label>
        {flag("has_power", "Power")}
        {flag("has_writable_surface", "Writable surface")}
        {flag("is_call_pod", "Call pod")}
        {flag("joinable", "Joinable")}
        {flag("circular_repo_item", "Circular")}
      </div>
      <label>Sound shielding (dB, counts from 1.4 m height)
        <input type="number" step={1} min={0} max={40} value={props.acoustic_loss_db} onChange={(e) => setProps({ ...props, acoustic_loss_db: parseFloat(e.target.value || "0") })} />
      </label>
      <div className="lib-sub">Use over the day</div>
      <ModesEditor modes={modes} onChange={setModes} />
      <button className="btn primary wide" onClick={() => onSave({
        preset_id: `custom_${label.toLowerCase().replace(/[^a-z0-9]+/g, "_")}_${Date.now().toString(36)}`,
        label, ...(round ? { shape: "circle" as const } : {}), dimensions_m: { ...dims }, properties: { ...props }, modes: modes.map((m) => ({ ...m })),
      })}>Add to library</button>
    </div>
  );
}

export default function Library(p: Props) {
  const [q, setQ] = useState("");
  const [creating, setCreating] = useState(false);
  const [open, setOpen] = useState<Record<string, boolean>>(() => {
    try { return JSON.parse(localStorage.getItem(OPEN_KEY) || "null") ?? { access: true, furniture: true, acoustics: true }; } catch { return {}; }
  });
  const toggle = (g: GroupId) => {
    const n = { ...open, [g]: !open[g] };
    setOpen(n);
    try { localStorage.setItem(OPEN_KEY, JSON.stringify(n)); } catch { /* ignore */ }
  };
  const query = q.trim().toLowerCase();
  const byGroup = useMemo(() => {
    const m = new Map<GroupId, LibEntry[]>();
    for (const e of p.entries) {
      if (query && !`${e.label} ${e.meta} ${e.keywords ?? ""}`.toLowerCase().includes(query)) continue;
      m.set(e.group, [...(m.get(e.group) ?? []), e]);
    }
    return m;
  }, [p.entries, query]);

  if (creating)
    return <div className="library"><CustomForm onCancel={() => setCreating(false)} onSave={(x) => { p.onSaveCustom(x); setCreating(false); }} /></div>;

  return (
    <div className="library">
      <div className="lib-search">
        <Icon name="search" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search elements" aria-label="Search elements" />
        {q && <button className="icon-btn" onClick={() => setQ("")} aria-label="Clear search"><Icon name="close" size={14} /></button>}
      </div>
      <div className="lib-scroll">
        {GROUPS.map((g) => {
          const list = byGroup.get(g.id) ?? [];
          if (!list.length && g.id !== "custom") return null;
          if (!list.length && query) return null;
          const isOpen = query ? true : !!open[g.id];
          return (
            <section key={g.id} className="lib-group">
              <button className="lib-group-head" onClick={() => toggle(g.id)} aria-expanded={isOpen}>
                <Icon name={isOpen ? "chevronDown" : "chevronRight"} size={14} />
                <span>{g.label}</span>
                <span className="lib-count">{list.length}</span>
              </button>
              {isOpen && (
                <div className="lib-list">
                  {list.map((e) => (
                    <div key={e.id} className="lib-entry" draggable role="button" tabIndex={0}
                      title="Drag onto the plan, or click to place it in the middle of the view"
                      onDragStart={(ev) => { ev.dataTransfer.setData(LIB_MIME, e.id); ev.dataTransfer.setData("text/plain", e.label); ev.dataTransfer.effectAllowed = "copy"; }}
                      onClick={() => p.onPlace(e)}
                      onKeyDown={(ev) => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); p.onPlace(e); } }}>
                      <GlyphView g={e.glyph} />
                      <span className="lib-text">
                        <span className="lib-name">{e.label}</span>
                        <span className="lib-meta">{e.meta}</span>
                      </span>
                      {e.removable && (
                        <button className="icon-btn lib-del" aria-label={`Remove ${e.label} from the library`}
                          onClick={(ev) => { ev.stopPropagation(); p.onDeleteCustom(e.id.replace(/^preset:/, "")); }}>
                          <Icon name="trash" size={14} />
                        </button>
                      )}
                    </div>
                  ))}
                  {g.id === "custom" && (
                    <button className="lib-new" onClick={() => setCreating(true)}><Icon name="plus" size={14} /> New item</button>
                  )}
                </div>
              )}
            </section>
          );
        })}
        {query && byGroup.size === 0 && <p className="lib-empty">Nothing matches “{q}”.</p>}
      </div>
    </div>
  );
}

import { useEffect, useState } from "react";
import type { Feature, Item, Layout, Room, RoomTemplate, Selection, Validation, Vec } from "../types";
import { clockToMin, clone, dirLabel, minToClock, QUEUE_FEATURES, seatingStyle, STATION_KINDS, STATION_LABEL } from "../util";
import { featureOutline, smoothPoints, isOpen, polyLength, getOutline, maxCornerRadius, outlinePolygon, indoorPolygon, polyArea, polyPerimeter, roomOutline, setOutline,
  setUniformRadius, withFeatureOutline, withRoomOutline, type Outline } from "../shapes";
import { AREA_TONES, FINISHES } from "../library";
import { Icon } from "../icons";
import type { Tool } from "./Floorplan";
import ModesEditor from "./ModesEditor";
import { useDialog } from "./Dialog";

interface Props {
  layout: Layout;
  selection: Selection;
  validation: Validation | null;
  templates: RoomTemplate[];
  onChange: (l: Layout) => void;
  onSelect: (s: Selection) => void;
  itemMetrics?: Record<string, number | null>;
  onTool?: (t: Tool) => void;
}

function Head({ title, sub, onDelete, deleteLabel = "Delete" }: { title: string; sub?: string; onDelete?: () => void; deleteLabel?: string }) {
  return (
    <div className="insp-head">
      <div>
        <div className="insp-title">{title}</div>
        {sub && <div className="insp-sub">{sub}</div>}
      </div>
      {onDelete && <button className="icon-btn danger" onClick={onDelete} title={deleteLabel} aria-label={deleteLabel}><Icon name="trash" /></button>}
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return <section className="insp-section"><div className="insp-section-title">{title}</div>{children}</section>;
}

/** Corner rounding with a slider and an exact number. */
function Radius({ value, max, onChange, label = "Corner radius (m)" }: { value: number; max: number; onChange: (v: number) => void; label?: string }) {
  const top = Math.max(0.05, Math.floor(max * 100) / 100);
  return (
    <label className="num">
      <span>{label}</span>
      <div className="slider-row">
        <input type="range" min={0} max={top} step={0.05} value={Math.min(value, top)} onChange={(e) => onChange(Math.min(top, parseFloat(e.target.value)))} />
        <input type="number" min={0} max={top} step={0.05} value={Math.round(Math.min(value, top) * 100) / 100}
          onChange={(e) => onChange(Math.min(top, Math.max(0, parseFloat(e.target.value) || 0)))} />
      </div>
    </label>
  );
}

const fmt = (v: number, d = 1) => v.toLocaleString("en-GB", { maximumFractionDigits: d, minimumFractionDigits: d });

function Num({ label, value, step = 0.1, min, max, onChange, disabled }: {
  label: string; value: number; step?: number; min?: number; max?: number; onChange: (v: number) => void; disabled?: boolean;
}) {
  const [txt, setTxt] = useState(String(value));
  useEffect(() => setTxt(String(value)), [value]);
  return (
    <label className="num">
      <span>{label}</span>
      <input type="number" value={txt} step={step} min={min} max={max} disabled={disabled}
        onChange={(e) => {
          setTxt(e.target.value);
          const v = parseFloat(e.target.value);
          if (!Number.isNaN(v)) onChange(v);
        }} />
    </label>
  );
}

function ItemInspector({ item, update, remove, metrics, issues }: {
  item: Item; update: (i: Item) => void; remove: () => void; metrics?: Record<string, number | null>; issues: string[];
}) {
  const pr = item.properties;
  const setP = (k: keyof Item["properties"], v: any) => update({ ...item, properties: { ...pr, [k]: v } });
  return (
    <div className="inspector">
      <Head title={item.label || item.id} sub={`Furniture · ${item.id}`} onDelete={remove} />
      {issues.map((m, i) => <div key={i} className="issue error small">{m}</div>)}
      <label>Label<input value={item.label} onChange={(e) => update({ ...item, label: e.target.value })} /></label>
      <label>Seating
        <select value={item.seating ?? ""} onChange={(e) => update({ ...item, seating: (e.target.value || undefined) as Item["seating"] })}>
          <option value="">automatic (from the name: {seatingStyle({ ...item, seating: undefined })})</option>
          <option value="chairs">table with chairs around it</option>
          <option value="benches">table with benches on its long sides</option>
          <option value="stools">high table with stools</option>
          <option value="none">people sit on it (sofa, armchair, bench, pod)</option>
        </select>
      </label>
      {seatingStyle(item) === "chairs" && item.shape !== "circle" && (
        <label className="check">
          <input type="checkbox" checked={!!item.chairs_one_side}
            onChange={(e) => update({ ...item, chairs_one_side: e.target.checked || undefined })} />
          All chairs on one side (turn the table 180° for the other side)
        </label>
      )}
      <div className="grid2">
        <Num label="x (m)" value={item.x_m} step={0.5} onChange={(v) => update({ ...item, x_m: v })} />
        <Num label="y (m)" value={item.y_m} step={0.5} onChange={(v) => update({ ...item, y_m: v })} />
        <Num label="rotation °" value={item.rotation_deg} step={15} onChange={(v) => update({ ...item, rotation_deg: ((v % 360) + 360) % 360 })} />
        <span />
        <Num label="width (m)" value={item.dimensions_m.width} step={0.05} min={0.05}
          onChange={(v) => v > 0 && update({ ...item, dimensions_m: { ...item.dimensions_m, width: v } })} />
        <Num label="depth (m)" value={item.dimensions_m.depth} step={0.05} min={0.05}
          onChange={(v) => v > 0 && update({ ...item, dimensions_m: { ...item.dimensions_m, depth: v } })} />
        <Num label="height (m)" value={item.dimensions_m.height} step={0.05} min={0.05}
          onChange={(v) => v > 0 && update({ ...item, dimensions_m: { ...item.dimensions_m, height: v } })} />
        <Num label="acoustic loss dB" value={pr.acoustic_loss_db} step={1} min={0} onChange={(v) => setP("acoustic_loss_db", v)} />
      </div>
      {item.dimensions_m.height < 1.4 && pr.acoustic_loss_db > 0 && (
        <div className="muted small">Shielding only applies to objects ≥ 1.4 m tall.</div>
      )}
      <div className="checks">
        {([
          ["has_power", "Power"],
          ["daisy_chain", "Daisy-chain power"],
          ["joinable", "Joinable (groups push touching tables together)"],
          ["has_writable_surface", "Writable surface"],
          ["is_call_pod", "Call pod (enclosure)"],
          ["circular_repo_item", "Circular repository item"],
          ["is_moveable", "Moveable"],
        ] as const).map(([k, t]) => (
          <label key={k} className="check">
            <input type="checkbox" checked={!!pr[k]} onChange={(e) => setP(k, e.target.checked)} /> {t}
          </label>
        ))}
      </div>
      <Section title="Use over the day">
        <ModesEditor modes={item.modes} onChange={(m) => update({ ...item, modes: m })} />
      </Section>
      {metrics && (
        <>
          <h4>Last simulation (mean of seeds)</h4>
          <table className="kv">
            <tbody>
              {Object.entries(metrics).map(([k, v]) => (
                <tr key={k}><td>{k.replace(/_/g, " ")}</td><td>{v ?? "–"}</td></tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}

function DirPad({ value, label, autoTitle, onSet }: {
  value?: number | null; label: string; autoTitle: string; onSet: (v: number | null) => void;
}) {
  const b = (deg: number, sym: string, title: string) => (
    <button className={value === deg ? "on" : ""} title={title} onClick={() => onSet(deg)}>{sym}</button>
  );
  return (
    <div className="dir-pad" role="group" aria-label={label}>
      <span />
      {b(270, "↑", "Up")}
      <span />
      {b(180, "←", "Left")}
      <button className={value == null ? "on" : ""} title={autoTitle} onClick={() => onSet(null)} style={{ fontSize: 11 }}>auto</button>
      {b(0, "→", "Right")}
      <span />
      {b(90, "↓", "Down")}
      <span />
    </div>
  );
}

const FEATURE_NAME: Record<string, string> = {
  window_wall: "Window wall", entry_door: "Door", food_counter: "Food counter", power_outlet: "Power outlet", column: "Column",
  food_line: "Food line", cashier_lane: "Cashier lane", tray_station: "Tray cart", dish_return: "Dish return", stairs: "Stairs",
  zone: "Area", station: "Self-service station", elevator: "Elevator", curtain: "Curtain", wall: "Wall",
};

function FeatureInspector({ f, update, remove }: { f: Feature; update: (f: Feature) => void; remove: () => void }) {
  const n = (k: keyof Feature, label: string, step = 0.5) => (
    <Num key={k} label={label} value={(f[k] as number) ?? 0} step={step} onChange={(v) => update({ ...f, [k]: v })} />
  );
  return (
    <div className="inspector">
      <Head title={f.label || FEATURE_NAME[f.type] || f.type} sub={`${FEATURE_NAME[f.type] ?? f.type} · ${f.id}`} onDelete={remove} />
      {["food_line", "cashier_lane", "dish_return", "stairs", "tray_station", "station", "elevator", "entry_door"].includes(f.type) && (
        <label>Label<input value={f.label ?? ""} onChange={(e) => update({ ...f, label: e.target.value })} /></label>
      )}
      <div className="grid2">
        {f.type === "window_wall"
          ? [n("x1", "x1"), n("y1", "y1"), n("x2", "x2"), n("y2", "y2")]
          : [n("x", "x (m)"), n("y", "y (m)")]}
        {f.type === "entry_door" && n("width_m", "width (m)", 0.1)}
        {f.type === "entry_door" && (
          <label className="num"><span>Used for</span>
            <select value={f.role ?? ""} onChange={(e) => update({ ...f, role: (e.target.value || undefined) as Feature["role"] })}>
              <option value="">coming in and leaving</option><option value="entrance">coming in only</option><option value="exit">leaving only</option>
              <option value="internal">a door inside (nobody arrives here)</option>
            </select>
          </label>
        )}
        {f.type === "column" && n("radius_m", "radius (m)", 0.05)}
        {f.type === "food_counter" && [n("width_m", "width (m)", 0.5), n("depth_m", "depth (m)", 0.1), n("noise_db", "noise dB", 1)]}
        {f.type === "food_line" && [n("width_m", "width (m)", 0.5), n("depth_m", "depth (m)", 0.1), n("service_s_per_person", "service s/person", 1),
          n("queue_capacity", "queue area (people)", 1), n("noise_db", "serving noise dB", 1)]}
        {f.type === "cashier_lane" && [n("width_m", "lane width (m)", 0.1), n("length_m", "lane length (m)", 0.5), n("rotation_deg", "rotation °", 90),
          n("service_s_per_person", "cashier s/person", 1), n("queue_capacity", "lane holds (people)", 1)]}
        {f.type === "dish_return" && [n("width_m", "width (m)", 0.5), n("depth_m", "depth (m)", 0.1), n("service_s_per_person", "s/person", 1), n("noise_db", "clatter dB", 1)]}
        {f.type === "stairs" && (f.capacity_ppm
          ? [n("radius_m", "radius (m)", 0.05), n("capacity_ppm", "people per minute (one way)", 1), n("rise_m", "height climbed (m)", 0.5),
            n("landing_x", "landing x (where people step off)", 0.1), n("landing_y", "landing y", 0.1)]
          : [n("width_m", "width (m)", 0.5), n("depth_m", "depth (m)", 0.5), n("rotation_deg", "rotation °", 90),
            n("landing_x", "landing x (where people step off)", 0.5), n("landing_y", "landing y", 0.5)])}
        {f.type === "station" && [n("width_m", "width (m)", 0.2), n("depth_m", "depth (m)", 0.1), n("rotation_deg", "rotation ° (blank = wall)", 90),
          n("service_s_per_person", "s/person", 1), n("queue_capacity", "queue area (people)", 1)]}
        {f.type === "elevator" && [n("width_m", "width (m)", 0.1), n("depth_m", "depth (m)", 0.1), n("rotation_deg", "rotation °", 90)]}
        {f.type === "tray_station" && n("width_m", "size (m)", 0.1)}
      </div>
      {QUEUE_FEATURES.includes(f.type) && (
        <div className="queue-dir">
          <h4>Where people queue</h4>
          <div className="row">
            <div>
              <div className="muted small">line runs</div>
              <DirPad value={f.queue_dir_deg} label="Queue direction" autoTitle="Automatic: straight out from the counter"
                onSet={(v) => update({ ...f, queue_dir_deg: v })} />
            </div>
            <div>
              <div className="muted small">then turns</div>
              <DirPad value={f.queue_turn_deg} label="Direction the line continues after the turn"
                autoTitle="Automatic: a right angle" onSet={(v) => update({ ...f, queue_turn_deg: v })} />
            </div>
            <div>
              <div className="muted small">start side</div>
              <DirPad value={f.queue_side_deg} label="Side of the counter where the first person stands"
                autoTitle="Same as the line direction" onSet={(v) => update({ ...f, queue_side_deg: v })} />
            </div>
            <div className="grid2" style={{ flex: 1 }}>
              <label className="num"><span>direction ({dirLabel(f.queue_dir_deg)}; 0° = right, 90° = down)</span>
                <input type="number" step={15} value={f.queue_dir_deg ?? ""} placeholder="auto"
                  onChange={(e) => update({ ...f, queue_dir_deg: e.target.value === "" ? null : ((+e.target.value % 360) + 360) % 360 })} />
              </label>
              <label className="num"><span>people before the line turns (stays a single line)</span>
                <input type="number" min={1} max={30} step={1} value={f.queue_row_people ?? 30}
                  onChange={(e) => update({ ...f, queue_row_people: Math.max(1, Math.round(+e.target.value)) })} />
              </label>
            </div>
          </div>
          <p className="muted small">The dotted line on the plan shows where people stand; the arrow points to the counter. Pick a start side different from the line direction to have people stand along one side of a long counter, starting at the far end.</p>
        </div>
      )}
      {f.type === "cashier_lane" && (
        <label>Cashier profile id (optional: pin one staff profile to this lane, e.g. FAST; empty = drawn each day)
          <input value={f.staff_id ?? ""} placeholder="drawn each day" onChange={(e) => update({ ...f, staff_id: e.target.value || undefined })} />
        </label>
      )}
      {f.type === "food_line" && (
        <>
        <label>Offering without a menu (lines with the same offering are interchangeable)
          <input list="offerings" value={f.offering ?? "main"} onChange={(e) => update({ ...f, offering: e.target.value })} />
          <datalist id="offerings"><option value="main" /><option value="veg" /><option value="special" /><option value="pasta" /></datalist>
        </label>
        <label>Counter (with a real menu: lines with the same counter serve the same dishes)
          <input list="counter-slots" value={f.counter_slot ?? ""} placeholder={f.offering ?? "main"}
            onChange={(e) => update({ ...f, counter_slot: e.target.value || null })} />
          <datalist id="counter-slots"><option value="A" /><option value="B" /><option value="C" /><option value="D" /><option value="Pasta" /><option value="Aktion" /></datalist>
        </label>
        </>
      )}
      {f.type === "station" && (
        <label>Station type
          <select value={f.station_kind ?? "dessert"} onChange={(e) => update({ ...f, station_kind: e.target.value, label: STATION_LABEL[e.target.value] })}>
            {STATION_KINDS.map((k) => <option key={k} value={k}>{STATION_LABEL[k]}</option>)}
          </select>
        </label>
      )}
      {f.type === "cashier_lane" && (
        <label>People queue
          <select value={f.queue_side_deg == null ? "in" : String(Math.round(((f.queue_side_deg % 360) + 360) % 360))}
            onChange={(e) => update({ ...f, queue_side_deg: e.target.value === "in" ? null : +e.target.value })}>
            <option value="in">inside the lane</option>
            <option value="270">beside the lane, above it</option>
            <option value="90">beside the lane, below it</option>
            <option value="180">beside the lane, left of it</option>
            <option value="0">beside the lane, right of it</option>
          </select>
        </label>
      )}
      {f.type === "cashier_lane" && (
        <label className="check"><input type="checkbox" checked={f.side_station ?? true} onChange={(e) => update({ ...f, side_station: e.target.checked })} />
          Side station in lane (salad / pasta / fruit / yoghurt / cake)</label>
      )}
      {f.type === "stairs" && (
        <label>Role
          <select value={f.role ?? "both"} onChange={(e) => update({ ...f, role: e.target.value as Feature["role"] })}>
            <option value="entrance">entrance</option><option value="exit">exit</option><option value="both">both</option>
          </select>
        </label>
      )}
      {(f.type === "food_counter" || f.type === "food_line") && (
        <div className="row">
          <label className="small">active</label>
          <input type="time" value={minToClock(f.active_min?.[0] ?? 180)}
            onChange={(e) => update({ ...f, active_min: [clockToMin(e.target.value), f.active_min?.[1] ?? 390] })} />
          <input type="time" value={minToClock(f.active_min?.[1] ?? 390)}
            onChange={(e) => update({ ...f, active_min: [f.active_min?.[0] ?? 180, clockToMin(e.target.value)] })} />
        </div>
      )}
      <p className="insp-note">Drag it on the plan to move it; drag the white squares to resize and the blue dot to turn it. Doors and counters without a set rotation line up with the nearest wall.</p>
    </div>
  );
}

function AreaInspector({ layout, f, onChange, onSelect, onTool }: {
  layout: Layout; f: Feature; onChange: (l: Layout) => void; onSelect: (s: Selection) => void; onTool?: (t: Tool) => void;
}) {
  const o = featureOutline(f);
  const put = (nf: Feature) => onChange({ ...layout, room: { ...layout.room, features: layout.room.features.map((x) => (x.id === f.id ? nf : x)) } });
  const setO = (no: Outline) => put(withFeatureOutline(f, no));
  const kind = f.solid ? "solid" : f.zone_kind ?? "floor";
  const setKind = (k: string) => {
    const base: Feature = { ...f, solid: k === "solid" || undefined, zone_kind: k === "calm" || k === "loud" ? k : undefined };
    const defaults: Record<string, string> = { calm: "Calm area", loud: "Loud area", floor: "Floor area", solid: "Solid area" };
    const named = !f.label || Object.values(defaults).includes(f.label);
    put({ ...base, ...(named ? { label: defaults[k] } : {}),
      ...(k === "floor" && !f.color ? { color: FINISHES[0].color } : {}), ...(k === "solid" && !f.color ? { color: FINISHES[5].color } : {}) });
  };
  const flat = f.vertices_m ?? (o ? outlinePolygon(o) : []);
  const maxR = o?.kind === "polygon" ? Math.max(0, ...o.points.map((_, i) => maxCornerRadius(o.points, i))) : 0;
  const uni = o?.kind === "polygon" ? Math.max(0, ...(o.radii ?? [0])) : 0;
  const remove = () => { onChange({ ...layout, room: { ...layout.room, features: layout.room.features.filter((x) => x.id !== f.id) } }); onSelect(null); };
  return (
    <div className="inspector">
      <Head title={f.label || "Area"} sub={`Drawn area · ${f.id}`} onDelete={remove} />
      <label>Name<input value={f.label ?? ""} onChange={(e) => put({ ...f, label: e.target.value })} /></label>
      <Section title="What it is">
        <div className="seg seg-wide" role="radiogroup" aria-label="Area type">
          {(["calm", "loud", "floor", "solid"] as const).map((k) => (
            <button key={k} role="radio" aria-checked={kind === k} className={kind === k ? "on" : ""} onClick={() => setKind(k)}>
              <i className="tone-dot" style={{ background: AREA_TONES[k].stroke }} />{AREA_TONES[k].label}
            </button>
          ))}
        </div>
        <p className="insp-note">
          {kind === "calm" && "Quiet study, no phone calls, people talk more softly at these tables."}
          {kind === "loud" && "Group work, calls and talking are fine here; quiet studiers avoid it."}
          {kind === "floor" && "A finish on the floor (rug, terrace, planting edge). People walk over it; it does not change behaviour."}
          {kind === "solid" && "A built-in object such as a planter or island. People walk around it and furniture cannot overlap it."}
        </p>
        {(kind === "floor" || kind === "solid") && (
          <div className="swatches" role="radiogroup" aria-label="Finish">
            {FINISHES.map((x) => (
              <button key={x.id} role="radio" aria-checked={f.color === x.color} className={`swatch ${f.color === x.color ? "on" : ""}`}
                style={{ background: x.color }} title={x.label} aria-label={x.label} onClick={() => put({ ...f, color: x.color })} />
            ))}
          </div>
        )}
      </Section>
      <Section title="Shape">
        <div className="stat-row">
          <span><b>{fmt(polyArea(flat))}</b> m²</span>
          <span><b>{fmt(polyPerimeter(flat))}</b> m edge</span>
          <span><b>{o?.kind === "polygon" ? o.points.length : "—"}</b> {o?.kind === "polygon" ? "points" : "ellipse"}</span>
        </div>
        {o?.kind === "polygon" && (
          <Radius label="Round all corners (m)" value={uni} max={maxR} onChange={(r) => setO(setUniformRadius(o, r))} />
        )}
        {o?.kind === "ellipse" && (
          <div className="grid2">
            <Num label="width (m)" value={Math.round(o.rx * 200) / 100} step={0.1} min={0.1} onChange={(v) => v > 0 && setO({ ...o, rx: v / 2 })} />
            <Num label="depth (m)" value={Math.round(o.ry * 200) / 100} step={0.1} min={0.1} onChange={(v) => v > 0 && setO({ ...o, ry: v / 2 })} />
          </div>
        )}
        <div className="btn-row">
          {o?.kind === "ellipse" && (
            <button className="btn" onClick={() => setO(smoothPoints(o, 8))}>
              Convert to points
            </button>
          )}
          {o && (
            <button className="btn" title="Replace the walls of the room with this shape"
              onClick={() => {
                const ro: Outline = smoothPoints(o, 12);
                onChange({ ...layout, room: { ...withRoomOutline(layout.room, ro), features: layout.room.features.filter((x) => x.id !== f.id) } });
                onSelect(null);
              }}>Use as room outline</button>
          )}
        </div>
        {o?.kind === "polygon" && <p className="insp-note">Drag a point to reshape. Drag a small dot on an edge to add a point; double-click a point to remove it. Select a point to round just that corner.</p>}
      </Section>
      {onTool && <p className="insp-note">Draw more areas with the rectangle, ellipse and polygon tools (M, O, P).</p>}
    </div>
  );
}

/** Typical sound reduction of curtains used as room dividers. */
const CURTAIN_DEFAULT_DB = 10;
const CURTAIN_KINDS = [
  { label: "Light", db: 5, hint: "A single layer of decorative fabric" },
  { label: "Acoustic", db: 10, hint: "A multi-layer acoustic curtain: sounds about half as loud" },
  { label: "Heavy", db: 20, hint: "A heavy multi-layer sound curtain on a ceiling track, closed with no gaps" },
];

function CurtainInspector({ layout, f, onChange, onSelect }: {
  layout: Layout; f: Feature; onChange: (l: Layout) => void; onSelect: (s: Selection) => void;
}) {
  const o = featureOutline(f);
  const put = (nf: Feature) => onChange({ ...layout, room: { ...layout.room, features: layout.room.features.map((x) => (x.id === f.id ? nf : x)) } });
  const flat = f.vertices_m ?? (o ? outlinePolygon(o) : []);
  const open = isOpen(o);
  const wall = f.type === "wall";
  const remove = () => { onChange({ ...layout, room: { ...layout.room, features: layout.room.features.filter((x) => x.id !== f.id) } }); onSelect(null); };
  return (
    <div className="inspector">
      <Head title={f.label || (wall ? "Wall" : "Curtain")} sub={`${wall ? "Wall" : "Curtain"} · ${f.id}`} onDelete={remove} />
      <label>Name<input value={f.label ?? ""} onChange={(e) => put({ ...f, label: e.target.value })} /></label>
      <div className="stat-row">
        <span><b>{fmt(polyLength(flat, !open))}</b> m long</span>
        <span><b>{o?.kind === "polygon" ? o.points.length : "—"}</b> points</span>
        <span>{open ? "open line" : "closed ring"}</span>
      </div>
      {wall && <Num label="Thickness (m)" value={f.width_m ?? 0.15} step={0.01} min={0.03} onChange={(v) => v > 0 && put({ ...f, width_m: v })} />}
      {!wall && (
        <div className="seg curtain-kinds" role="group" aria-label="Curtain type">
          {CURTAIN_KINDS.map((k) => (
            <button key={k.db} className={(f.acoustic_loss_db ?? CURTAIN_DEFAULT_DB) === k.db ? "on" : ""} title={k.hint}
              onClick={() => put({ ...f, acoustic_loss_db: k.db })}><span>{k.label}</span><small>{k.db} dB</small></button>
          ))}
        </div>
      )}
      <Num label={`Sound reduction through the ${wall ? "wall" : "curtain"} (dB)`} value={f.acoustic_loss_db ?? (wall ? 10 : CURTAIN_DEFAULT_DB)} step={1} min={0}
        onChange={(v) => put({ ...f, acoustic_loss_db: Math.max(0, v) })} />
      {o?.kind === "polygon" && (
        <div className="btn-row">
          <button className="btn" onClick={() => put(withFeatureOutline(f, { ...o, open: !open }))}>{open ? "Close into a ring" : "Open the ring"}</button>
        </div>
      )}
      <p className="insp-note">{wall ? "Nobody walks through a wall; leave a gap for a door." : "People can push through a curtain but prefer to walk around it. A 10 dB reduction sounds about half as loud. The high values only hold for a closed curtain hung from the ceiling; gaps above or beside it let sound through, and the simulation does not model sound going round it."} Sound crossing it is reduced by the value above.
        Drag a point to reshape, drag a small dot to add a point, double-click a point to remove it.</p>
    </div>
  );
}

function RoomInspector({ layout, templates, onChange, validation, onTool }: {
  layout: Layout; templates: RoomTemplate[]; onChange: (l: Layout) => void; validation: Validation | null; onTool?: (t: Tool) => void;
}) {
  const dialog = useDialog();
  const room = layout.room;
  const setRoom = (r: Partial<Room>) => onChange({ ...layout, room: { ...room, ...r } });
  const [vtext, setVtext] = useState(JSON.stringify(room.vertices_m));
  const [verr, setVerr] = useState("");
  // Start the rectangle fields at the size of the room that is open now
  const xs = room.vertices_m.map((v) => v[0]), ys = room.vertices_m.map((v) => v[1]);
  const [w, setW] = useState(() => (xs.length ? Math.round((Math.max(...xs) - Math.min(...xs)) * 10) / 10 : 30));
  const [d, setD] = useState(() => (ys.length ? Math.round((Math.max(...ys) - Math.min(...ys)) * 10) / 10 : 10));
  useEffect(() => setVtext(JSON.stringify(room.vertices_m)), [room.vertices_m]);
  useEffect(() => {
    if (xs.length) setW(Math.round((Math.max(...xs) - Math.min(...xs)) * 10) / 10);
    if (ys.length) setD(Math.round((Math.max(...ys) - Math.min(...ys)) * 10) / 10);
  }, [room.vertices_m]);
  const o = roomOutline(room);
  const indoor = polyArea(indoorPolygon(room)), outside = polyArea(room.vertices_m) - indoor;
  const maxR = o.kind === "polygon" ? Math.max(0, ...o.points.map((_, i) => maxCornerRadius(o.points, i))) : 0;
  const uni = o.kind === "polygon" ? Math.max(0, ...(o.radii ?? [0])) : 0;

  return (
    <div className="inspector">
      <Head title={layout.name || layout.layout_id} sub="Layout · nothing selected" />
      {layout.preset_text && (
        <div className="setup-note">
          {layout.preset_source === "architect" && <span className="setup-src">Architect's setup</span>}
          <p>{layout.preset_text}</p>
          {layout.preset_tags && <p className="setup-tags">{layout.preset_tags}</p>}
        </div>
      )}
      <label>Name<input value={layout.name ?? ""} onChange={(e) => onChange({ ...layout, name: e.target.value })} /></label>
      <div className="grid2">
        <label>File name
          <input value={layout.layout_id} onChange={(e) => onChange({ ...layout, layout_id: e.target.value.replace(/[^A-Za-z0-9_-]/g, "_") })} />
        </label>
        <Num label="Visitors ×" value={layout.demand_scale ?? 1} step={0.25} min={0.1} onChange={(v) => v > 0 && onChange({ ...layout, demand_scale: v })} />
      </div>
      {(layout.zone_presets?.length ?? 0) > 0 && (
        <Section title="Areas">
          <p className="muted small">Switch these areas on or off to see how they change noise, seating and comfort.</p>
          <div className="area-toggles">
            {layout.zone_presets!.map((z) => {
              const on = room.features.some((f) => f.id === z.id);
              return (
                <label key={z.id} className={`area-toggle ${z.kind}`}>
                  <input type="checkbox" checked={on} onChange={() => onChange({
                    ...layout,
                    room: {
                      ...room,
                      features: on
                        ? room.features.filter((f) => f.id !== z.id)
                        : [...room.features, { id: z.id, type: "zone", zone_kind: z.kind, label: z.label, x: z.x, y: z.y, width_m: z.width_m, depth_m: z.depth_m }],
                    },
                  })} />
                  <Icon name={z.kind === "calm" ? "leaf" : "volume"} />
                  <span><b>{z.label}</b><span className="muted">{z.kind === "calm" ? "Calm: quiet study, no calls" : "Loud: group work, calls and talking"}</span></span>
                </label>
              );
            })}
          </div>
        </Section>
      )}
      <Section title="Room">
        <div className="stat-row">
          <span title="Floor inside the outer walls"><b>{fmt(indoor)}</b> m²{outside >= 0.1 && " indoors"}</span>
          {outside >= 0.1 && <span title="Part of the plan behind dashed lines, such as the landing of the outside stairs"><b>{fmt(outside)}</b> m² outside</span>}
          <span><b>{o.kind === "polygon" ? o.points.length : "—"}</b> corners</span>
          <span><b>{layout.items.length}</b> items</span>
        </div>
        {onTool && <button className="btn wide" onClick={() => onTool("walls")}><Icon name="walls" /> Edit walls</button>}
        {o.kind === "polygon" && <Radius label="Round all corners (m)" value={uni} max={maxR} onChange={(r) => setRoom(withRoomOutline(room, setUniformRadius(o, r)))} />}
        <div className="row-end">
          <Num label="Width (m)" value={w} step={0.5} min={3} onChange={setW} />
          <Num label="Depth (m)" value={d} step={0.5} min={3} onChange={setD} />
          <button className="btn" onClick={async () => {
            if (!(await dialog.confirm({ title: "Replace the walls?", body: `The room becomes a plain ${w} × ${d} m rectangle. Furniture and fixed features stay where they are.`, ok: "Replace" }))) return;
            setRoom(withRoomOutline(room, { kind: "polygon", points: [[0, 0], [w, 0], [w, d], [0, d]], radii: [] }));
          }}>Set</button>
        </div>
        <p className="insp-note">Tip: draw any shape with the rectangle, ellipse or polygon tool, then choose <b>Use as room outline</b>.</p>
      </Section>
      <Section title="Acoustics">
        <div className="grid2">
          <Num label="Background level (dB)" value={room.ambient_db} step={1} onChange={(v) => setRoom({ ambient_db: v })} />
          <Num label="Absorption γ" value={room.absorption_gamma} step={0.1} min={0.5} onChange={(v) => setRoom({ absorption_gamma: v })} />
          <Num label="Ceiling height (m)" value={room.ceiling_height_m} step={0.1} onChange={(v) => setRoom({ ceiling_height_m: v })} />
        </div>
        <label className="check">
          <input type="checkbox" checked={room.ceiling_baffles} onChange={(e) => setRoom({ ceiling_baffles: e.target.checked })} /> Sound-absorbing ceiling panels (γ +0.5)
        </label>
      </Section>
      <details className="insp-more">
        <summary>Room templates and exact corners</summary>
        <div className="col">
          {templates.map((t) => (
            <button key={t.template_id} className="btn" onClick={async () => {
              if (layout.items.length && !(await dialog.confirm({ title: `Use the ${t.label} room?`, body: "The walls, doors, counters and other fixed features are replaced. Furniture is kept.", ok: "Replace" }))) return;
              onChange({ ...layout, room: clone(t.room) });
            }}>{t.label}</button>
          ))}
        </div>
        <label>Corners (m), as [[x, y], …]
          <textarea rows={3} className="code" value={vtext} onChange={(e) => setVtext(e.target.value)} onBlur={() => {
            try {
              const v = JSON.parse(vtext);
              if (!Array.isArray(v) || v.length < 3 || !v.every((q) => Array.isArray(q) && q.length === 2)) throw new Error("need ≥3 [x,y] pairs");
              setVerr("");
              if (JSON.stringify(v) !== JSON.stringify(room.vertices_m)) setRoom({ vertices_m: v, outline: undefined, shape: "custom_polygon" });
            } catch (err: any) {
              setVerr(err.message);
            }
          }} />
        </label>
        {verr && <div className="issue error small">{verr}</div>}
      </details>
    </div>
  );
}

function VertexInspector({ layout, index, owner, onChange, onSelect }: {
  layout: Layout; index: number; owner?: string; onChange: (l: Layout) => void; onSelect: (s: Selection) => void;
}) {
  const o = getOutline(layout, owner);
  if (!o || o.kind !== "polygon" || !o.points[index]) return null;
  const v = o.points;
  const q = v[index];
  const radii = v.map((_, k) => o.radii?.[k] ?? 0);
  const put = (pts: Vec[], rr: number[] = radii) => onChange(setOutline(layout, owner, { ...o, points: pts, radii: rr }));
  const len = (a: number[], b: number[]) => Math.hypot(b[0] - a[0], b[1] - a[1]).toFixed(2);
  const prev = v[(index + v.length - 1) % v.length], next = v[(index + 1) % v.length];
  const word = owner ? "Point" : "Corner";
  const ownerName = owner ? layout.room.features.find((x) => x.id === owner)?.label ?? owner : "Room walls";
  return (
    <div className="inspector">
      <Head title={`${word} ${index + 1} of ${v.length}`} sub={ownerName}
        onDelete={v.length > (o.open ? 2 : 3) ? () => { put(v.filter((_, k) => k !== index), radii.filter((_, k) => k !== index)); onSelect(owner ? { kind: "feature", id: owner } : null); } : undefined}
        deleteLabel={`Remove ${word.toLowerCase()}`} />
      <div className="grid2">
        <Num label="x (m)" value={q[0]} step={0.05} onChange={(x) => put(v.map((p, k) => (k === index ? [x, p[1]] : p)) as Vec[])} />
        <Num label="y (m)" value={q[1]} step={0.05} onChange={(y) => put(v.map((p, k) => (k === index ? [p[0], y] : p)) as Vec[])} />
      </div>
      <Radius value={radii[index]} max={maxCornerRadius(v, index)} onChange={(r) => put(v, radii.map((x, k) => (k === index ? r : x)))} />
      <p className="insp-note">Edge to the previous {word.toLowerCase()}: {len(prev, q)} m · to the next: {len(q, next)} m.</p>
      <div className="btn-row">
        <button className="btn" onClick={() => onSelect({ kind: "vertex", id: String((index + v.length - 1) % v.length), owner })}><Icon name="chevronLeft" size={14} /> Previous</button>
        <button className="btn" onClick={() => onSelect({ kind: "vertex", id: String((index + 1) % v.length), owner })}>Next <Icon name="chevronRight" size={14} /></button>
        {owner && <button className="btn" onClick={() => onSelect({ kind: "feature", id: owner })}>{({ wall: "Whole wall", curtain: "Whole curtain" } as Record<string, string>)[layout.room.features.find((x) => x.id === owner)?.type ?? ""] ?? "Whole shape"}</button>}
      </div>
      {!owner && <p className="insp-note">The room outline is one closed line of corners. Furniture outside it is flagged, and people only walk inside it.</p>}
    </div>
  );
}

export default function Inspector(p: Props) {
  const sel = p.selection;
  if (sel?.kind === "vertex") return <VertexInspector layout={p.layout} index={+sel.id} owner={sel.owner} onChange={p.onChange} onSelect={p.onSelect} />;
  const issuesFor = (id: string) => (p.validation?.issues ?? []).filter((i) => i.item_ids.includes(id) || i.feature_ids.includes(id)).map((i) => i.message);
  if (sel?.kind === "item") {
    const item = p.layout.items.find((i) => i.id === sel.id);
    if (item)
      return (
        <ItemInspector item={item} issues={issuesFor(item.id)} metrics={p.itemMetrics}
          update={(ni) => p.onChange({ ...p.layout, items: p.layout.items.map((i) => (i.id === item.id ? ni : i)) })}
          remove={() => { p.onChange({ ...p.layout, items: p.layout.items.filter((i) => i.id !== item.id) }); p.onSelect(null); }} />
      );
  }
  if (sel?.kind === "feature") {
    const f = p.layout.room.features.find((ff) => ff.id === sel.id);
    if (f && (f.type === "curtain" || f.type === "wall")) return <CurtainInspector layout={p.layout} f={f} onChange={p.onChange} onSelect={p.onSelect} />;
    if (f && f.type === "zone") return <AreaInspector layout={p.layout} f={f} onChange={p.onChange} onSelect={p.onSelect} onTool={p.onTool} />;
    if (f)
      return (
        <FeatureInspector f={f}
          update={(nf) => p.onChange({ ...p.layout, room: { ...p.layout.room, features: p.layout.room.features.map((x) => (x.id === f.id ? nf : x)) } })}
          remove={() => { p.onChange({ ...p.layout, room: { ...p.layout.room, features: p.layout.room.features.filter((x) => x.id !== f.id) } }); p.onSelect(null); }} />
      );
  }
  return <RoomInspector layout={p.layout} templates={p.templates} onChange={p.onChange} validation={p.validation} onTool={p.onTool} />;
}

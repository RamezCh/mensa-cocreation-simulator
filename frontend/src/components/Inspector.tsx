import { useEffect, useState } from "react";
import type { Feature, Item, Layout, Room, RoomTemplate, Selection, Validation } from "../types";
import { clockToMin, clone, dirLabel, minToClock, nextFeatureId, QUEUE_FEATURES, seatingStyle, STATION_KINDS, STATION_LABEL } from "../util";
import ModesEditor from "./ModesEditor";

interface Props {
  layout: Layout;
  selection: Selection;
  validation: Validation | null;
  templates: RoomTemplate[];
  onChange: (l: Layout) => void;
  onSelect: (s: Selection) => void;
  itemMetrics?: Record<string, number | null>;
}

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
      <div className="row between">
        <h3>{item.id}</h3>
        <button className="danger small-btn" onClick={remove}>Delete</button>
      </div>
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
      <h4>Time-based modes</h4>
      <ModesEditor modes={item.modes} onChange={(m) => update({ ...item, modes: m })} />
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

function FeatureInspector({ f, update, remove }: { f: Feature; update: (f: Feature) => void; remove: () => void }) {
  const n = (k: keyof Feature, label: string, step = 0.5) => (
    <Num key={k} label={label} value={(f[k] as number) ?? 0} step={step} onChange={(v) => update({ ...f, [k]: v })} />
  );
  return (
    <div className="inspector">
      <div className="row between">
        <h3>{f.id} · {f.type.replace("_", " ")}</h3>
        <button className="danger small-btn" onClick={remove}>Delete</button>
      </div>
      {["food_line", "cashier_lane", "dish_return", "stairs", "tray_station", "zone", "station", "elevator"].includes(f.type) && (
        <label>Label<input value={f.label ?? ""} onChange={(e) => update({ ...f, label: e.target.value })} /></label>
      )}
      <div className="grid2">
        {f.type === "window_wall"
          ? [n("x1", "x1"), n("y1", "y1"), n("x2", "x2"), n("y2", "y2")]
          : [n("x", "x (m)"), n("y", "y (m)")]}
        {f.type === "entry_door" && n("width_m", "width (m)", 0.1)}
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
        {f.type === "zone" && [n("radius_m", "radius (m, 0 = rect)", 0.5), n("width_m", "width (m)", 0.5), n("depth_m", "depth (m)", 0.5)]}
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
      {f.type === "zone" && (
        <label>What happens here
          <select value={f.zone_kind ?? ""} onChange={(e) => update({ ...f, zone_kind: (e.target.value || undefined) as Feature["zone_kind"] })}>
            <option value="">floor finish only (no effect)</option>
            <option value="calm">calm area: quiet study, no calls, softer talking</option>
            <option value="loud">loud area: group work, calls and talking</option>
          </select>
        </label>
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
      <p className="muted small">Drag it on the plan to move it; drag the white squares to resize and the blue dot to turn it. Doors and counters without a set rotation line up with the nearest wall.</p>
    </div>
  );
}

function RoomInspector({ layout, templates, onChange, validation }: {
  layout: Layout; templates: RoomTemplate[]; onChange: (l: Layout) => void; validation: Validation | null;
}) {
  const room = layout.room;
  const setRoom = (r: Partial<Room>) => onChange({ ...layout, room: { ...room, ...r } });
  const [vtext, setVtext] = useState(JSON.stringify(room.vertices_m));
  const [verr, setVerr] = useState("");
  const [w, setW] = useState(30);
  const [d, setD] = useState(10);
  useEffect(() => setVtext(JSON.stringify(room.vertices_m)), [room.vertices_m]);

  const addFeature = (type: Feature["type"], kind?: string) => {
    const letter = { window_wall: "W", entry_door: "D", food_counter: "F", power_outlet: "P", column: "C",
      food_line: "L", cashier_lane: "K", tray_station: "TR", dish_return: "DR", stairs: "ST", zone: "Z",
      station: "S", elevator: "EL", light: "LI" }[type];
    const id = nextFeatureId(layout, letter);
    const xs = room.vertices_m.map((v) => v[0]);
    const ys = room.vertices_m.map((v) => v[1]);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
    const y0 = Math.min(...ys);
    const f: Feature =
      type === "window_wall" ? { id, type, x1: Math.min(...xs), y1: y0, x2: Math.max(...xs), y2: y0 }
      : type === "entry_door" ? { id, type, x: cx, y: Math.max(...ys), width_m: 2.0 }
      : type === "food_counter" ? { id, type, x: Math.max(...xs) - 1, y: (y0 + Math.max(...ys)) / 2, width_m: 4, depth_m: 1, noise_db: 70, active_min: [180, 390] }
      : type === "power_outlet" ? { id, type, x: cx, y: y0 }
      : type === "food_line" ? { id, type, label: `Line ${id.slice(1)}`, offering: "main", x: cx, y: y0 + 0.6, width_m: 4, depth_m: 1, service_s_per_person: 21, queue_capacity: 6, noise_db: 60, active_min: [180, 390] }
      : type === "cashier_lane" ? { id, type, label: `Cashier ${id.slice(1)}`, x: cx, y: (y0 + Math.max(...ys)) / 2, width_m: 1.2, length_m: 8, rotation_deg: 0, side_station: true, service_s_per_person: 20, queue_capacity: 8 }
      : type === "tray_station" ? { id, type, label: "Tray cart", x: cx, y: (y0 + Math.max(...ys)) / 2 }
      : type === "dish_return" ? { id, type, label: "Dish return", x: Math.max(...xs) - 0.4, y: (y0 + Math.max(...ys)) / 2, width_m: 3, depth_m: 0.8, service_s_per_person: 6, noise_db: 66 }
      : type === "station" ? { id, type, station_kind: kind ?? "dessert", label: STATION_LABEL[kind ?? "dessert"], x: cx, y: y0 + 0.4, service_s_per_person: kind === "water" ? 15 : 12, queue_capacity: 4 }
      : type === "elevator" ? { id, type, label: "Elevator", x: Math.min(...xs) + 2, y: y0 + 2, width_m: 2, depth_m: 2.2 }
      : type === "zone" ? (kind === "loud" || kind === "calm"
        ? { id, type, zone_kind: kind, label: kind === "calm" ? "Calm area" : "Loud area", x: cx, y: (y0 + Math.max(...ys)) / 2, width_m: 4, depth_m: 3 }
        : { id, type, label: "Floor zone", x: cx, y: (y0 + Math.max(...ys)) / 2, radius_m: 5 })
      : type === "stairs" && kind === "spiral" ? { id, type, label: "Spiral stairs", role: "both", x: Math.min(...xs) + 1.5, y: (y0 + Math.max(...ys)) / 2,
          radius_m: 1.4, width_m: 2.8, depth_m: 2.8, capacity_ppm: 18, rise_m: 3, landing_x: Math.min(...xs) + 1.5, landing_y: (y0 + Math.max(...ys)) / 2 - 1.7 }
      : type === "stairs" ? { id, type, label: "Stairs", role: "entrance", x: Math.min(...xs) + 2, y: (y0 + Math.max(...ys)) / 2, width_m: 3, depth_m: 4, rotation_deg: 0 }
      : { id, type, x: cx, y: (y0 + Math.max(...ys)) / 2, radius_m: 0.4 };
    setRoom({ features: [...room.features, f] });
  };

  return (
    <div className="inspector">
      <h3>Layout & room</h3>
      <label>Layout name<input value={layout.name ?? ""} onChange={(e) => onChange({ ...layout, name: e.target.value })} /></label>
      <label>Layout id (file name)
        <input value={layout.layout_id} onChange={(e) => onChange({ ...layout, layout_id: e.target.value.replace(/[^A-Za-z0-9_-]/g, "_") })} />
      </label>
      <Num label="demand × (scales all personas' daily groups)" value={layout.demand_scale ?? 1} step={0.25} min={0.1}
        onChange={(v) => v > 0 && onChange({ ...layout, demand_scale: v })} />
      <h4>Room template</h4>
      <div className="col">
        {templates.map((t) => (
          <button key={t.template_id} className="small-btn" onClick={() => {
            if (layout.items.length && !confirm("Replace room geometry and fixed features? Furniture is kept.")) return;
            onChange({ ...layout, room: clone(t.room) });
          }}>{t.label}</button>
        ))}
      </div>
      <div className="row">
        <Num label="W (m)" value={w} step={0.5} min={3} onChange={setW} />
        <Num label="D (m)" value={d} step={0.5} min={3} onChange={setD} />
        <button className="small-btn" onClick={() => setRoom({ shape: "rectangle", vertices_m: [[0, 0], [w, 0], [w, d], [0, d]] })}>Set rectangle</button>
      </div>
      <label>Vertices (m) — custom polygon
        <textarea rows={2} value={vtext} onChange={(e) => setVtext(e.target.value)} onBlur={() => {
          try {
            const v = JSON.parse(vtext);
            if (!Array.isArray(v) || v.length < 3 || !v.every((p) => Array.isArray(p) && p.length === 2)) throw new Error("need ≥3 [x,y] pairs");
            setVerr("");
            setRoom({ vertices_m: v, shape: v.length === 4 ? room.shape : "custom_polygon" });
          } catch (err: any) {
            setVerr(err.message);
          }
        }} />
      </label>
      {verr && <div className="issue error small">{verr}</div>}
      <h4>Acoustics</h4>
      <div className="grid2">
        <Num label="ambient dB" value={room.ambient_db} step={1} onChange={(v) => setRoom({ ambient_db: v })} />
        <Num label="absorption γ" value={room.absorption_gamma} step={0.1} min={0.5} onChange={(v) => setRoom({ absorption_gamma: v })} />
        <Num label="ceiling height" value={room.ceiling_height_m} step={0.1} onChange={(v) => setRoom({ ceiling_height_m: v })} />
        <label className="check">
          <input type="checkbox" checked={room.ceiling_baffles} onChange={(e) => setRoom({ ceiling_baffles: e.target.checked })} /> Ceiling baffles (γ +0.5)
        </label>
      </div>
      <h4>Fixed features</h4>
      <div className="chips">
        <button className="small-btn" onClick={() => addFeature("entry_door")}>+ Door</button>
        <button className="small-btn" onClick={() => addFeature("window_wall")}>+ Window wall</button>
        <button className="small-btn" onClick={() => addFeature("power_outlet")}>+ Outlet</button>
        <button className="small-btn" onClick={() => addFeature("column")}>+ Column</button>
        <button className="small-btn" onClick={() => addFeature("food_counter")}>+ Food counter</button>
      </div>
      <h4>Service flow (queues)</h4>
      <div className="chips">
        <button className="small-btn" onClick={() => addFeature("food_line")}>+ Food line</button>
        <button className="small-btn" onClick={() => addFeature("cashier_lane")}>+ Cashier lane</button>
        <button className="small-btn" onClick={() => addFeature("tray_station")}>+ Tray station</button>
        <button className="small-btn" onClick={() => addFeature("dish_return")}>+ Dish return</button>
        <button className="small-btn" onClick={() => addFeature("stairs")}>+ Stairs</button>
        <button className="small-btn" onClick={() => addFeature("stairs", "spiral")}>+ Spiral stairs</button>
        <button className="small-btn" onClick={() => addFeature("zone")}>+ Floor zone</button>
        <button className="small-btn" onClick={() => addFeature("zone", "loud")}>+ Loud area</button>
        <button className="small-btn" onClick={() => addFeature("zone", "calm")}>+ Calm area</button>
        <button className="small-btn" onClick={() => addFeature("elevator")}>+ Elevator</button>
      </div>
      <h4>Self-service stations</h4>
      <div className="chips">
        {STATION_KINDS.map((k) => <button key={k} className="small-btn" onClick={() => addFeature("station", k)}>+ {STATION_LABEL[k]}</button>)}
      </div>
      <div className="chips">
        <button className="small-btn" onClick={() => addFeature("window_wall")}>+ Window wall</button>
      </div>
      <p className="muted small">With at least one cashier lane, visitors follow the full journey: tray cart → food line → cashier → cutlery & napkins →
        seat → eat / study / talk → dish return → exit. Before 11:00 the croissant counter replaces the food lines.</p>
      {validation?.egress && (
        <p className="muted small">Egress: {validation.egress.egress_coverage_pct}% of free floor lies on the ≥ {validation.egress.width_m} m aisle network.</p>
      )}
      <p className="muted small">Select an item or feature on the plan to edit it.</p>
    </div>
  );
}

function VertexInspector({ layout, index, onChange, onSelect }: { layout: Layout; index: number; onChange: (l: Layout) => void; onSelect: (s: Selection) => void }) {
  const v = layout.room.vertices_m;
  const q = v[index];
  if (!q) return null;
  const setV = (nv: number[][]) => onChange({ ...layout, room: { ...layout.room, shape: "custom_polygon", vertices_m: nv as [number, number][] } });
  const len = (a: number[], b: number[]) => Math.hypot(b[0] - a[0], b[1] - a[1]).toFixed(2);
  const prev = v[(index + v.length - 1) % v.length], next = v[(index + 1) % v.length];
  return (
    <div className="inspector">
      <div className="row between">
        <h3>Wall corner {index + 1} of {v.length}</h3>
        <button className="danger small-btn" disabled={v.length <= 3}
          onClick={() => { setV(v.filter((_, k) => k !== index)); onSelect(null); }}>Remove corner</button>
      </div>
      <div className="grid2">
        <Num label="x (m)" value={q[0]} step={0.05} onChange={(x) => setV(v.map((p, k) => (k === index ? [x, p[1]] : p)))} />
        <Num label="y (m)" value={q[1]} step={0.05} onChange={(y) => setV(v.map((p, k) => (k === index ? [p[0], y] : p)))} />
      </div>
      <p className="muted small">Wall to the previous corner: {len(prev, q)} m · to the next corner: {len(q, next)} m.</p>
      <div className="row">
        <button className="small-btn" onClick={() => onSelect({ kind: "vertex", id: String((index + v.length - 1) % v.length) })}>← Previous corner</button>
        <button className="small-btn" onClick={() => onSelect({ kind: "vertex", id: String((index + 1) % v.length) })}>Next corner →</button>
      </div>
      <p className="muted small">The room outline is one closed line of corners. Furniture outside it is flagged, and people only walk inside it.</p>
    </div>
  );
}

export default function Inspector(p: Props) {
  const sel = p.selection;
  if (sel?.kind === "vertex") return <VertexInspector layout={p.layout} index={+sel.id} onChange={p.onChange} onSelect={p.onSelect} />;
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
    if (f)
      return (
        <FeatureInspector f={f}
          update={(nf) => p.onChange({ ...p.layout, room: { ...p.layout.room, features: p.layout.room.features.map((x) => (x.id === f.id ? nf : x)) } })}
          remove={() => { p.onChange({ ...p.layout, room: { ...p.layout.room, features: p.layout.room.features.filter((x) => x.id !== f.id) } }); p.onSelect(null); }} />
      );
  }
  return <RoomInspector layout={p.layout} templates={p.templates} onChange={p.onChange} validation={p.validation} />;
}

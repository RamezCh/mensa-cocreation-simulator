import { useState } from "react";
import type { FurniturePreset, ItemProperties, Mode } from "../types";
import ModesEditor from "./ModesEditor";

interface Props {
  presets: FurniturePreset[];
  customPresets: FurniturePreset[];
  onPlace: (p: FurniturePreset) => void;
  onSaveCustom: (p: FurniturePreset) => void;
  onDeleteCustom: (id: string) => void;
}

const emptyProps: ItemProperties = {
  is_moveable: true,
  has_power: false,
  has_writable_surface: false,
  is_call_pod: false,
  acoustic_loss_db: 0,
  circular_repo_item: false,
  daisy_chain: false,
};

function PresetButton({ p, onPlace, onDelete }: { p: FurniturePreset; onPlace: () => void; onDelete?: () => void }) {
  const d = p.dimensions_m;
  const seats = Math.max(0, ...p.modes.map((m) => m.seat_capacity));
  const tags = [
    p.properties.has_power && "⚡",
    p.properties.has_writable_surface && "✎",
    p.properties.is_call_pod && "pod",
    p.properties.acoustic_loss_db > 0 && `−${p.properties.acoustic_loss_db}dB`,
    p.properties.circular_repo_item && "♻",
    p.shape === "circle" && "round",
    p.modes.length > 1 && `${p.modes.length} modes`,
  ].filter(Boolean);
  return (
    <div className="preset">
      <button className="preset-main" onClick={onPlace} title="Click to place in the room (then drag)">
        <span className="preset-name">{p.label}</span>
        <span className="preset-meta">
          {d.width}×{d.depth}×{d.height} m · {seats ? `${seats} seats` : "no seats"} {tags.join(" ")}
        </span>
      </button>
      {onDelete && <button className="icon" title="Delete custom preset" onClick={onDelete}>✕</button>}
    </div>
  );
}

export default function Palette(p: Props) {
  const [open, setOpen] = useState(false);
  const [label, setLabel] = useState("Custom Bench");
  const [dims, setDims] = useState({ width: 2.0, depth: 0.6, height: 0.75 });
  const [props, setProps] = useState<ItemProperties>({ ...emptyProps });
  const [modes, setModes] = useState<Mode[]>([
    { name: "all_day", active_min: [0, 600], seat_capacity: 4, allowed_tasks: ["eat", "socialize"] },
  ]);
  const flag = (k: keyof ItemProperties, text: string) => (
    <label className="check">
      <input type="checkbox" checked={!!props[k]} onChange={(e) => setProps({ ...props, [k]: e.target.checked })} /> {text}
    </label>
  );
  const build = (): FurniturePreset => ({
    preset_id: `custom_${label.toLowerCase().replace(/[^a-z0-9]+/g, "_")}_${Date.now().toString(36)}`,
    label,
    dimensions_m: { ...dims },
    properties: { ...props },
    modes: modes.map((m) => ({ ...m })),
  });

  return (
    <div className="palette">
      <h3>Furniture palette</h3>
      {p.presets.map((pr) => <PresetButton key={pr.preset_id} p={pr} onPlace={() => p.onPlace(pr)} />)}
      {p.customPresets.length > 0 && <h4>Your custom furniture</h4>}
      {p.customPresets.map((pr) => (
        <PresetButton key={pr.preset_id} p={pr} onPlace={() => p.onPlace(pr)} onDelete={() => p.onDeleteCustom(pr.preset_id)} />
      ))}
      <button className="small-btn wide" onClick={() => setOpen(!open)}>{open ? "▾" : "▸"} Create custom furniture</button>
      {open && (
        <div className="custom-form">
          <label>Label<input value={label} onChange={(e) => setLabel(e.target.value)} /></label>
          <div className="row3">
            {(["width", "depth", "height"] as const).map((k) => (
              <label key={k}>{k} (m)
                <input type="number" step={0.05} min={0.1} value={dims[k]}
                  onChange={(e) => setDims({ ...dims, [k]: Math.max(0.05, parseFloat(e.target.value || "0")) })} />
              </label>
            ))}
          </div>
          <div className="checks">
            {flag("has_power", "Power")}
            {flag("has_writable_surface", "Writable surface")}
            {flag("is_call_pod", "Call pod")}
            {flag("circular_repo_item", "Circular repo item")}
            {flag("is_moveable", "Moveable")}
            {flag("daisy_chain", "Daisy-chain power")}
            {flag("joinable", "Joinable")}
          </div>
          <label>Acoustic loss (dB, only counts if height ≥ 1.4 m)
            <input type="number" step={1} min={0} max={40} value={props.acoustic_loss_db}
              onChange={(e) => setProps({ ...props, acoustic_loss_db: parseFloat(e.target.value || "0") })} />
          </label>
          <h4>Time-based modes</h4>
          <ModesEditor modes={modes} onChange={setModes} />
          <div className="row">
            <button className="primary" onClick={() => p.onPlace(build())}>Place once</button>
            <button onClick={() => p.onSaveCustom(build())}>Save to palette</button>
          </div>
        </div>
      )}
      <p className="muted small hint">
        Drag to move (0.5 m snap, hold Alt for 0.1 m). Keys: <kbd>R</kbd> rotate 90°, <kbd>Shift</kbd>+<kbd>R</kbd> 15°,
        <kbd>Del</kbd> delete, <kbd>Ctrl</kbd>+<kbd>D</kbd> duplicate, <kbd>Ctrl</kbd>+<kbd>Z</kbd> undo, arrows nudge.
      </p>
    </div>
  );
}

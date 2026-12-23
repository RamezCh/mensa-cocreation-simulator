import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { HeatLayer, Item, Layout, Playback } from "../types";
import type { MinuteInput } from "../live3d/director";
import type { PathFinder } from "../movement";
import { Scene3D, type CameraView } from "../live3d/scene";
import { Icon } from "../icons";

/** What the card shows about the person you clicked. */
export interface PersonInfo { who: string; color: string; doing: string; group: number; db: number | null; limit: number | null; hears?: string | null }

interface Props {
  layout: Layout;
  pb: Playback;
  minute: MinuteInput;
  items: Item[];
  liveDb: number[] | null;
  heat: HeatLayer[];
  slots: { start: number; items: Item[] }[];
  itemsAt: (m: number) => Item[];
  finderAt: (m: number) => PathFinder | null;
  time: () => { t: number; playing: boolean };
  info: (key: string) => PersonInfo | null;
  onFail: () => void;
}

const VIEWS: { v: CameraView; label: string; hint: string }[] = [
  { v: "overview", label: "Overview", hint: "The whole room at an angle" },
  { v: "top", label: "From above", hint: "Straight down, like the floor plan" },
  { v: "inside", label: "Eye level", hint: "Standing in the room: the spot that sees most seats" },
];

export default function LiveView3D(p: Props) {
  const box = useRef<HTMLDivElement>(null);
  const scene = useRef<Scene3D | null>(null);
  const [cutaway, setCutaway] = useState(true);
  const [labels, setLabels] = useState(true);
  const [sel, setSel] = useState<string | null>(null);
  const props = useRef(p);
  props.current = p;

  useLayoutEffect(() => {
    if (!box.current) return;
    let s: Scene3D;
    try { s = new Scene3D(box.current, p.layout, p.pb); }
    catch (e) { console.warn("3D view not available:", e); props.current.onFail(); return; }
    scene.current = s;
    s.time = () => props.current.time();
    s.onSelect = setSel;
    s.setStaff(props.current.slots, props.current.itemsAt, props.current.finderAt);
    s.setStage(props.current.finderAt);
    s.setItems(props.current.items, props.current.liveDb);
    s.setMinute(props.current.minute);
    s.setHeat(props.current.heat);
    return () => { scene.current = null; s.dispose(); };
  }, [p.pb]);

  useLayoutEffect(() => { scene.current?.setItems(p.items, p.liveDb); }, [p.items, p.liveDb]);
  useLayoutEffect(() => { scene.current?.setMinute(p.minute); }, [p.minute]);
  useEffect(() => { scene.current?.setHeat(p.heat); }, [p.heat]);
  useEffect(() => { scene.current?.setOptions({ cutaway, labels }); }, [cutaway, labels]);

  const info = sel ? p.info(sel) : null;
  useEffect(() => {                     // the person left the room
    if (sel && !info) scene.current?.select(null);
  }, [sel, !info]);

  return (
    <div className="live3d">
      <div ref={box} className="live3d-canvas" role="img" aria-label="3D view of the room with one figure per person" />
      <div className="live3d-tools">
        <div className="seg" role="group" aria-label="Camera">
          {VIEWS.map((v) => <button key={v.v} title={v.hint} onClick={() => scene.current?.view(v.v)}>{v.label}</button>)}
        </div>
        <label className="check" title="Lowers the walls that stand between you and the room"><input type="checkbox" checked={cutaway} onChange={(e) => setCutaway(e.target.checked)} /> Cut walls away</label>
        <label className="check"><input type="checkbox" checked={labels} onChange={(e) => setLabels(e.target.checked)} /> Labels</label>
      </div>
      {info ? (
        <div className="live3d-card" role="status">
          <button className="icon-btn" aria-label="Stop following" title="Stop following" onClick={() => scene.current?.select(null)}><Icon name="close" size={14} /></button>
          <b><i className="dot" style={{ background: info.color }} /> {info.who}</b>
          <div>{info.doing}</div>
          <div className="muted small">{info.group > 1 ? `in a group of ${info.group}` : "alone"}</div>
          {info.db != null && info.limit != null && (
            <div className={`small ${info.db > info.limit ? "bad" : ""}`}>
              {Math.round(info.db)} dB at the seat, puts up with {Math.round(info.limit)} dB{info.db > info.limit ? ": too loud" : ""}
            </div>
          )}
          {info.hears && <div className="muted small">Hears most: {info.hears}</div>}
        </div>
      ) : (
        <div className="live3d-hint muted small">Drag to turn · right-drag or two fingers to move · wheel to zoom · click a person to follow them</div>
      )}
    </div>
  );
}

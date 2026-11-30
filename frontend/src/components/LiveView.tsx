import { useEffect, useMemo, useRef, useState } from "react";
import type { Item, Layout, Persona, SimResult } from "../types";
import { JOURNEY, JOURNEY_COLOR, journeyStep, loudness, minToClock, PERSONA_FALLBACK } from "../util";
import Floorplan from "./Floorplan";

interface Props {
  result: SimResult;
  layout: Layout;
  personas: Persona[];
}

type Entry = { state: number; x: number; y: number; item: number; extra: number };
const SPEEDS = [
  { v: 2, label: "slow" },
  { v: 6, label: "normal" },
  { v: 15, label: "fast" },
  { v: 40, label: "very fast" },
];
const JUMPS = [
  { m: 30, label: "08:30 breakfast" },
  { m: 180, label: "11:00 hot food opens" },
  { m: 255, label: "12:15 lunch peak" },
  { m: 330, label: "13:30" },
];

function seatCapacity(it: Item): number {
  return Math.max(1, ...it.modes.map((m) => m.seat_capacity));
}

/** Seat position k around a table (ellipse just outside the table edge). */
function seatPos(it: Item, k: number): [number, number] {
  const cap = seatCapacity(it);
  const a = (2 * Math.PI * (k % cap)) / cap + Math.PI / cap;
  const { width: w, depth: d } = it.dimensions_m;
  const rx = w / 2 + 0.28,
    ry = (it.shape === "circle" ? w : d) / 2 + 0.28;
  const lx = rx * Math.cos(a),
    ly = ry * Math.sin(a);
  const t = (it.rotation_deg * Math.PI) / 180;
  return [it.x_m + lx * Math.cos(t) - ly * Math.sin(t), it.y_m + lx * Math.sin(t) + ly * Math.cos(t)];
}

/** Small cluster offsets for a walking / queueing group. */
function clusterOffset(k: number, size: number): [number, number] {
  if (size <= 1) return [0, 0];
  const a = (2 * Math.PI * k) / size;
  const r = 0.22 + 0.04 * size;
  return [r * Math.cos(a), r * Math.sin(a)];
}

const ease = (f: number) => f * f * (3 - 2 * f);

export default function LiveView({ result, layout, personas }: Props) {
  const pb = result.playback;
  const T = pb?.frames.length ?? 0;
  const [t, setT] = useState(30);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(6);
  const [colorBy, setColorBy] = useState<"step" | "persona">("step");
  const [showNoise, setShowNoise] = useState(true);
  const tRef = useRef(t);
  tRef.current = t;

  // decode frames once: per minute, group -> entry
  const frames = useMemo(() => {
    if (!pb) return [] as Map<number, Entry>[];
    return pb.frames.map((fr) => {
      const m = new Map<number, Entry>();
      for (let i = 0; i < fr.length; i += 6) m.set(fr[i], { state: fr[i + 1], x: fr[i + 2] / 10, y: fr[i + 3] / 10, item: fr[i + 4], extra: fr[i + 5] });
      return m;
    });
  }, [pb]);

  const personaColor = useMemo(
    () => result.persona_kpis.map((pk, i) => personas.find((p) => p.persona_id === pk.persona_id)?.color ?? PERSONA_FALLBACK[i % PERSONA_FALLBACK.length]),
    [result, personas],
  );

  // animation loop (~25 fps state updates)
  useEffect(() => {
    if (!playing || !T) return;
    let raf = 0;
    let last = performance.now();
    let acc = 0;
    const tick = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      acc += dt;
      if (acc >= 0.04) {
        const next = tRef.current + acc * speed;
        acc = 0;
        if (next >= T - 1) {
          setT(T - 1);
          setPlaying(false);
          return;
        }
        setT(next);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, speed, T]);

  if (!pb || !T)
    return <div className="empty">This run has no live recording. Run the simulation again (live recording is on by default).</div>;

  const m0 = Math.min(T - 1, Math.floor(t));
  const m1 = Math.min(T - 1, m0 + 1);
  const f = ease(t - m0);
  const A = frames[m0];
  const B = frames[m1];
  const items = layout.items;
  const states = pb.states;

  const where = (gi: number, e: Entry | undefined, k: number, size: number, fallback: [number, number]): [number, number] => {
    if (!e) {
      const [ox, oy] = clusterOffset(k, size);
      return [fallback[0] + ox, fallback[1] + oy];
    }
    if (e.item >= 0 && items[e.item]) return seatPos(items[e.item], e.extra + k);
    const [ox, oy] = clusterOffset(k, size);
    return [e.x + ox, e.y + oy];
  };

  const dots: { k: string; x: number; y: number; c: string; r?: number }[] = [];
  const counts: Record<string, number> = {};
  const ids = new Set<number>([...A.keys(), ...B.keys()]);
  for (const gi of ids) {
    const [pidx, size, ent, ext] = pb.groups[gi];
    const a = A.get(gi);
    const b = B.get(gi);
    const cur = a ?? b!;
    const server = cur.item < 0 && cur.extra > 0 ? pb.servers[cur.extra - 1] : undefined;
    const step = journeyStep(states[cur.state], server);
    if (a) counts[step] = (counts[step] ?? 0) + size;
    const color = colorBy === "persona" ? personaColor[pidx] : JOURNEY_COLOR[step];
    const entP = pb.entrances[ent] ?? pb.entrances[0];
    const extP = pb.exits[ext] ?? pb.exits[0];
    for (let k = 0; k < size; k++) {
      const p0 = where(gi, a, k, size, entP); // not there yet -> walks in from the entrance
      const p1 = where(gi, b, k, size, extP); // gone next minute -> walks to the exit
      if (!a && f < 0.05) continue;
      dots.push({ k: `${gi}_${k}`, x: p0[0] + (p1[0] - p0[0]) * f, y: p0[1] + (p1[1] - p0[1]) * f, c: color });
    }
  }
  const inside = Object.values(counts).reduce((s, v) => s + v, 0);
  const dbNow = pb.item_db[m0];
  const roomDb = result.timeseries.room_db_mean[m0];
  const clock = minToClock(m0);
  const hotFood = m0 >= 180;

  return (
    <div className="live">
      <div className="live-main">
        <div className="live-controls">
          <button className="primary play" onClick={() => { if (t >= T - 1) setT(0); setPlaying(!playing); }} aria-label={playing ? "Pause" : "Play"}>
            {playing ? "❚❚ Pause" : "▶ Play"}
          </button>
          <div className="clock" aria-live="polite">{clock}</div>
          <input className="timeline" type="range" min={0} max={T - 1} step={1} value={m0}
            onChange={(e) => { setPlaying(false); setT(parseInt(e.target.value)); }} aria-label="Time of day" />
          <div className="seg">
            {SPEEDS.map((s) => (
              <button key={s.v} className={speed === s.v ? "on" : ""} onClick={() => setSpeed(s.v)}>{s.label}</button>
            ))}
          </div>
        </div>
        <div className="live-jumps">
          <span className="muted small">Jump to:</span>
          {JUMPS.filter((j) => j.m < T).map((j) => (
            <button key={j.m} className="small-btn" onClick={() => setT(j.m)}>{j.label}</button>
          ))}
        </div>
        <div className="plan-wrap">
          <Floorplan layout={layout} selection={null} onSelect={() => {}} editable={false} overlay="none" period="lunch"
            validation={null} result={null} minute={m0} liveDots={dots} liveDb={showNoise ? dbNow : null} />
        </div>
        <div className="map-legend">
          <label className="check"><input type="checkbox" checked={showNoise} onChange={(e) => setShowNoise(e.target.checked)} /> Colour tables by how loud it is there</label>
          {showNoise && (
            <span className="ramp">quiet ≤ 50 dB {[0, 0.25, 0.5, 0.75, 1].map((v) => <i key={v} style={{ background: loudness(v) }} />)} loud ≥ 72 dB</span>
          )}
          <span className="muted">Each dot is one person · one simulated day (seed {pb.seed})</span>
        </div>
      </div>

      <aside className="live-side">
        <div className="now-card">
          <div className="now-row"><span>People inside</span><b>{inside}</b></div>
          <div className="now-row"><span>Room sound level</span><b className={roomDb > 70 ? "bad" : ""}>{roomDb?.toFixed(0)} dB</b></div>
          <div className={`now-food ${hotFood ? "hot" : "bakery"}`}>
            {hotFood ? "🍽 Hot food is being served (from 11:00)" : "🥐 Before 11:00: croissants, pastries & coffee only"}
          </div>
        </div>

        <h3>The visitor journey</h3>
        <p className="muted small">Live headcount at every step. Dot colours on the map match.</p>
        <ol className="journey">
          {JOURNEY.map((j, i) => (
            <li key={j.key}>
              <span className="jnum" style={{ background: j.color }}>{i + 1}</span>
              <span className="jlabel">{j.label}</span>
              <span className="jbar"><i style={{ width: `${Math.min(100, (100 * (counts[j.key] ?? 0)) / Math.max(20, inside))}%`, background: j.color }} /></span>
              <b className="jcount">{counts[j.key] ?? 0}</b>
            </li>
          ))}
          <li className="exit-step"><span className="jnum exit">✓</span><span className="jlabel">Exit</span></li>
        </ol>
        <p className="muted small">Steps 6–8 (eat, study, talk) are the time spent at a table. Coffee-only visitors skip the tray and food queue.</p>

        <h3>Dot colour</h3>
        <div className="seg">
          <button className={colorBy === "step" ? "on" : ""} onClick={() => setColorBy("step")}>Journey step</button>
          <button className={colorBy === "persona" ? "on" : ""} onClick={() => setColorBy("persona")}>Who (persona)</button>
        </div>
        {colorBy === "persona" && (
          <ul className="persona-legend">
            {result.persona_kpis.map((pk, i) => (
              <li key={pk.persona_id}><i className="dot" style={{ background: personaColor[i] }} /> {pk.name}</li>
            ))}
          </ul>
        )}
      </aside>
    </div>
  );
}

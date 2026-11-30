import { useEffect, useMemo, useRef, useState } from "react";
import type { HeatLayer, Item, Layout, Persona, SimResult } from "../types";
import { chairSpots, clockToMin, heat, heatRgb, JOURNEY, JOURNEY_COLOR, journeyStep, loudness, minToClock, PERSONA_FALLBACK, rgbCss, seatsNow, trafficOverlayRgba, trafficRgb } from "../util";
import Floorplan from "./Floorplan";

interface Props {
  result: SimResult;
  layout: Layout;
  personas: Persona[];
}

type Entry = { state: number; x: number; y: number; item: number; extra: number };
// simulated minutes per real second
const SPEEDS = [
  { v: 1 / 60, label: "Real time", hint: "1 simulated second per second" },
  { v: 1 / 6, label: "10×", hint: "10 simulated seconds per second" },
  { v: 1, label: "1 min/s", hint: "1 simulated minute per second" },
  { v: 5, label: "5 min/s", hint: "the whole day in about 80 seconds" },
  { v: 15, label: "15 min/s", hint: "the whole day in under 30 seconds" },
];
type Heat = "none" | "traffic" | "noise" | "both";
const TRAFFIC_WINDOW_MIN = 15;
const JUMPS = [
  { m: 30, label: "08:30 breakfast" },
  { m: 180, label: "11:00 hot food opens" },
  { m: 255, label: "12:15 lunch peak" },
  { m: 330, label: "13:30" },
];

/** Seat k at a table that currently has `n` seats (matches the chairs drawn on the plan). */
function seatPos(it: Item, k: number, n: number): [number, number] {
  const spots = chairSpots(it, Math.max(1, n));
  return spots[k % spots.length];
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
  const [speed, setSpeed] = useState(5);
  const [heatMode, setHeatMode] = useState<Heat>("traffic");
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

  const mNow = Math.min(Math.max(0, T - 1), Math.floor(t));
  // chairs carried between tables up to this minute
  const chairExtra = useMemo(() => {
    const ex = new Array<number>(layout.items.length).fill(0);
    for (const [m, item, d] of pb?.chair_moves ?? []) {
      if (m > mNow) break;
      if (item < ex.length) ex[item] += d;
    }
    return ex;
  }, [pb, mNow, layout]);
  const room = layout.room.vertices_m;
  const trafficLayer = useMemo<HeatLayer | null>(() => {
    if (!pb || (heatMode !== "traffic" && heatMode !== "both") || !frames.length) return null;
    const xs = room.map((v) => v[0]), ys = room.map((v) => v[1]);
    const cell = 1, x0 = Math.min(...xs), y0 = Math.min(...ys);
    const nx = Math.ceil(Math.max(...xs) - x0), ny = Math.ceil(Math.max(...ys) - y0);
    const acc = Array.from({ length: ny }, () => new Array<number>(nx).fill(0));
    const add = (a: [number, number], b: [number, number], n: number) => {
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (L < 1e-6) return;
      const k = Math.ceil(L / 0.5), w = (n * L) / (k + 1);
      for (let s = 0; s <= k; s++) {
        const i = Math.floor(a[0] + ((b[0] - a[0]) * s) / k - x0), j = Math.floor(a[1] + ((b[1] - a[1]) * s) / k - y0);
        if (i >= 0 && i < nx && j >= 0 && j < ny) acc[j][i] += w;
      }
    };
    const center = (e: Entry): [number, number] => (e.item >= 0 && layout.items[e.item] ? [layout.items[e.item].x_m, layout.items[e.item].y_m] : [e.x, e.y]);
    for (let m = Math.max(1, mNow - TRAFFIC_WINDOW_MIN + 1); m <= mNow; m++) {
      const A = frames[m - 1], B = frames[m];
      for (const [gi, e] of B) {
        const [, size, ent] = pb.groups[gi];
        const prev = A.get(gi);
        add(prev ? center(prev) : pb.entrances[ent] ?? pb.entrances[0], center(e), size);
      }
      for (const [gi, e] of A)
        if (!B.has(gi)) add(center(e), pb.exits[pb.groups[gi][3]] ?? pb.exits[0], pb.groups[gi][1]);
    }
    const top = Math.max(4, ...acc.flat()) * 0.6;
    const both = heatMode === "both";
    const values = acc.map((row) => row.map((v) => (v > (both ? 0.15 : 0.1) * top ? v : null)));
    const tr = (v: number) => Math.sqrt(Math.min(1, v / top));
    return { x0, y0, cell, nx, ny, values, opacity: 0.7, color: (v: number) => (both ? trafficOverlayRgba(tr(v)) : trafficRgb(tr(v))) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pb, frames, mNow, heatMode, layout]);
  const noiseLayer = useMemo<HeatLayer | null>(() => {
    const ng = pb?.noise_grid;
    if (!ng || (heatMode !== "noise" && heatMode !== "both") || !ng.frames.length) return null;
    const fr = ng.frames[Math.min(ng.frames.length - 1, Math.floor(mNow / ng.every_min))];
    let k = 0;
    const values = ng.inside.map((row) => Array.from(row, (c) => (c === "1" ? fr[k++] : null)));
    return { ...ng, values, color: (v: number) => heatRgb((v - 50) / 25), opacity: heatMode === "both" ? 0.45 : 0.6 };
  }, [pb, mNow, heatMode]);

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
    if (e.item >= 0 && items[e.item]) return seatPos(items[e.item], e.extra + k, seatsNow(items[e.item], m0, chairExtra[e.item]));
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
  const secs = Math.floor((t - m0) * 60);
  const clockFull = speed < 1 ? `${clock}:${String(secs).padStart(2, "0")}` : clock;
  const jump = (m: number) => { setT(Math.max(0, Math.min(T - 1, m))); };
  const hotFood = m0 >= 180;

  return (
    <div className="live">
      <div className="live-main">
        <div className="live-controls">
          <button className="primary play" onClick={() => { if (t >= T - 1) setT(0); setPlaying(!playing); }} aria-label={playing ? "Pause" : "Play"}>
            {playing ? "❚❚ Pause" : "▶ Play"}
          </button>
          <div className="clock" aria-live="off">{clockFull}</div>
          <input className="timeline" type="range" min={0} max={T - 1} step={1} value={m0}
            onChange={(e) => { setPlaying(false); setT(parseInt(e.target.value)); }} aria-label="Time of day" />
          <div className="seg" role="group" aria-label="Playback speed">
            {SPEEDS.map((s) => (
              <button key={s.label} title={s.hint} className={speed === s.v ? "on" : ""} onClick={() => setSpeed(s.v)}>{s.label}</button>
            ))}
          </div>
        </div>
        <div className="live-jumps">
          <div className="seg" role="group" aria-label="Step">
            <button onClick={() => jump(m0 - 10)} title="10 minutes back">−10 min</button>
            <button onClick={() => jump(m0 - 1)} title="1 minute back">−1 min</button>
            <button onClick={() => jump(m0 + 1)} title="1 minute forward">+1 min</button>
            <button onClick={() => jump(m0 + 10)} title="10 minutes forward">+10 min</button>
          </div>
          <label className="inline small">Go to
            <input type="time" step={60} min="08:00" max={minToClock(T - 1)} value={clock}
              onChange={(e) => { if (e.target.value) { setPlaying(false); jump(clockToMin(e.target.value)); } }} />
          </label>
          <span className="muted small">Quick:</span>
          {JUMPS.filter((j) => j.m < T).map((j) => (
            <button key={j.m} className="small-btn" onClick={() => jump(j.m)}>{j.label}</button>
          ))}
        </div>
        <div className="live-jumps">
          <span className="muted small">Heatmap:</span>
          <div className="seg" role="group" aria-label="Heatmap">
            <button className={heatMode === "none" ? "on" : ""} onClick={() => setHeatMode("none")}>None</button>
            <button className={heatMode === "traffic" ? "on" : ""} onClick={() => setHeatMode("traffic")}>Traffic (last {TRAFFIC_WINDOW_MIN} min)</button>
            <button className={heatMode === "noise" ? "on" : ""} onClick={() => setHeatMode("noise")} disabled={!pb.noise_grid}>Noise right now</button>
            <button className={heatMode === "both" ? "on" : ""} onClick={() => setHeatMode("both")} disabled={!pb.noise_grid}>Traffic + noise</button>
          </div>
        </div>
        <div className="plan-wrap">
          <Floorplan layout={layout} selection={null} onSelect={() => {}} editable={false} overlay="none" period="lunch"
            validation={null} result={null} minute={m0} liveDots={dots} liveDb={showNoise ? dbNow : null}
            heatLayers={[noiseLayer, trafficLayer].filter((l): l is HeatLayer => !!l)} chairExtra={chairExtra} />
        </div>
        <div className="map-legend">
          <label className="check"><input type="checkbox" checked={showNoise} onChange={(e) => setShowNoise(e.target.checked)} /> Colour tables by how loud it is there</label>
          {showNoise && (
            <span className="ramp">quiet ≤ 50 dB {[0, 0.25, 0.5, 0.75, 1].map((v) => <i key={v} style={{ background: loudness(v) }} />)} loud ≥ 72 dB</span>
          )}
          {heatMode === "traffic" && (
            <span className="ramp">traffic: few {[0, 0.33, 0.66, 1].map((v) => <i key={v} style={{ background: rgbCss(trafficRgb(v)) }} />)} many people passing</span>
          )}
          {heatMode === "both" && (
            <span className="ramp">traffic (purple): few {[0.1, 0.4, 0.7, 1].map((v) => { const c = trafficOverlayRgba(v); return <i key={v} style={{ background: `rgba(${c[0]},${c[1]},${c[2]},${c[3]})` }} />; })} many</span>
          )}
          {(heatMode === "noise" || heatMode === "both") && (
            <span className="ramp">noise: 50 dB {[0, 0.2, 0.4, 0.6, 0.8, 1].map((v) => <i key={v} style={{ background: heat(v) }} />)} 75 dB</span>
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

        {pb.staff && Object.keys(pb.staff).length > 0 && (
          <>
            <h3>Cashiers on duty</h3>
            <ul className="staff-list">
              {Object.entries(pb.staff).map(([fid, st]) => (
                <li key={fid}>
                  <b>{layout.room.features.find((f) => f.id === fid)?.label ?? fid}:</b> {st.name}
                  <span className={`tag ${st.friendliness}`}>{st.friendliness}</span>
                  <span className="muted small"> ×{st.time_factor} time</span>
                </li>
              ))}
            </ul>
          </>
        )}
        {chairExtra.some((v) => v > 0) && (
          <p className="muted small"><i className="chair-swatch" /> {chairExtra.filter((v) => v > 0).reduce((a, b) => a + b, 0)} chairs pulled up to other tables right now (orange).</p>
        )}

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

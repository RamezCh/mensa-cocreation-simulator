import { useEffect, useMemo, useRef, useState } from "react";
import type { Persona, SimResult } from "../types";
import { minToClock, NOISE_BANDS, PERSONA_FALLBACK, rgbCss, STATE_COLORS, STATE_LABEL } from "../util";

/** A round step (1, 2, 5 × 10ⁿ) giving about `n` ticks up to max. */
function niceStep(max: number, n = 4) {
  const raw = max / n, p = 10 ** Math.floor(Math.log10(raw)), f = raw / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p;
}

type View = "task" | "persona" | "exits" | "queues";

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(800);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver((e) => setW(Math.max(320, e[0].contentRect.width)));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

const ANNOTATIONS = [
  { m: 180, label: "11:00 hot food opens" },
  { m: 255, label: "12:15 lecture break" },
  { m: 315, label: "13:15 lecture break" },
];

export default function TimeSeriesChart({ result, personas, food = true }: { result: SimResult; personas: Persona[]; food?: boolean }) {
  // what happens at set times: lecture breaks, hot food where there is any, and when staff rearrange the furniture
  const slots = result.playback?.slots?.filter((s) => s.start > 0) ?? [];
  const annotations = slots.length ? slots.map((s) => ({ m: s.start, label: `${minToClock(s.start)} staff rearrange` }))
    : ANNOTATIONS.filter((a) => food || a.m !== 180);
  const [view, setView] = useState<View>("task");
  const [hover, setHover] = useState<number | null>(null);
  const [ref, width] = useWidth<HTMLDivElement>();
  const ts = result.timeseries;
  const T = ts.minutes.length;
  const H = 300;
  const m = { l: 44, r: 56, t: 34, b: 30 };
  const iw = width - m.l - m.r;
  const ih = H - m.t - m.b;

  const pColor = (id: string, i: number) => personas.find((p) => p.persona_id === id)?.color ?? PERSONA_FALLBACK[i % PERSONA_FALLBACK.length];
  const pName = (id: string) => personas.find((p) => p.persona_id === id)?.name ?? id;

  const series = useMemo(() => {
    if (view === "task")
      return ["WORKING", "CO_CREATING", "CALL", "EATING", "SOCIALIZING", "LISTENING", "QUEUE_FOOD", "AT_STATION", "QUEUE_CASHIER", "RETURNING_DISHES", "SEARCHING"]
        .filter((s) => ts.states[s])
        .map((s) => ({ key: s, label: STATE_LABEL[s], color: STATE_COLORS[s], values: ts.states[s] }))
        .filter((s) => s.values.some((v) => v >= 0.05));      // no "Cashier lane" for a hub without one
    if (view === "queues") {
      const q = ts.queue_people_by_kind ?? {};
      const lab: Record<string, [string, string]> = { tray: ["Tray carts", "#8d99ae"], food: ["Food-line queues", "#e9a400"], station: ["Self-service stations", "#c38d2c"], cashier: ["Cashier lanes", "#b5651d"], return: ["Dish return", "#566573"] };
      const out = Object.keys(q).filter((k) => q[k].some((v) => v >= 0.05)).map((k) => ({ key: k, label: lab[k]?.[0] ?? k, color: lab[k]?.[1] ?? "#888", values: q[k] }));
      if (ts.queue_overflow) out.push({ key: "overflow", label: "Overflow outside marked queue areas", color: "#C62828", values: ts.queue_overflow });
      return out;
    }
    const src = view === "persona" ? ts.by_persona : ts.noise_exits_cum_by_persona;
    return Object.keys(src).map((k, i) => ({ key: k, label: pName(k), color: pColor(k, i), values: src[k] }));

  }, [view, result, personas]);

  const stacked = view !== "exits" && view !== "queues";
  const cum = useMemo(() => {
    const acc = new Array(T).fill(0);
    return series.map((s) => {
      const lo = acc.slice();
      for (let t = 0; t < T; t++) acc[t] += stacked ? s.values[t] ?? 0 : 0;
      const hi = stacked ? acc.slice() : s.values.map((v) => v ?? 0);
      return { ...s, lo: stacked ? lo : new Array(T).fill(0), hi };
    });
  }, [series, T, stacked]);

  const dataMax = Math.max(5, ...cum.map((c) => Math.max(...c.hi)));
  const yStep = niceStep(dataMax);
  const yMax = Math.ceil((dataMax * 1.04) / yStep) * yStep;
  const x = (t: number) => m.l + (t / Math.max(1, T - 1)) * iw;
  const y = (v: number) => m.t + ih - (v / yMax) * ih;
  const dbMin = 40,
    dbMax = 80;
  const yDb = (v: number) => m.t + ih - ((v - dbMin) / (dbMax - dbMin)) * ih;

  const area = (lo: number[], hi: number[]) => {
    let d = `M${x(0)},${y(hi[0])}`;
    for (let t = 1; t < T; t++) d += `L${x(t)},${y(hi[t])}`;
    for (let t = T - 1; t >= 0; t--) d += `L${x(t)},${y(lo[t])}`;
    return d + "Z";
  };
  const line = (vals: (number | null)[], fy: (v: number) => number) => {
    let d = "";
    vals.forEach((v, t) => {
      if (v == null) return;
      d += `${d ? "L" : "M"}${x(t)},${fy(v)}`;
    });
    return d;
  };
  const band = () => {
    let d = `M${x(0)},${yDb(ts.room_db_p90[0])}`;
    for (let t = 1; t < T; t++) d += `L${x(t)},${yDb(ts.room_db_p90[t])}`;
    for (let t = T - 1; t >= 0; t--) d += `L${x(t)},${yDb(ts.room_db_p10[t])}`;
    return d + "Z";
  };

  const ticks: number[] = [];
  for (let t = 0; t < T; t += 60) ticks.push(t);
  const yTicks = Array.from({ length: Math.round(yMax / yStep) + 1 }, (_, i) => i * yStep);

  const onMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
    const t = Math.round(((e.clientX - r.left - m.l) / iw) * (T - 1));
    setHover(t >= 0 && t < T ? t : null);
  };

  const title =
    view === "task" ? "What people are doing through the day"
      : view === "persona" ? "Who is in the room through the day"
      : view === "queues" ? "People queueing through the day"
      : "People who left because it was too loud, added up over the day";

  return (
    <div className="chart-card" ref={ref}>
      <div className="row between">
        <h3>{title}</h3>
        <div className="seg">
          {((ts.queue_people_by_kind ? ["task", "persona", "exits", "queues"] : ["task", "persona", "exits"]) as View[]).map((v) => (
            <button key={v} className={view === v ? "on" : ""} onClick={() => setView(v)}>
              {v === "task" ? "By task" : v === "persona" ? "By persona" : v === "exits" ? "Noise exits" : "Queues"}
            </button>
          ))}
        </div>
      </div>
      <svg width={width} height={H} onMouseMove={onMove} onMouseLeave={() => setHover(null)} role="img"
        aria-label={`${title}, with average room sound level (right axis) from 08:00 to ${minToClock(T)}`}>
        {yTicks.map((v) => (
          <g key={v}>
            <line x1={m.l} x2={m.l + iw} y1={y(v)} y2={y(v)} className="gridline" />
            <text x={m.l - 6} y={y(v) + 4} className="axis" textAnchor="end">{Math.round(v)}</text>
          </g>
        ))}
        {NOISE_BANDS.map((b, i) => {
          const lo = i === 0 ? dbMin : NOISE_BANDS[i - 1].upTo, hi = Math.min(dbMax, b.upTo);
          return <rect key={b.label} x={m.l + iw + 1} width={4} y={yDb(hi)} height={yDb(lo) - yDb(hi)} fill={rgbCss(b.rgb)}><title>{`${b.label}: ${b.hint}`}</title></rect>;
        })}
        {[40, 50, 60, 70, 80].map((v) => (
          <text key={v} x={m.l + iw + 9} y={yDb(v) + 4} className="axis db">{v} dB</text>
        ))}
        {ticks.map((t) => (
          <text key={t} x={x(t)} y={H - 10} className="axis" textAnchor="middle">{minToClock(t)}</text>
        ))}
        {annotations.filter((a) => a.m < T).map((a, i, all) => {
          // labels sit in the strip above the plot; a label too close to the previous one moves up a row
          const prev = all[i - 1];
          const row = prev && x(a.m) - x(prev.m) < 130 && i % 2 === 1 ? 0 : 1;
          const ly = row === 0 ? 10 : 23;
          const anchorEnd = x(a.m) > m.l + iw - 120;
          return (
            <g key={a.m}>
              <line x1={x(a.m)} x2={x(a.m)} y1={ly + 3} y2={m.t + ih} className="annot" />
              <text x={x(a.m) + (anchorEnd ? -4 : 4)} y={ly} className="annot-text" textAnchor={anchorEnd ? "end" : "start"}>{a.label}</text>
            </g>
          );
        })}
        {cum.map((c) =>
          stacked ? (
            <path key={c.key} d={area(c.lo, c.hi)} fill={c.color} opacity={0.85} stroke="#fff" strokeWidth={0.5} />
          ) : (
            <path key={c.key} d={line(c.hi, y)} fill="none" stroke={c.color} strokeWidth={2} />
          ),
        )}
        <path d={band()} className="db-band" />
        <path d={line(ts.room_db_mean, yDb)} className="db-line" />
        {hover != null && <line x1={x(hover)} x2={x(hover)} y1={m.t} y2={m.t + ih} className="hoverline" />}
        <text x={m.l - 6} y={m.t + 4} className="axis" textAnchor="end" dy={-12}>people</text>
      </svg>
      <div className="legend">
        {cum.map((c) => (
          <span key={c.key}><i style={{ background: c.color }} />{c.label}</span>
        ))}
        <span><i className="line-swatch" />Noise at the seats (dB, right axis; shaded: 8 in 10 simulated days)</span>
      </div>
      <div className="tooltip-box" aria-live="off">
        {hover != null ? (
          <>
            <b>{minToClock(hover)}</b> · noise at the seats {ts.room_db_mean[hover].toFixed(0)} dB
            {cum.filter((c) => (c.values[hover] ?? 0) >= 0.05).map((c) => (
              <span key={c.key}> · <i style={{ background: c.color }} />{c.label}: {(c.values[hover] ?? 0).toFixed(1)}</span>
            ))}
          </>
        ) : <span className="muted">Point at the chart to read the values at that time.</span>}
      </div>
    </div>
  );
}

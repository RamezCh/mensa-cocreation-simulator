import { useState } from "react";
import type { Dashboard, Metric, Status } from "../dashboard";
import "./dashboard.css";
import { Icon, type IconName } from "../icons";

const BADGE: Record<Status, { text: string; icon: IconName }> = {
  good: { text: "Good", icon: "check" },
  ok: { text: "OK", icon: "minus" },
  poor: { text: "Needs attention", icon: "alert" },
};

function clock(minute: number): string {
  const t = 8 * 60 + Math.round(minute);
  return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
}

function soundLike(db: number): string {
  if (db <= 55) return "like a quiet library";
  if (db <= 62) return "like a normal conversation";
  if (db <= 68) return "like a busy restaurant";
  return "like a loud canteen";
}

function Badge({ status }: { status: Status }) {
  const b = BADGE[status];
  return (
    <span className={`db-badge st-${status}`} aria-label={`Status: ${b.text}`}>
      <Icon name={b.icon} size={13} /> {b.text}
    </span>
  );
}

function Bar({ pct, status, label }: { pct: number; status: Status; label: string }) {
  const w = Math.max(0, Math.min(100, pct));
  return (
    <div className="db-bar" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(w)}>
      <div className={`db-bar-fill st-${status}`} style={{ width: `${w}%` }} />
    </div>
  );
}

function Card(p: { icon: IconName; title: string; value: string; detail?: string; metric: Metric; pct: number; explain: string }) {
  const [open, setOpen] = useState(false);
  return (
    <article className={`db-card st-${p.metric.status}`}>
      <header className="db-card-head">
        <span className="db-icon" aria-hidden><Icon name={p.icon} size={18} /></span>
        <h3>{p.title}</h3>
      </header>
      <p className="db-value">{p.value}</p>
      {p.detail && <p className="db-detail">{p.detail}</p>}
      <Bar pct={p.pct} status={p.metric.status} label={p.title} />
      <div className="db-card-foot">
        <Badge status={p.metric.status} />
        <button type="button" className="db-more" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Hide" : "What does this mean?"}
        </button>
      </div>
      {open && <p className="db-explain">{p.explain}</p>}
    </article>
  );
}

function verdict(d: Dashboard): { text: string; status: Status } {
  if (d.seats === 0) return { text: "No seats yet – pick a setup", status: "poor" };
  const all: Status[] = [d.capacity_peak_pct, d.seat_availability_pct, d.comfort_score, d.wait_min, d.turned_away_pct]
    .map((m) => m.status);
  if (d.stairs) all.push(d.stairs.peak_waiting.status);
  if (d.turned_away_pct.status === "poor" && d.comfort_score.status === "poor")
    return { text: "Too few suitable seats, and too loud for many", status: "poor" };
  const poor = all.filter((s) => s === "poor").length;
  if (poor === 0 && all.every((s) => s === "good")) return { text: "Works well", status: "good" };
  if (poor === 0) return { text: "Busy but OK", status: "ok" };
  if (d.capacity_peak_pct.status === "poor" || d.turned_away_pct.status === "poor")
    return { text: `Overcrowded around ${d.peak_hour.label.split("–")[0] || "lunch"}`, status: "poor" };
  if (d.comfort_score.status === "poor") return { text: "Too loud at busy times", status: "poor" };
  return { text: "Some things need attention", status: "poor" };
}

function HourChart({ d, minute }: { d: Dashboard; minute?: number | null }) {
  const bars = d.hourly;
  if (!bars.length) return null;
  const W = 900, H = 232, top = 18, bottom = 66, left = 6;
  const maxPct = Math.max(110, ...bars.map((b) => b.capacity_pct));
  const bw = (W - left * 2) / bars.length;
  const y = (v: number) => top + (H - top - bottom) * (1 - v / maxPct);
  const busiest = bars.reduce((k, b, i) => (b.people > bars[k].people ? i : k), 0);
  const nowHour = minute != null ? Math.floor(minute / 60) : -1;
  return (
    <figure className="db-chart">
      <figcaption>How full and how quiet it is, hour by hour</figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Seats taken per hour">
        <line x1={left} x2={W - left} y1={y(100)} y2={y(100)} className="db-full-line" />
        <text x={W - left} y={y(100) - 4} textAnchor="end" className="db-full-text">all seats taken</text>
        {bars.map((b, i) => {
          const x = left + i * bw + bw * 0.15;
          const h = Math.max(1, y(0) - y(b.capacity_pct));
          return (
            <g key={b.label} aria-label={`${b.label}: ${Math.round(b.capacity_pct)} % of seats taken, about ${Math.round(b.people)} people`}>
              <title>{`${b.label}: ${Math.round(b.capacity_pct)} % of seats taken, about ${Math.round(b.people)} people inside${b.comfort != null ? `, ${b.comfort} % of seated time quiet enough` : ""}`}</title>
              {i === nowHour && <rect x={left + i * bw} y={top - 6} width={bw} height={H - top - bottom + 6} className="db-now" />}
              <rect x={x} y={y(0) - h} width={bw * 0.7} height={h} rx={3}
                className={`db-col st-${b.status}${i === busiest ? " busiest" : ""}`} />
              {b.comfort != null && (
                <g>
                  <rect x={x} y={H - 34} width={bw * 0.7} height={20} rx={3} className={`db-quiet st-${b.comfort >= 90 ? "good" : b.comfort >= 75 ? "ok" : "poor"}`} />
                  <text x={x + bw * 0.35} y={H - 20} textAnchor="middle" className="db-quiet-val">{b.comfort}%</text>
                </g>
              )}
              <text x={x + bw * 0.35} y={h > 26 ? y(0) - h + 16 : y(0) - h - 4} textAnchor="middle" className={`db-col-val${h > 26 && b.status !== "ok" ? " in" : ""}`}>{Math.round(b.capacity_pct)}%</text>
              <text x={x + bw * 0.35} y={H - 48} textAnchor="middle" className="db-col-label">{b.label}</text>
            </g>
          );
        })}
      </svg>
      <p className="db-chart-key">Bars: seats taken at the fullest minute of the hour. Row below: share of seated time that is quiet enough for the people sitting there.</p>
    </figure>
  );
}

export default function DaySummary({ dashboard: d, minute }: { dashboard: Dashboard; minute?: number | null }) {
  const v = verdict(d);
  const m = minute != null && d.people_inside.length ? Math.max(0, Math.min(d.people_inside.length - 1, Math.round(minute))) : null;
  // seats can change over the day (furniture plan): what is taken = people inside who are not looking or queueing
  const freeNow = m != null ? d.free_seats[m] ?? 0 : 0;
  const seatsNow = m != null ? d.seats_by_minute?.[m] ?? d.seats : d.seats;
  const nowPct = m != null && seatsNow ? (100 * (seatsNow - freeNow)) / seatsNow : 0;
  const nowStatus: Status = nowPct > 95 ? "poor" : nowPct > 80 ? "ok" : "good";
  const db = d.comfort_score.mean_db;
  return (
    <section className="db" aria-label="Results of the simulated day">
      <div className={`db-verdict st-${v.status}`}>
        <Badge status={v.status} />
        <div>
          <h2>{v.text}</h2>
          {d.peak_hour.label && <p>Busiest: {d.peak_hour.label}, about {d.peak_hour.people} people inside · {d.seats} seats</p>}
        </div>
      </div>

      {m != null && (
        <div className="db-now-strip">
          <div className="db-now-head">
            <b>Right now ({clock(m)})</b>
            <span>{Math.round(d.people_inside[m] ?? 0)} {Math.round(d.people_inside[m] ?? 0) === 1 ? "person" : "people"} inside · {Math.round(d.free_seats[m] ?? 0)} free seats</span>
          </div>
          <Bar pct={nowPct} status={nowStatus} label="Seats taken right now" />
          <span className="db-now-pct">{Math.round(nowPct)} % of seats taken</span>
        </div>
      )}

      <div className="db-grid">
        {d.seats === 0 && (
          <p className="db-noseats">This setup has no seats, so everyone who comes in has to leave again. Pick the Mensa or Hackathon setup, or add tables in Advanced.</p>
        )}
        {d.seats > 0 && <Card icon="people" title="How full does it get?" metric={d.capacity_peak_pct} pct={d.capacity_peak_pct.value}
          value={`${Math.round(d.capacity_peak_pct.value)} % of seats taken`} detail="at the busiest moment"
          explain="The share of seats in use at the busiest minute of the day. Above 95 % people start to search for a seat." />}
        {d.seats > 0 && <Card icon="seat" title="Is there still a free seat?" metric={d.seat_availability_pct} pct={d.seat_availability_pct.value}
          value={`${Math.round(d.seat_availability_pct.value)} % of the time`} detail="at least 1 in 10 seats is free, anywhere in the room"
          explain="How often, while people are in the room, at least one seat in ten is still free. Free seats can be scattered, so a group may still not find places together." />}
        {d.comfort_score.left_pct != null ? (
          <Card icon="volume" title="Is it quiet enough?" metric={d.comfort_score} pct={d.comfort_score.value}
            value={`${Math.round(d.comfort_score.value)} % of seated time`}
            detail={`${Math.round(d.comfort_score.left_pct)} % of visitors leave because it is too loud${db != null ? ` · ${Math.round(db)} dB on average, ${soundLike(db)}` : ""}`}
            explain="How much of the time people sit there is no louder than they themselves put up with: a studier needs it quieter than a group on a break. Above 90 % is good, below 75 % needs attention." />
        ) : (
          <Card icon="volume" title="How calm does it feel?" metric={d.comfort_score} pct={d.comfort_score.value}
            value={`${Math.round(d.comfort_score.value)} / 100`} detail={db != null ? `about ${Math.round(db)} dB at lunch` : undefined}
            explain="An older score from the average loudness at lunch. Run the simulation again for the new measure." />
        )}
        {d.seats > 0 && <Card icon="layout" title="Is the space well used?" metric={d.space_utilization_pct} pct={d.space_utilization_pct.value}
          value={`${Math.round(d.space_utilization_pct.value)} % of seat time used`} detail="over the whole day"
          explain="Seats in use, added up over the day, compared with all seats over the day. Between 40 and 85 % is healthy." />}
        {(d as Dashboard & { wait_kind?: string }).wait_kind === "machines" ? (
          <Card icon="clock" title="How long is the wait at the machines?" metric={d.wait_min} pct={Math.min(100, (d.wait_min.value / 10) * 100)}
            value={`${d.wait_min.value.toFixed(1)} minutes`} detail="coffee, snacks and water, queue included"
            explain="Average time from joining a machine queue until done. Under 3 minutes feels quick." />
        ) : (
          <Card icon="clock" title="How long is the wait for food?" metric={d.wait_min} pct={Math.min(100, (d.wait_min.value / 10) * 100)}
            value={`${d.wait_min.value.toFixed(1)} minutes`} detail="from joining the queue to paying"
            explain="Average time from joining the counter queue until paying. Under 3 minutes feels quick." />
        )}
        <Card icon="exit" title="Did anyone give up and leave?" metric={d.turned_away_pct} pct={d.turned_away_pct.value}
          value={`${d.turned_away_pct.value.toFixed(1)} % of visitors`} detail="no seats together for their group, or the queue was too long"
          explain="Visitors who came in but left again because they found no seat for their group or the queue looked too long." />
        {d.stairs && (
          <Card icon="stairs" title="Is the staircase a bottleneck?" metric={d.stairs.peak_waiting}
            pct={Math.min(100, (d.stairs.peak_waiting.value / 10) * 100)}
            value={`${Math.round(d.stairs.peak_waiting.value)} ${Math.round(d.stairs.peak_waiting.value) === 1 ? "person" : "people"} waiting`} detail={`at the worst moment · about ${d.stairs.mean_delay_min.value.toFixed(1)} min per trip · ${Math.round(d.stairs.people_per_hour)} people per hour`}
            explain="The spiral stairs to the street are narrow and used both ways. People going up and down slow each other down and queue at busy times." />
        )}
      </div>

      <HourChart d={d} minute={m} />

      {d.advice.length > 0 && (
        <div className="db-advice">
          <h3>What could help</h3>
          <ul>{d.advice.map((a) => <li key={a}>{a}</li>)}</ul>
        </div>
      )}
    </section>
  );
}

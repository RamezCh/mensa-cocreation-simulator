import type { FoodResults as Food, Persona, PersonaKpi } from "../types";
import { PERSONA_FALLBACK } from "../util";
import { DIET_COLOR } from "./MenuEditor";

interface Props {
  food: Food;
  personas: Persona[];
  personaKpis: PersonaKpi[];
}

const REASON_LABEL: Record<string, string> = {
  diet: "no dish for their diet",
  budget: "nothing within their budget",
  queue: "queue too long for every dish they'd eat",
  taste: "didn't fancy any dish",
};

const short = (s: string, n = 26) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export default function FoodResults({ food, personas, personaKpis }: Props) {
  const maxSold = Math.max(1, ...food.dishes.map((d) => d.sold));
  const dishes = food.dishes.filter((d) => d.sold > 0 || d.category !== "soup");
  const matrixMax = Math.max(1, ...dishes.flatMap((d) => Object.values(d.by_persona)));
  const people = personaKpis.filter((pk) => dishes.some((d) => (d.by_persona[pk.persona_id] ?? 0) > 0.05));
  const reasons = Object.entries(food.no_match_reasons);
  const noMatch = reasons.reduce((a, [, v]) => a + v, 0);

  return (
    <div className="food-results">
      <h3>What people ate · {food.weekday} {food.date}</h3>
      <p className="muted small">Averages per simulated day. Turnover {food.revenue_eur.toFixed(0)} € (meals, soups, snacks and breakfasts).</p>

      <table className="score compact food-table">
        <thead><tr><th>Dish</th><th>diet</th><th>counter</th><th>€ students</th><th>sold / day</th><th className="bar-col">share</th></tr></thead>
        <tbody>
          {dishes.map((d) => (
            <tr key={d.dish_id}>
              <td title={d.name}>{short(d.name, 44)}</td>
              <td><i className="dot" style={{ background: DIET_COLOR[d.diet] }} /> {d.diet}{d.pork ? " · pork" : ""}</td>
              <td>{d.counters.join(", ")}</td>
              <td>{d.price_student.toFixed(2)}</td>
              <td>{Math.round(d.sold)}</td>
              <td className="bar-col">
                <div className="hbar"><div style={{ width: `${(100 * d.sold) / maxSold}%` }} /></div>
                <span className="small">{d.share_pct.toFixed(0)} %</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="food-grid">
        <div>
          <h4>Counters</h4>
          <table className="score compact">
            <thead><tr><th>Counter</th><th>serves</th><th>served</th><th>peak queue</th><th>busy %</th></tr></thead>
            <tbody>
              {Object.entries(food.slots).map(([sl, s]) => (
                <tr key={sl}>
                  <td>{sl} <span className="muted small">({s.lines} line{s.lines > 1 ? "s" : ""})</span></td>
                  <td className="small">{s.dishes.map((n) => short(n, 22)).join(" · ") || "–"}</td>
                  <td>{Math.round(s.served)}</td>
                  <td>{s.peak_queue}</td>
                  <td className={s.utilization_lunch_pct > 85 ? "bad" : ""}>{s.utilization_lunch_pct}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div>
          <h4>By diet</h4>
          <table className="score compact">
            <thead><tr><th>Diet</th><th>people</th><th>found a meal</th><th>nothing for them</th><th>left Mensa</th><th>wait min</th></tr></thead>
            <tbody>
              {food.diets.map((d) => (
                <tr key={d.diet}>
                  <td title={d.label}>{d.label.split(" (")[0]}</td>
                  <td>{Math.round(d.people)}</td>
                  <td>{Math.round(d.bought_meal)}</td>
                  <td className={d.no_match_pct > 15 ? "bad" : ""}>{Math.round(d.no_match)} <span className="muted small">({d.no_match_pct.toFixed(0)} %)</span></td>
                  <td>{Math.round(d.left_mensa)}</td>
                  <td>{d.mean_wait_min ?? "–"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <h4>Why people found nothing ({Math.round(noMatch)} people)</h4>
      <div className="reason-row">
        {reasons.map(([k, v]) => (
          <div key={k} className="reason">
            <b>{Math.round(v)}</b>
            <span className="small">{REASON_LABEL[k] ?? k}</span>
          </div>
        ))}
      </div>
      <p className="muted small">Depending on the persona, they then leave the Mensa, buy a snack instead, or (in a group) sit with their friends without food.</p>

      <h4>Who ate what</h4>
      <div className="matrix-wrap">
        <table className="matrix">
          <thead>
            <tr><th />{dishes.map((d) => <th key={d.dish_id} title={d.name}><span>{short(d.name, 18)}</span></th>)}<th>spend €</th><th>left, nothing for them %</th></tr>
          </thead>
          <tbody>
            {people.map((pk) => {
              const i = personas.findIndex((p) => p.persona_id === pk.persona_id);
              const color = personas[i]?.color ?? PERSONA_FALLBACK[Math.max(0, i) % 8];
              return (
                <tr key={pk.persona_id}>
                  <th><i className="dot" style={{ background: color }} /> {pk.name}</th>
                  {dishes.map((d) => {
                    const v = d.by_persona[pk.persona_id] ?? 0;
                    const a = v / matrixMax;
                    return (
                      <td key={d.dish_id} style={{ background: `rgba(233,164,0,${(0.08 + 0.72 * a).toFixed(2)})`, color: a > 0.6 ? "#1d1d1d" : undefined }}>
                        {v >= 0.5 ? Math.round(v) : ""}
                      </td>
                    );
                  })}
                  <td>{pk.mean_spend_eur?.toFixed(2) ?? "–"}</td>
                  <td>{pk.left_nothing_suitable_pct?.toFixed(1) ?? "–"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

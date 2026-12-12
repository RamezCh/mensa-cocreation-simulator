import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import type { ActivityStep, Persona } from "../types";
import { clockToMin, clone, download, minToClock, PERSONA_FALLBACK, STATION_KINDS, STATION_LABEL, TASK_LABEL, TASKS } from "../util";
import { Icon } from "../icons";
import { useUnsavedWarning } from "../hooks";
import { useDialog } from "./Dialog";

interface Props {
  personas: Persona[];
  onSave: (p: Persona[]) => Promise<void>;
  onReset: () => Promise<void>;
}

const NEW_PERSONA: Persona = {
  persona_id: "P_NEW",
  name: "New persona",
  color: "#9D755D",
  daily_group_count_mean: 10,
  arrival_windows: [{ start_min: 180, end_min: 300, weight: 1 }],
  group_size_probs: { "1": 0.5, "2": 0.5 },
  activity_sequence: [{ task: "eat", dwell_mean_min: 30, dwell_std_min: 5 }],
  noise_limit_db: 65,
  needs_power: false,
  needs_writable_surface: false,
  needs_call_pod: false,
  balk_patience_min: 3,
  stress_patience_min: 10,
  queue_patience_min: 12,
  category: "Bachelor student",
  side_station_prob: 0.4,
  menu_weights: { main: 0.6, veg: 0.15, special: 0.1, pasta: 0.15 },
  diet_mix: { anything: 0.5, no_pork: 0.05, halal_kosher: 0.13, vegetarian: 0.2, vegan: 0.12 },
  max_spend_eur: 4.5,
  price_sensitivity: 0.35,
  taste: { junk: 0.5, pasta: 0.3, sweet: 0, asian: 0.2, hearty: 0.2, healthy: 0.2, meat: 0.4 },
  soup_prob: 0.15,
  pickiness: 0,
  no_match_leave_prob: 0.5,
  seat_preferences: { anywhere: 0.3, near_exit: 0.1, near_entrance: 0.1, near_food: 0.1, quiet_back: 0.15, by_the_wall: 0.15, lounge: 0.1 },
  station_probs: { bakery: 0.2, dessert: 0.25, yoghurt: 0.15, cake: 0.1, fruit: 0.15, coffee: 0.15, salad: 0.2, soup: 0.15, water: 0.3 },
};

function Field({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  return (
    <label className="pfield" title={hint}>
      <span>{label}</span>
      {children}
    </label>
  );
}

const DIETS: [string, string, string][] = [
  ["anything", "eats anything", "No restrictions"],
  ["no_pork", "no pork", "Everything except pork"],
  ["halal_kosher", "halal / kosher", "The menu has no halal or kosher label, so they eat vegan, vegetarian or fish"],
  ["vegetarian", "vegetarian", "Vegetarian or vegan dishes"],
  ["vegan", "vegan", "Vegan dishes only"],
];

const TASTES: [string, string][] = [
  ["junk", "fast food (pizza, burger, fries)"], ["pasta", "pasta & noodles"], ["asian", "curry & asian"], ["hearty", "hearty"],
  ["healthy", "light & healthy"], ["sweet", "sweet mains"], ["meat", "meat & fish"],
];

const SEAT_PREFS: [string, string][] = [
  ["anywhere", "anywhere"], ["near_exit", "near the exit"], ["near_entrance", "near the entrance"], ["near_food", "near the food"],
  ["quiet_back", "quiet, at the back"], ["by_the_wall", "along a wall"], ["lounge", "sofas / lounge"],
];

export default function PersonaEditor({ personas, onSave, onReset }: Props) {
  const dialog = useDialog();
  const [draft, setDraft] = useState<Persona[]>(personas);
  const [sel, setSel] = useState(0);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const [showJson, setShowJson] = useState(false);
  const [json, setJson] = useState("");
  const [sets, setSets] = useState<{ name: string; n_personas: number }[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => { setDraft(personas); setSel(0); }, [personas]);
  useEffect(() => { api.personaSets().then(setSets).catch(() => setSets([])); }, []);
  useEffect(() => { if (showJson) setJson(JSON.stringify(draft, null, 2)); }, [showJson, draft]);

  const dirty = useMemo(() => JSON.stringify(draft) !== JSON.stringify(personas), [draft, personas]);
  useUnsavedWarning(dirty);
  const p = draft[sel];
  const flash = (t: string) => { setMsg(t); setTimeout(() => setMsg(""), 3000); };
  const set = (patch: Partial<Persona>) => setDraft(draft.map((x, i) => (i === sel ? { ...x, ...patch } : x)));
  const uniqueId = (base: string) => {
    const ids = new Set(draft.map((x) => x.persona_id));
    let id = base, k = 2;
    while (ids.has(id)) id = `${base}_${k++}`;
    return id;
  };

  const validate = (list: Persona[]) => {
    const ids = list.map((x) => x.persona_id);
    if (new Set(ids).size !== ids.length) return "Persona ids must be unique.";
    for (const x of list) {
      if (!/^[A-Za-z0-9_-]+$/.test(x.persona_id)) return `Id "${x.persona_id}" may only use letters, digits, _ and -.`;
      if (!x.arrival_windows.length) return `${x.name}: needs at least one arrival window.`;
      if (!x.activity_sequence.length && !(x.activity_variants ?? []).length) return `${x.name}: needs at least one activity.`;
      if (!Object.values(x.group_size_probs).some((v) => v > 0)) return `${x.name}: group sizes need a probability > 0.`;
    }
    return "";
  };

  const saveAll = async (list = draft) => {
    const v = validate(list);
    if (v) { setErr(v); return; }
    setErr("");
    try { await onSave(list); flash("Saved on the server — used by every future run, also after restarting the app."); }
    catch (e: any) { setErr(e.message); }
  };

  if (!p) return <div className="empty">No personas. <button onClick={() => setDraft([clone(NEW_PERSONA)])}>Add one</button></div>;

  const steps = p.activity_variants?.length ? null : p.activity_sequence;
  const setStep = (i: number, patch: Partial<ActivityStep>) =>
    set({ activity_sequence: p.activity_sequence.map((st, k) => (k === i ? { ...st, ...patch } : st)) });
  const sizes = ["1", "2", "3", "4", "5", "6"];

  return (
    <div className="personas">
      <div className="row between">
        <h3>Personas {dirty && <span className="badge warn">unsaved changes</span>}</h3>
        <div className="row">
          {msg && <span className="ok small">{msg}</span>}
          <button className="primary" onClick={() => saveAll()} disabled={!dirty}>Save personas</button>
        </div>
      </div>
      <p className="muted small">
        Personas are stored on the server (<code>backend/storage/personas.json</code>) and survive restarts. Every simulation run also keeps a
        copy of the personas it used. Save named <b>persona sets</b> (e.g. "survey WS 26/27", "exam week") to switch between scenarios.
      </p>
      <div className="row persona-toolbar">
        <button onClick={() => { const n = { ...clone(NEW_PERSONA), persona_id: uniqueId("P_NEW") }; setDraft([...draft, n]); setSel(draft.length); }}>+ Add persona</button>
        <button onClick={() => { const c = { ...clone(p), persona_id: uniqueId(p.persona_id + "_COPY"), name: p.name + " (copy)" }; setDraft([...draft, c]); setSel(draft.length); }}>Duplicate</button>
        <button className="danger" disabled={draft.length <= 1} onClick={async () => {
          if (!(await dialog.confirm({ title: "Remove this persona?", body: `"${p.name}" is removed from the list. Nothing changes until you save.`, ok: "Remove", danger: true }))) return;
          setDraft(draft.filter((_, i) => i !== sel)); setSel(Math.max(0, sel - 1));
        }}>Delete</button>
        <span className="sep" />
        <button onClick={() => download("personas.json", JSON.stringify(draft, null, 2))}>Export JSON</button>
        <button onClick={() => fileRef.current?.click()}>Import JSON</button>
        <input ref={fileRef} type="file" accept=".json" hidden onChange={async (e) => {
          const f = e.target.files?.[0]; e.target.value = "";
          if (!f) return;
          try { const list = JSON.parse(await f.text()); if (!Array.isArray(list)) throw new Error("expected a JSON array"); setDraft(list); setSel(0); flash("Imported — review and press Save."); }
          catch (er: any) { setErr(`Import failed: ${er.message}`); }
        }} />
        <span className="sep" />
        <select value="" onChange={async (e) => {
          const n = e.target.value; if (!n) return;
          if (dirty && !(await dialog.confirm({ title: "Load this persona set?", body: "Your unsaved changes to the current personas will be replaced.", ok: "Load", danger: true }))) return;
          setDraft(await api.personaSet(n)); setSel(0); flash(`Loaded set "${n}" — press Save to use it for runs.`);
        }} aria-label="Load persona set">
          <option value="">Load persona set…</option>
          {sets.map((s) => <option key={s.name} value={s.name}>{s.name} ({s.n_personas})</option>)}
        </select>
        <button onClick={async () => {
          const n = await dialog.prompt({
            title: "Save the personas as a set", label: "Set name", value: "my_scenario", ok: "Save",
            body: "Use letters, digits, _ or -. A set with the same name is replaced.",
            validate: (v) => (/^[A-Za-z0-9_-]+$/.test(v) ? null : "Use only letters, digits, _ or -."),
          });
          if (!n) return;
          try { await api.savePersonaSet(n.replace(/[^A-Za-z0-9_-]/g, "_"), draft); setSets(await api.personaSets()); flash(`Saved set "${n}".`); }
          catch (er: any) { setErr(er.message); }
        }}>Save as set…</button>
        {sets.length > 0 && (
          <select value="" aria-label="Delete a persona set" onChange={async (e) => {
            const n = e.target.value; if (!n) return;
            if (!(await dialog.confirm({ title: "Delete this persona set?", body: `"${n}" will be deleted. This cannot be undone.`, ok: "Delete", danger: true }))) return;
            try { await api.deletePersonaSet(n); setSets(await api.personaSets()); flash(`Deleted set "${n}".`); } catch (er: any) { setErr(er.message); }
          }}>
            <option value="">Delete a set…</option>
            {sets.map((s) => <option key={s.name} value={s.name}>{s.name}</option>)}
          </select>
        )}
        <button onClick={async () => {
          if (await dialog.confirm({ title: "Restore the built-in personas?", body: "Your saved personas will be replaced.", ok: "Restore", danger: true })) await onReset();
        }}>Reset to seed</button>
      </div>
      {err && <div className="issue error">{err}</div>}

      <div className="persona-grid">
        <div className="persona-list">
          {draft.map((x, i) => (
            <button key={i} className={`persona-item ${i === sel ? "on" : ""}`} onClick={() => setSel(i)}>
              <i className="dot" style={{ background: x.color ?? PERSONA_FALLBACK[i % 8] }} />
              <span><b>{x.name}</b><br /><span className="muted small">{x.persona_id} · {x.daily_group_count_mean} groups/day</span></span>
            </button>
          ))}
        </div>

        <div className="persona-form">
          <h4>Identity</h4>
          <div className="pgrid">
            <Field label="Name"><input value={p.name} onChange={(e) => set({ name: e.target.value })} /></Field>
            <Field label="Who" hint="Group used in charts and the live view">
              <input list="persona-categories" value={p.category ?? ""} placeholder="e.g. PhD" onChange={(e) => set({ category: e.target.value })} />
              <datalist id="persona-categories">
                {["Bachelor student", "Master student", "PhD", "Staff", "Professor", "External", "Mixed"].map((c) => <option key={c} value={c} />)}
              </datalist>
            </Field>
            <Field label="Id"><input value={p.persona_id} onChange={(e) => set({ persona_id: e.target.value.replace(/[^A-Za-z0-9_-]/g, "_") })} /></Field>
            <Field label="Colour"><input type="color" value={p.color ?? "#888888"} onChange={(e) => set({ color: e.target.value })} /></Field>
            <Field label="Groups per day" hint="Mean of a Poisson draw per simulated day"><input type="number" min={0} step={1} value={p.daily_group_count_mean} onChange={(e) => set({ daily_group_count_mean: +e.target.value })} /></Field>
          </div>

          <h4>When they arrive</h4>
          {p.arrival_windows.map((w, i) => (
            <div key={i} className="row">
              <input type="time" step={300} value={minToClock(w.start_min)} onChange={(e) => set({ arrival_windows: p.arrival_windows.map((x, k) => k === i ? { ...x, start_min: clockToMin(e.target.value) } : x) })} />
              <span className="small">to</span>
              <input type="time" step={300} value={minToClock(w.end_min)} onChange={(e) => set({ arrival_windows: p.arrival_windows.map((x, k) => k === i ? { ...x, end_min: clockToMin(e.target.value) } : x) })} />
              <span className="small">weight</span>
              <input type="number" step={0.1} min={0} style={{ width: 64 }} value={w.weight} onChange={(e) => set({ arrival_windows: p.arrival_windows.map((x, k) => k === i ? { ...x, weight: +e.target.value } : x) })} />
              <button className="icon" title="Remove window" onClick={() => set({ arrival_windows: p.arrival_windows.filter((_, k) => k !== i) })}><Icon name="close" size={14} /></button>
            </div>
          ))}
          <button className="small-btn" onClick={() => set({ arrival_windows: [...p.arrival_windows, { start_min: 180, end_min: 240, weight: 1 }] })}>+ Arrival window</button>

          <h4>Group size probabilities</h4>
          <div className="row">
            {sizes.map((k) => (
              <label key={k} className="pfield tiny"><span>{k} {k === "1" ? "person" : "people"}</span>
                <input type="number" step={0.05} min={0} max={1} value={p.group_size_probs[k] ?? 0}
                  onChange={(e) => { const g = { ...p.group_size_probs, [k]: +e.target.value }; if (!+e.target.value) delete g[k]; set({ group_size_probs: g }); }} />
              </label>
            ))}
          </div>

          <h4>What they do (in order)</h4>
          {steps ? (
            <>
              {steps.map((st, i) => (
                <div key={i} className="row step-row">
                  <select value={st.task} onChange={(e) => setStep(i, { task: e.target.value })}>
                    {TASKS.map((t) => <option key={t} value={t}>{TASK_LABEL[t]}</option>)}
                  </select>
                  <span className="small">for</span>
                  <input type="number" min={5} style={{ width: 60 }} value={st.dwell_mean_min} onChange={(e) => setStep(i, { dwell_mean_min: +e.target.value })} />
                  <span className="small">± </span>
                  <input type="number" min={0} style={{ width: 52 }} value={st.dwell_std_min} onChange={(e) => setStep(i, { dwell_std_min: +e.target.value })} />
                  <span className="small">min · chance</span>
                  <input type="number" min={0} max={1} step={0.05} style={{ width: 60 }} value={st.probability ?? 1} onChange={(e) => setStep(i, { probability: +e.target.value })} />
                  <span className="small">buys</span>
                  <select value={st.purchase ?? ""} onChange={(e) => setStep(i, { purchase: (e.target.value || null) as ActivityStep["purchase"] })}>
                    <option value="">default</option><option value="meal">meal</option><option value="snack">snack / coffee</option><option value="none">nothing</option>
                  </select>
                  <button className="icon" title="Remove step" onClick={() => set({ activity_sequence: steps.filter((_, k) => k !== i) })}><Icon name="close" size={14} /></button>
                </div>
              ))}
              <button className="small-btn" onClick={() => set({ activity_sequence: [...steps, { task: "solo_study", dwell_mean_min: 60, dwell_std_min: 10 }] })}>+ Activity</button>
            </>
          ) : (
            <p className="muted small">This persona uses alternative activity sequences (<code>activity_variants</code>) — edit them in the JSON below.</p>
          )}

          <h4>Comfort & needs</h4>
          <div className="pgrid">
            <Field label="Noise limit (dB)" hint="Above this level they get stressed"><input type="number" step={0.5} value={p.noise_limit_db} onChange={(e) => set({ noise_limit_db: +e.target.value })} /></Field>
            <Field label="Leaves after (stressed min)"><input type="number" min={1} value={p.stress_patience_min ?? 10} onChange={(e) => set({ stress_patience_min: +e.target.value })} /></Field>
            <Field label="Seat search patience (min)"><input type="number" min={0} value={p.balk_patience_min} onChange={(e) => set({ balk_patience_min: +e.target.value })} /></Field>
            <Field label="Plate size (× normal)" hint="Self-service counters: 1.3 = piles it high (takes longer), 0.8 = small portion">
              <input type="number" step={0.05} min={0.3} max={3} value={p.portion_size ?? 1} onChange={(e) => set({ portion_size: +e.target.value })} /></Field>
            <Field label="Speed at counters & machines (× normal)" hint="Scooping, trays, cutlery, card top-up. 1.2 = quick and decisive, 0.8 = slow or undecided">
              <input type="number" step={0.05} min={0.3} max={3} value={p.scoop_speed ?? 1} onChange={(e) => set({ scoop_speed: +e.target.value })} /></Field>
            <Field label="Walking speed (m/s)" hint="Live view movement. 1.3 = normal, 1.0 = strolling / unfamiliar">
              <input type="number" step={0.05} min={0.4} max={2.5} value={p.walk_speed_mps ?? 1.3} onChange={(e) => set({ walk_speed_mps: +e.target.value })} /></Field>
            <Field label="Brings own lunch (0–1)" hint="Eats food from home: no counter, no cashier, nothing to return on the way out">
              <input type="number" step={0.01} min={0} max={1} value={p.own_food_prob ?? 0.05} onChange={(e) => set({ own_food_prob: +e.target.value })} /></Field>
            <Field label="Typical card balance (€)" hint="Average money on the Mensa card. Below the price of their food they must top up first">
              <input type="number" step={0.5} min={0} value={p.balance_mean_eur ?? 10} onChange={(e) => set({ balance_mean_eur: +e.target.value })} /></Field>
            <Field label="Has banknotes (0–1)" hint="Top-up machines take notes only, no coins or bank cards. Alone and without notes = leaves">
              <input type="number" step={0.05} min={0} max={1} value={p.has_cash_prob ?? 0.9} onChange={(e) => set({ has_cash_prob: +e.target.value })} /></Field>
            <Field label="Forgets to top up (0–1)" hint="Notices only at the cashier, tops up and queues at the cashier again">
              <input type="number" step={0.05} min={0} max={1} value={p.forget_topup_prob ?? 0.15} onChange={(e) => set({ forget_topup_prob: +e.target.value })} /></Field>
            <Field label="Pays the price for">
              <select value={p.price_group ?? "student"} onChange={(e) => set({ price_group: e.target.value as Persona["price_group"] })}>
                <option value="student">students</option><option value="staff">staff</option><option value="guest">guests</option>
              </select></Field>
            <Field label="Max queue wait (min)"><input type="number" min={1} value={p.queue_patience_min ?? 15} onChange={(e) => set({ queue_patience_min: +e.target.value })} /></Field>
            <Field label="Own voice level (dB, optional)"><input type="number" step={1} value={p.emission_db ?? ""} placeholder="by activity" onChange={(e) => set({ emission_db: e.target.value === "" ? undefined : +e.target.value })} /></Field>
          </div>
          <div className="checks">
            {([["needs_power", "Needs a power socket"], ["needs_writable_surface", "Needs a whiteboard / writable table"], ["needs_call_pod", "Prefers a call pod"]] as const).map(([k, t]) => (
              <label key={k} className="check"><input type="checkbox" checked={!!p[k]} onChange={(e) => set({ [k]: e.target.checked } as any)} /> {t}</label>
            ))}
          </div>

          <h4>Food: diet, budget and taste</h4>
          <p className="muted small">Used when a real menu is selected for the run. Every person in a group picks their own dish, so friends may queue at
            different counters and meet again at the table.</p>
          <p className="muted small">Diet mix: share of this persona's visitors with each diet (relative weights).</p>
          <div className="row">
            {DIETS.map(([k, lab, hint]) => (
              <label key={k} className="pfield tiny" title={hint}><span>{lab}</span>
                <input type="number" step={0.01} min={0} max={1} value={p.diet_mix?.[k] ?? 0}
                  onChange={(e) => set({ diet_mix: { ...(p.diet_mix ?? {}), [k]: +e.target.value } })} />
              </label>
            ))}
          </div>
          <div className="pgrid">
            <Field label="Spends at most (€, per lunch)" hint="Typical upper limit at their price group's prices; varies ±25 % per person">
              <input type="number" step={0.25} min={0} value={p.max_spend_eur ?? 4.5} onChange={(e) => set({ max_spend_eur: +e.target.value })} /></Field>
            <Field label="Price sensitivity" hint="How much a higher price puts them off. 0 = doesn't care, 0.5 = students counting coins">
              <input type="number" step={0.05} min={0} max={3} value={p.price_sensitivity ?? 0.35} onChange={(e) => set({ price_sensitivity: +e.target.value })} /></Field>
            <Field label="Also takes soup (0–1)" hint="Soup next to the main dish; served at a counter">
              <input type="number" step={0.05} min={0} max={1} value={p.soup_prob ?? 0.15} onChange={(e) => set({ soup_prob: +e.target.value })} /></Field>
            <Field label="Pickiness" hint="Higher = more often finds nothing they fancy today. 0 = normal, 1 = picky, -1 = eats whatever">
              <input type="number" step={0.1} min={-3} max={3} value={p.pickiness ?? 0} onChange={(e) => set({ pickiness: +e.target.value })} /></Field>
            <Field label="Leaves if nothing fits (0–1)" hint="Otherwise they buy a snack or coffee instead. In a group, people without a dish just come along">
              <input type="number" step={0.05} min={0} max={1} value={p.no_match_leave_prob ?? 0.5} onChange={(e) => set({ no_match_leave_prob: +e.target.value })} /></Field>
          </div>
          <p className="muted small">Taste: how much they like each kind of dish (0 = neutral, 1 = loves it, negative = avoids it). "Meat" only counts for people who eat meat.</p>
          <div className="row">
            {TASTES.map(([k, lab]) => (
              <label key={k} className="pfield tiny"><span>{lab}</span>
                <input type="number" step={0.1} min={-3} max={3} value={p.taste?.[k] ?? 0}
                  onChange={(e) => set({ taste: { ...(p.taste ?? {}), [k]: +e.target.value } })} />
              </label>
            ))}
          </div>
          <p className="muted small">Without a menu (fixed offerings per counter), they choose by these weights:</p>
          <div className="row">
            {["main", "veg", "special", "pasta"].map((k) => (
              <label key={k} className="pfield tiny"><span>{k}</span>
                <input type="number" step={0.05} min={0} max={1} value={p.menu_weights?.[k] ?? 0} onChange={(e) => set({ menu_weights: { ...(p.menu_weights ?? {}), [k]: +e.target.value } })} />
              </label>
            ))}
          </div>
          <p className="muted small">Where they like to sit (relative weights; each group picks one preference per visit):</p>
          <div className="row">
            {SEAT_PREFS.map(([k, lab]) => (
              <label key={k} className="num"><span>{lab}</span>
                <input type="number" step={0.05} min={0} value={p.seat_preferences?.[k] ?? 0}
                  onChange={(e) => set({ seat_preferences: { ...(p.seat_preferences ?? {}), [k]: +e.target.value } })} />
              </label>
            ))}
          </div>
          <p className="muted small">Chance to also visit each self-service station (cutlery & napkins are always picked up after paying for a tray;
            croissants are only sold before 11:00):</p>
          <div className="row">
            {STATION_KINDS.filter((k) => k !== "cutlery" && k !== "topup").map((k) => (
              <label key={k} className="pfield tiny"><span>{STATION_LABEL[k]}</span>
                <input type="number" step={0.05} min={0} max={1} value={p.station_probs?.[k] ?? 0} onChange={(e) => set({ station_probs: { ...(p.station_probs ?? {}), [k]: +e.target.value } })} />
              </label>
            ))}
          </div>
        </div>
      </div>

      <button className="small-btn" onClick={() => setShowJson(!showJson)}><Icon name={showJson ? "chevronDown" : "chevronRight"} size={14} /> Advanced: edit all personas as JSON</button>
      {showJson && (
        <>
          <textarea className="code" rows={20} value={json} onChange={(e) => setJson(e.target.value)} spellCheck={false} />
          <button onClick={() => {
            try { const list = JSON.parse(json); if (!Array.isArray(list)) throw new Error("expected a JSON array"); setDraft(list); setErr(""); flash("Applied — press Save personas."); }
            catch (e: any) { setErr(e.message); }
          }}>Apply JSON</button>
        </>
      )}
    </div>
  );
}

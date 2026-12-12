import { useEffect, useMemo, useState, type ReactNode } from "react";
import { api, type LayoutSummary, type SimParams } from "../api";
import type { Feature, Layout, MenuSummary, Persona, SimResult, ZonePreset } from "../types";
import { clone } from "../util";
import Floorplan from "./Floorplan";
import LiveView from "./LiveView";
import SimpleDashboard from "./SimpleDashboard";
import "./simple.css";
import { Icon, type IconName } from "../icons";

type PresetKey = NonNullable<Layout["preset"]>;
type PresetCard = { key: PresetKey; id: string; icon: IconName; title: string; text: string; group: "daily" | "architect"; num?: number };

const PRESETS: PresetCard[] = [
  { key: "mensa", id: "tu_mensa", icon: "food", title: "Mensa", text: "Lunch service: counter, queue and dining tables", group: "daily" },
  { key: "hackathon", id: "tu_hackathon", icon: "people", title: "Hackathon", text: "Team tables with power, a space to present", group: "daily" },
  { key: "empty", id: "tu_empty", icon: "layout", title: "Empty room", text: "Just the room, counter and doors — start from scratch", group: "daily" },
  { key: "quiet_active", id: "tu_quiet_active", icon: "book", title: "Quiet and active", num: 1, group: "architect",
    text: "A small group event and quiet individual activities take place side by side." },
  { key: "live_music", id: "tu_live_music", icon: "music", title: "Live music", num: 2, group: "architect",
    text: "The hub opens up for a live music event, with a central performance area and informal seating around it." },
  { key: "collab_work", id: "tu_collab_work", icon: "people", title: "Group and focused work", num: 3, group: "architect",
    text: "Shared tables support group work, while separate study nooks offer privacy for focused work." },
  { key: "games", id: "tu_games", icon: "paddle", title: "Games and recreation", num: 4, group: "architect",
    text: "Separate areas let students play table tennis, gather for small-group games, or relax at the same time." },
  { key: "talks", id: "tu_talks", icon: "presentation", title: "Talks and presentations", num: 5, group: "architect",
    text: "The hub becomes one shared gathering space, with audience seating arranged around a single stage." },
];

const ZONE_UI: Record<ZonePreset["kind"], { icon: IconName; hint: string }> = {
  calm: { icon: "leaf", hint: "Calm: quiet study, no calls" },
  loud: { icon: "volume", hint: "Loud: group work, calls and talking" },
};

const DAY_PARAMS: SimParams = {
  n_seeds: 20, base_seed: 42, absorption_gamma: null, ceiling_baffles: null,
  end_minute: 390, telemetry: "first_seed", demand_scale: null, playback: true,
};

function Help({ text }: { text: string }) {
  return (
    <span className="sm-help">
      <button type="button" className="sm-help-btn" aria-label={`Help: ${text}`} title={text}>?</button>
      <span className="sm-help-pop" role="tooltip">{text}</span>
    </span>
  );
}

function Step({ n, title, help, children }: { n: number; title: string; help?: string; children: ReactNode }) {
  return (
    <section className="sm-step">
      <h2><span className="sm-num">{n}</span>{title}{help && <Help text={help} />}</h2>
      {children}
    </section>
  );
}

function presetOf(l: Layout): PresetKey | null {
  if (l.preset) return l.preset;
  const card = PRESETS.find((p) => p.id === l.layout_id);
  if (card) return card.key;
  if (l.layout_id === "tu_mensa") return "mensa";
  if (l.layout_id === "tu_hackathon") return "hackathon";
  if (l.layout_id === "tu_empty") return "empty";
  return null;
}

function pickMenu(layout: Layout, menus: MenuSummary[]): string | null {
  if (layout.default_menu && menus.some((m) => m.menu_id === layout.default_menu)) return layout.default_menu;
  const mine = menus.filter((m) => m.mensa === "tu");
  const saved = mine.filter((m) => m.source === "saved").sort((a, b) => b.menu_id.localeCompare(a.menu_id));
  return (saved[0] ?? mine[0])?.menu_id ?? null;
}

export default function SimpleMode({ onAdvanced }: { onAdvanced: (editId?: string) => void }) {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [byPreset, setByPreset] = useState<Record<string, Layout>>({});
  const [mine, setMine] = useState<Layout[]>([]);
  const [personas, setPersonas] = useState<Persona[]>([]);
  const [menus, setMenus] = useState<MenuSummary[]>([]);
  const [chosen, setChosen] = useState<string | null>(null);
  const [zonesOn, setZonesOn] = useState<Record<string, boolean>>({});
  const [running, setRunning] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);
  const [result, setResult] = useState<SimResult | null>(null);
  const [resultLayout, setResultLayout] = useState<Layout | null>(null);
  const [resultKey, setResultKey] = useState("");
  const [minute, setMinute] = useState(0);

  const base = chosen ? byPreset[chosen] ?? null : null;
  const zones = base?.zone_presets ?? [];

  const select = (key: string, from: Record<string, Layout> = byPreset) => {
    const l = from[key];
    if (!l) return;
    setChosen(key);
    setZonesOn(Object.fromEntries((l.zone_presets ?? []).map((z) => [z.id, !!z.default_on])));
    setResult(null);
    setResultLayout(null);
    setRunError(null);
    setMinute(0);
  };

  useEffect(() => {
    (async () => {
      try {
        const [ls, ps, ms] = await Promise.all([api.layouts(), api.personas(), api.menus().catch(() => [] as MenuSummary[])]);
        setPersonas(ps);
        setMenus(ms);
        const wanted = new Set(PRESETS.map((p) => p.id));
        const ids = (ls as (LayoutSummary & { preset_group?: string })[])
          .filter((s) => s.preset_group === "tu" || wanted.has(s.layout_id))
          .map((s) => s.layout_id);
        const loaded = await Promise.all(ids.map((id) => api.layout(id).catch(() => null)));
        const found: Record<string, Layout> = {};
        const own: Layout[] = [];
        for (const l of loaded) {
          if (!l) continue;
          if (l.preset_group && l.preset_group !== "tu") continue;
          const k = presetOf(l);
          if (wanted.has(l.layout_id) && k) found[k] = l;
          else { found[l.layout_id] = l; own.push(l); }
        }
        for (const l of loaded) {
          const k = l ? presetOf(l) : null;
          if (l && k && !found[k]) found[k] = l;
        }
        setByPreset(found);
        setMine(own);
        const first = found.mensa ? "mensa" : (["hackathon", "empty"] as PresetKey[]).find((k) => found[k]);
        if (first) select(first, found);
      } catch (e: any) {
        setLoadError(e.message ?? String(e));
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const layout = useMemo<Layout | null>(() => {
    if (!base) return null;
    const ids = new Set(zones.map((z) => z.id));
    const features: Feature[] = base.room.features.filter((f) => !ids.has(f.id));
    for (const z of zones) {
      if (!zonesOn[z.id]) continue;
      features.push({ id: z.id, type: "zone", zone_kind: z.kind, label: z.label, x: z.x, y: z.y, width_m: z.width_m, depth_m: z.depth_m });
    }
    return { ...base, room: { ...base.room, features } };
  }, [base, zones, zonesOn]);

  const setupKey = JSON.stringify([chosen, zonesOn]);
  const stale = !!result && resultKey !== setupKey;

  const run = async () => {
    if (!layout || running) return;
    setRunning(true);
    setRunError(null);
    try {
      const menuId = pickMenu(layout, menus);
      const menu = menuId ? await api.menu(menuId).catch(() => null) : null;
      const r = await api.simulate(layout, { ...DAY_PARAMS, menu_day: 0 }, menu);
      setResult(r);
      setResultLayout(clone(layout));
      setResultKey(setupKey);
      setMinute(0);
    } catch (e: any) {
      setRunError(e.message ?? String(e));
    } finally {
      setRunning(false);
    }
  };

  const showReplay = !!(result && resultLayout && result.playback);

  return (
    <div className="simple">
      <header className="sm-bar">
        <div className="sm-title">
          <b>Mensa Co-Creation Simulator</b>
          <span>TU Mensa Cafeteria</span>
        </div>
        <button type="button" className="sm-arch" onClick={() => onAdvanced()} title="Open the full editor with all settings">
          Architect mode <Icon name="arrowRight" />
        </button>
      </header>

      <div className="sm-body">
        <div className="sm-side">
          {loadError && (
            <div className="sm-alert" role="alert">
              Could not reach the simulator ({loadError}). Please check that it is running, then reload this page.
            </div>
          )}

          <Step n={1} title="How will the room be used?" help="Pick a starting point. You can change it any time; the plan on the right updates straight away.">
            {(["daily", "architect"] as const).map((grp) => (
              <div key={grp} className="sm-group">
                {grp === "architect" && <h3 className="sm-sub">Architect's scenarios</h3>}
                <div className="sm-cards" role="radiogroup" aria-label={grp === "daily" ? "Everyday use" : "Architect's scenarios"}>
                  {PRESETS.filter((p) => p.group === grp).map((p) => {
                    const l = byPreset[p.key];
                    const label = l?.preset_label ?? p.title;
                    return (
                      <button key={p.key} type="button" role="radio" aria-checked={chosen === p.key}
                        className={`sm-card${chosen === p.key ? " on" : ""}`} disabled={!l || running}
                        onClick={() => select(p.key)}>
                        <span className="sm-card-icon" aria-hidden><Icon name={p.icon} size={22} /></span>
                        <span className="sm-card-text">
                          <b>{p.num ? <span className="sm-card-num">{p.num}</span> : null}{label}</b>
                          <span>{l ? (l.preset_text ?? p.text) : "Coming soon"}</span>
                          {l?.preset_tags && chosen === p.key && <span className="sm-tags">{l.preset_tags}</span>}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
            {mine.length > 0 && (
              <>
                <h3 className="sm-sub">Your plans</h3>
                <div className="sm-cards" role="radiogroup" aria-label="Your saved plans">
                  {mine.map((l) => (
                    <button key={l.layout_id} type="button" role="radio" aria-checked={chosen === l.layout_id}
                      className={`sm-card${chosen === l.layout_id ? " on" : ""}`} disabled={running}
                      onClick={() => select(l.layout_id)}>
                      <span className="sm-card-icon" aria-hidden><Icon name="file" size={22} /></span>
                      <span className="sm-card-text">
                        <b>{l.name ?? l.layout_id}</b>
                        <span>{`Your own plan${l.preset_label ? `, started from ${l.preset_label}` : ""}`}</span>
                      </span>
                    </button>
                  ))}
                </div>
              </>
            )}
            {base && (
              <button type="button" className="sm-edit" disabled={running} onClick={() => onAdvanced(base.layout_id)}>
                <Icon name="pencil" /> Open in Architect mode
                <span className="sm-edit-sub">Reshape walls and areas, drag in furniture, doors, stairs and more</span>
              </button>
            )}
            {loading && <p className="sm-muted">Loading rooms…</p>}
          </Step>

          {zones.length > 0 && (
            <Step n={2} title="Add areas" help="Switch areas on or off to see how they change noise, seating and comfort.">
              <div className="sm-chips">
                {zones.map((z) => {
                  const ui = ZONE_UI[z.kind] ?? ZONE_UI.calm;
                  const on = !!zonesOn[z.id];
                  return (
                    <button key={z.id} type="button" aria-pressed={on} disabled={running}
                      className={`sm-chip ${z.kind}${on ? " on" : ""}`}
                      onClick={() => setZonesOn({ ...zonesOn, [z.id]: !on })}>
                      <span className="sm-chip-icon" aria-hidden><Icon name={ui.icon} size={20} /></span>
                      <span className="sm-chip-text">
                        <b>{z.label}</b>
                        <span>{ui.hint}</span>
                      </span>
                      <span className="sm-chip-state">{on ? "On" : "Off"}</span>
                    </button>
                  );
                })}
              </div>
            </Step>
          )}

          <Step n={zones.length > 0 ? 3 : 2} title="See what happens" help="We simulate a full day of visitors and show how busy, loud and comfortable the room gets.">
            <button type="button" className="sm-go" onClick={run} disabled={!layout || running}>
              {running ? "Simulating a day of visitors…" : result ? "Simulate again" : "Simulate a day"}
            </button>
            {running && (
              <div className="sm-progress" role="status">
                <span className="sm-spinner" aria-hidden />
                <span>This usually takes a few seconds.</span>
              </div>
            )}
            {stale && !running && <p className="sm-note">You changed the setup. Press the button again to update the results.</p>}
            {runError && <div className="sm-alert" role="alert">The simulation did not work: {runError}</div>}
          </Step>
        </div>

        <div className={`sm-main${result?.dashboard ? " with-dash" : ""}`}>
          <div className="sm-plan">
            <div className="sm-plan-head">
              <h2>{showReplay ? "A day in the room" : "Floor plan"}</h2>
              {showReplay && <span className="sm-muted">Press play to watch the day.</span>}
              {!showReplay && layout && <span className="sm-muted">{layout.preset_label ?? layout.name}</span>}
            </div>
            {showReplay && result && resultLayout ? (
              <LiveView result={result} layout={resultLayout} personas={personas} onMinute={setMinute} simple />
            ) : layout ? (
              <div className="sm-plan-box">
                <Floorplan layout={layout} selection={null} onSelect={() => {}} editable={false}
                  overlay="none" period="lunch" validation={null} result={null} minute={240} />
              </div>
            ) : (
              <div className="sm-empty">{loading ? "Loading…" : "Pick how the room will be used to see its plan."}</div>
            )}
          </div>
          {result?.dashboard && (
            <div className="sm-dash">
              <SimpleDashboard dashboard={result.dashboard} minute={minute} />
            </div>
          )}
        </div>
      </div>

      {running && <div className="sm-busy" aria-hidden />}
    </div>
  );
}

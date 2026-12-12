import { useEffect, useMemo, useState } from "react";
import { api } from "../api";
import type { Dish, DishCategory, DishDiet, Layout, Menu, MenuSummary } from "../types";
import { clone, download, foodSlots } from "../util";
import { Icon } from "../icons";
import { useUnsavedWarning } from "../hooks";
import { useDialog } from "./Dialog";

interface Props {
  menus: MenuSummary[];
  menu: Menu | null;
  day: number;
  layout: Layout | null;
  onSelect: (id: string | null) => void;
  onDay: (d: number) => void;
  onSaved: (m: Menu) => Promise<void>;
  onDeleted: () => Promise<void>;
  notify: (t: string, kind?: "ok" | "error") => void;
}

const CAT_LABEL: Record<DishCategory, string> = { main: "main dish", special: "special (Aktion)", soup: "soup", extra: "topping / extra" };
const DIET_LABEL: Record<DishDiet, string> = { vegan: "vegan", vegetarian: "vegetarian", fish: "fish", meat: "meat" };
export const DIET_COLOR: Record<DishDiet, string> = { vegan: "#2e7d32", vegetarian: "#7cb342", fish: "#1e88e5", meat: "#c62828" };
const TAG_LIST = ["junk", "pasta", "asian", "hearty", "healthy", "sweet"];

function slugify(s: string) {
  return s.normalize("NFKD").replace(/[^\w\s-]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 48) || "dish";
}

export default function MenuEditor({ menus, menu, day, layout, onSelect, onDay, onSaved, onDeleted, notify }: Props) {
  const dialog = useDialog();
  const [draft, setDraft] = useState<Menu | null>(menu);
  const [busy, setBusy] = useState("");
  const [preview, setPreview] = useState<{ by_slot: Record<string, string[]>; counters: Record<string, string[]>; slots: Record<string, number> } | null>(null);

  useEffect(() => setDraft(menu ? clone(menu) : null), [menu]);
  const dirty = useMemo(() => JSON.stringify(draft) !== JSON.stringify(menu), [draft, menu]);
  useUnsavedWarning(dirty);
  const slots = useMemo(() => (layout ? foodSlots(layout) : []), [layout]);
  const d = draft?.days[Math.min(day, (draft?.days.length ?? 1) - 1)];
  const summary = menus.find((m) => m.menu_id === menu?.menu_id);

  useEffect(() => {
    if (!draft || !layout || !draft.days.length) { setPreview(null); return; }
    const h = setTimeout(() => api.menuPreview(layout, draft, day).then(setPreview).catch(() => setPreview(null)), 300);
    return () => clearTimeout(h);
  }, [draft, layout, day]);

  const setDish = (i: number, patch: Partial<Dish>) => {
    if (!draft || !d) return;
    const days = draft.days.map((dd, k) => (k === day ? { ...dd, dishes: dd.dishes.map((x, j) => (j === i ? { ...x, ...patch } : x)) } : dd));
    setDraft({ ...draft, days });
  };
  const setDishes = (dishes: Dish[]) => {
    if (!draft) return;
    setDraft({ ...draft, days: draft.days.map((dd, k) => (k === day ? { ...dd, dishes } : dd)) });
  };

  const doImport = async (mensa: string) => {
    setBusy(mensa);
    try {
      const m = await api.importMenu(mensa);
      await onSaved(m);
      notify(`Imported ${m.days.length} days from studierendenWERK`);
    } catch (e: any) {
      notify(`Import failed: ${e.message}. You can still use the built-in sample weeks.`, "error");
    } finally {
      setBusy("");
    }
  };

  const save = async () => {
    if (!draft) return;
    try {
      await api.saveMenu(draft);
      await onSaved(draft);
      notify("Menu saved");
    } catch (e: any) {
      notify(e.message, "error");
    }
  };

  return (
    <div className="menu-editor">
      <div className="pe-head">
        <h2>Menu</h2>
        <p className="muted small">
          Real menus decide what each counter serves. Every visitor picks a dish that fits their diet and budget and that they like, then queues at the
          counter serving it. Friends often split up and meet again at a table. If nothing fits, they buy a snack, come along without food or leave
          the Mensa. Pick the menu and the day for a run under <b>Simulation</b> in <b>Architect</b>.
        </p>
      </div>
      <div className="row wrap">
        <label className="num"><span>Menu</span>
          <select value={menu?.menu_id ?? ""} onChange={async (e) => {
            const id = e.target.value || null;
            if (dirty && !(await dialog.confirm({ title: "Discard unsaved menu changes?", body: "Switching menus throws away your changes to this one.", ok: "Discard", danger: true }))) return;
            onSelect(id);
          }}>
            <option value="">No menu (fixed offering per counter)</option>
            {menus.map((m) => <option key={m.menu_id} value={m.menu_id}>{m.name}{m.source === "sample" ? " (built-in)" : ""}</option>)}
          </select>
        </label>
        <button onClick={() => doImport("bht")} disabled={!!busy}>{busy === "bht" ? "Loading…" : "Load current BHT menu"}</button>
        <button onClick={() => doImport("tu")} disabled={!!busy}>{busy === "tu" ? "Loading…" : "Load current TU menu"}</button>
        {draft && <button className="primary" disabled={!dirty} onClick={save}>Save changes</button>}
        {draft && <button onClick={() => download(`${draft.menu_id}.json`, JSON.stringify(draft, null, 2))}>Download JSON</button>}
        {draft && summary?.source === "saved" && (
          <button className="danger" onClick={async () => {
            if (!(await dialog.confirm({ title: "Delete this menu?", body: `"${draft.name}" will be deleted. This cannot be undone.`, ok: "Delete", danger: true }))) return;
            try { await api.deleteMenu(draft.menu_id); await onDeleted(); } catch (e: any) { notify(`Could not delete the menu: ${e.message}`, "error"); }
          }}>Delete</button>
        )}
      </div>
      {draft?.source_url && <p className="muted small">Source: <a href={draft.source_url} target="_blank" rel="noreferrer">{draft.source_url}</a></p>}

      {!draft ? (
        <p className="muted">Without a menu, each food counter serves its fixed <i>offering</i> (main, veg, special, pasta) and personas choose by their
          offering weights. Choose a built-in week or load the current one from the studierendenWERK website.</p>
      ) : (
        <>
          <div className="seg day-tabs">
            {draft.days.map((dd, k) => (
              <button key={k} className={k === day ? "on" : ""} onClick={() => onDay(k)}>{dd.weekday || "Day"} {dd.date}</button>
            ))}
          </div>

          {layout && (
            <div className="slot-cards">
              {slots.length === 0 && <p className="muted small">This layout has no food counters.</p>}
              {slots.map(([sl, n]) => (
                <div key={sl} className="slot-card">
                  <div className="slot-head">Counter {sl} <span className="muted small">· {n} line{n > 1 ? "s" : ""}</span></div>
                  {(preview?.by_slot[sl] ?? []).length ? (
                    <ul>{preview!.by_slot[sl].map((nm) => <li key={nm}>{nm}</li>)}</ul>
                  ) : <div className="muted small">nothing assigned</div>}
                </div>
              ))}
            </div>
          )}
          <p className="muted small">
            Counters are the food lines of <b>{layout?.name ?? "the layout"}</b>; lines with the same <i>counter</i> name serve the same dishes (set it
            per food line in <b>Architect</b>). Dishes without a counter are placed automatically: the most popular ones on the pairs, the rest on the
            single counters, soup where there is least demand. Click counter letters below to fix a dish to a counter.
          </p>

          <table className="score menu-table">
            <thead>
              <tr><th>Dish</th><th>kind</th><th>diet</th><th title="Contains pork">pork</th><th>€ students</th><th>€ staff</th><th>€ guests</th>
                <th title="Relative popularity before price, taste and queue are considered">popularity</th><th>tags</th><th>counter</th><th /></tr>
            </thead>
            <tbody>
              {d?.dishes.map((x, i) => (
                <tr key={x.dish_id} className={x.category === "extra" ? "muted" : ""}>
                  <td><input className="wide-input" value={x.name} onChange={(e) => setDish(i, { name: e.target.value })} />
                    {x.half_of && <div className="muted small">smaller portion of another dish</div>}</td>
                  <td><select value={x.category} onChange={(e) => setDish(i, { category: e.target.value as DishCategory })}>
                    {(Object.keys(CAT_LABEL) as DishCategory[]).map((c) => <option key={c} value={c}>{CAT_LABEL[c]}</option>)}</select></td>
                  <td><select value={x.diet} style={{ borderLeft: `4px solid ${DIET_COLOR[x.diet]}` }}
                    onChange={(e) => setDish(i, { diet: e.target.value as DishDiet, pork: e.target.value === "meat" ? x.pork : false })}>
                    {(Object.keys(DIET_LABEL) as DishDiet[]).map((c) => <option key={c} value={c}>{DIET_LABEL[c]}</option>)}</select></td>
                  <td><input type="checkbox" checked={x.pork} disabled={x.diet !== "meat"} onChange={(e) => setDish(i, { pork: e.target.checked })} /></td>
                  {(["student", "staff", "guest"] as const).map((k) => (
                    <td key={k}><input type="number" step={0.05} min={0} className="price" value={x.prices[k]}
                      onChange={(e) => setDish(i, { prices: { ...x.prices, [k]: +e.target.value } })} /></td>
                  ))}
                  <td><input type="number" step={0.05} min={0} className="price" value={x.popularity} onChange={(e) => setDish(i, { popularity: +e.target.value })} /></td>
                  <td className="tags">
                    {TAG_LIST.map((t) => (
                      <button key={t} className={`tag-chip ${x.tags.includes(t) ? "on" : ""}`}
                        onClick={() => setDish(i, { tags: x.tags.includes(t) ? x.tags.filter((q) => q !== t) : [...x.tags, t] })}>{t}</button>
                    ))}
                  </td>
                  <td className="tags">
                    {x.category === "extra" ? <span className="muted small">not sold alone</span> : slots.map(([sl]) => {
                      const fixed = x.counters.includes(sl);
                      const auto = !x.counters.length && (preview?.counters[x.dish_id] ?? []).includes(sl);
                      return (
                        <button key={sl} className={`tag-chip ${fixed ? "on" : auto ? "auto" : ""}`} title={fixed ? "Fixed to this counter" : auto ? "Placed here automatically" : "Fix to this counter"}
                          onClick={() => setDish(i, { counters: fixed ? x.counters.filter((q) => q !== sl) : [...x.counters, sl] })}>{sl}</button>
                      );
                    })}
                  </td>
                  <td><button className="icon" title="Remove dish" onClick={() => setDishes(d.dishes.filter((_, j) => j !== i))}><Icon name="close" size={14} /></button></td>
                </tr>
              ))}
            </tbody>
          </table>
          <button className="small-btn" onClick={() => {
            if (!d) return;
            const ids = new Set(d.dishes.map((q) => q.dish_id));
            let id = slugify("new dish"), k = 2;
            while (ids.has(id)) id = `new_dish_${k++}`;
            setDishes([...d.dishes, { dish_id: id, name: "New dish", category: "main", diet: "vegan", pork: false,
              prices: { student: 2.0, staff: 4.0, guest: 4.6 }, tags: [], popularity: 1.0, portion: 1, half_of: null, counters: [] }]);
          }}>+ Dish</button>
          <p className="muted small">
            Kind: <i>main</i> and <i>special</i> are lunch dishes, <i>soup</i> can be bought alone or next to a dish, <i>topping / extra</i> (grated cheese and
            the like) is ignored. Diet decides who can eat it: vegan → everyone; vegetarian → all except vegans; fish → also halal / kosher eaters; meat → only
            people who eat meat, and not those avoiding pork if marked. Tags match the personas' taste. Highlighted counter letters with a dashed border show
            the automatic placement.
          </p>
        </>
      )}
    </div>
  );
}

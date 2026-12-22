import type { Item, Layout, Placement, PlanSlot, Playback } from "./types";

/** Index of the furniture-plan slot in force at minute m (-1 when the layout has no plan by time of day). */
export function slotIndex(pb: Playback | null | undefined, m: number): number {
  const s = pb?.slots;
  if (!s?.length) return -1;
  let k = 0;
  for (let i = 0; i < s.length; i++) if (s[i].start <= m) k = i;
  return k;
}

/**
 * The furniture as it stands at minute m: the plan's slot (pieces moved, stored, modular chairs laid down or stood
 * up by staff), then the modular chairs visitors changed since that slot began (a rearrangement resets them).
 * Same rules as DaySimulation._next_plan_slot and ModulesMixin._set_form in the backend.
 */
export function itemsAt(pb: Playback | null | undefined, base: Item[], m: number): Item[] {
  if (!pb) return base;
  const k = slotIndex(pb, m);
  const slot = k >= 0 ? pb.slots![k] : null;
  let items = slot ? base.map((it, i) => slot.items[String(i)] ?? it) : base;
  const ev = pb.module_forms, specs = pb.module_specs;
  if (!ev?.length || !specs) return items;
  const from = slot ? slot.start : 0;
  let latest: Map<number, [number, number, number, number, number, number]> | null = null;
  for (const e of ev) {
    if (e[0] > m) break;
    if (e[0] < from) continue;
    (latest ??= new Map()).set(e[1], e);
  }
  if (!latest) return items;
  items = items.slice();
  for (const [i, [, , form, x, y, r]] of latest) {
    const it = items[i];
    if (!it) continue;
    items[i] = { ...it, ...(form ? specs.table : specs.chair), x_m: x, y_m: y, rotation_deg: r } as Item;
  }
  return items;
}

// ---------------------------------------------------------------------------------------------------------------
// Editing the plan in the Architect view. Mirrors slot_layout / module_specs in backend/app/engine/layout_prep.py.


const CHAIR_TASKS = ["solo_study", "call", "socialize", "eat"];

export function moduleSpecs(layout: Layout): { chair: Partial<Item>; table: Partial<Item> } {
  const close = layout.close_minute ?? 600;
  const ref = layout.items.find((it) => it.decor === "modular_chair" && it.modes.length);
  return {
    chair: {
      label: "Modular high-back chair", decor: "modular_chair", seating: undefined, chairs_one_side: false,
      dimensions_m: { width: 0.6, depth: 0.6, height: 2.0 },
      modes: ref ? ref.modes.map((m) => ({ ...m, allowed_tasks: [...m.allowed_tasks] }))
        : [{ name: "all_day", active_min: [0, close], seat_capacity: 1, allowed_tasks: [...CHAIR_TASKS] }],
    },
    table: {
      label: "Modular chair as table", decor: "modular_table", seating: "none", chairs_one_side: true,
      dimensions_m: { width: 2.0, depth: 0.6, height: 0.6 }, modes: [],
    },
  };
}

/** A modular chair that can change form (one laid down with ordinary chairs around it is a table, not a module). */
export function isModule(it: Item): boolean {
  if (it.stored) return false;
  if (it.decor === "modular_chair") return true;
  return it.decor === "modular_table" && !it.modes.some((m) => m.seat_capacity > 0);
}

export function baseLabel(it: Item): string {
  return (it.label || "Furniture").replace(/ \(in storage\)$/, "");
}

/** The layout as time slot k of its plan has it. */
export function slotView(layout: Layout, k: number): Layout {
  const slot = layout.schedule?.[k];
  if (!slot) return layout;
  const specs = moduleSpecs(layout);
  const items = layout.items.map((it) => {
    const pl = slot.placements[it.id];
    if (!pl) return it;
    let n: Item = { ...it };
    if (pl.x_m != null) n.x_m = pl.x_m;
    if (pl.y_m != null) n.y_m = pl.y_m;
    if (pl.rotation_deg != null) n.rotation_deg = pl.rotation_deg;
    if (pl.form) {
      const desk = pl.form === "table" && (it.label || "").toLowerCase().includes("desk");
      n = { ...n, ...(specs[pl.form] as Item), dimensions_m: { ...specs[pl.form].dimensions_m! }, modes: (specs[pl.form].modes ?? []).map((m) => ({ ...m })) };
      if (desk) n.label = "Modular chair as table (desk)";
    }
    if (pl.stored) n = { ...n, stored: true, modes: [], seating: "none", label: `${n.label || "Furniture"} (in storage)` };
    return n;
  });
  return { ...layout, items };
}

/**
 * An edit made on the view of time slot k, turned into that slot's placements. Moving and turning pieces is
 * recorded for the slot; adding or deleting furniture, resizing it or changing the room is not (that belongs to
 * the layout itself): then null.
 */
export function viewEditToPlan(base: Layout, k: number, edited: Layout): Layout | null {
  const slots = base.schedule ?? [];
  const slot = slots[k];
  if (!slot) return null;
  const view = slotView(base, k);
  if (edited.items.length !== view.items.length || JSON.stringify(edited.room) !== JSON.stringify(view.room)) return null;
  const placements: Record<string, Placement> = { ...slot.placements };
  for (let i = 0; i < view.items.length; i++) {
    const a = view.items[i], b = edited.items[i];
    if (a.id !== b.id) return null;
    const { x_m: ax, y_m: ay, rotation_deg: ar, ...restA } = a;
    const { x_m: bx, y_m: by, rotation_deg: br, ...restB } = b;
    if (JSON.stringify(restA) !== JSON.stringify(restB)) return null;
    if (ax !== bx || ay !== by || ar !== br) placements[a.id] = { ...placements[a.id], x_m: bx, y_m: by, rotation_deg: br };
  }
  return { ...base, schedule: slots.map((s, j) => (j === k ? { ...s, placements } : s)) };
}

export function setPlacement(base: Layout, k: number, id: string, pl: Placement | null): Layout {
  const slots = base.schedule ?? [];
  return {
    ...base,
    schedule: slots.map((s, j) => {
      if (j !== k) return s;
      const placements = { ...s.placements };
      if (pl) placements[id] = pl; else delete placements[id];
      return { ...s, placements };
    }),
  };
}

export function sortSlots(slots: PlanSlot[]): PlanSlot[] {
  return [...slots].sort((a, b) => a.start_min - b.start_min);
}

/** What staff change between two arrangements of the same furniture, in plain words. */
export function describeChanges(before: Item[], after: Item[]): string[] {
  const counts = new Map<string, number>();
  const add = (k: string) => counts.set(k, (counts.get(k) ?? 0) + 1);
  for (let i = 0; i < after.length; i++) {
    const a = before[i], b = after[i];
    if (!a || !b) continue;
    const name = baseLabel(a).replace(/ \((desk|sofa|cross|joined)\)$/, "").replace(/^Modular chair as table.*/, "Modular high-back chair");
    if (!a.stored && b.stored) add(`${name}|to the storage room`);
    else if (a.stored && !b.stored) add(`${name}|out of the storage room`);
    else if (a.decor === "modular_chair" && b.decor === "modular_table") add(`Modular high-back chair|laid down as a table`);
    else if (a.decor === "modular_table" && b.decor === "modular_chair") add(`Modular high-back chair|stood up as a chair`);
    else if (Math.hypot(a.x_m - b.x_m, a.y_m - b.y_m) > 0.05 || a.rotation_deg !== b.rotation_deg) add(`${name}|moved`);
  }
  return [...counts].map(([k, n]) => { const [name, what] = k.split("|"); return `${n} × ${name} ${what}`; });
}

/** Furniture in the storage room, by kind and stack. */
export function storageSummary(items: Item[]): { text: string[]; stacks: { x: number; y: number; n: number }[] } {
  const by = new Map<string, number>();
  const stacks = new Map<string, { x: number; y: number; n: number }>();
  for (const it of items) {
    if (!it.stored) continue;
    const name = baseLabel(it);
    by.set(name, (by.get(name) ?? 0) + 1);
    const key = `${it.x_m.toFixed(2)},${it.y_m.toFixed(2)}`;
    const s = stacks.get(key);
    if (s) s.n++; else stacks.set(key, { x: it.x_m, y: it.y_m, n: 1 });
  }
  const st = [...stacks.values()];
  return {
    text: [...by].map(([name, n]) => {
      const piles = st.filter((s) => items.some((it) => it.stored && baseLabel(it) === name && it.x_m.toFixed(2) === s.x.toFixed(2) && it.y_m.toFixed(2) === s.y.toFixed(2)));
      const stacked = piles.some((s) => s.n > 1);
      return `${n} × ${name}${stacked ? ` (${piles.length} stack${piles.length > 1 ? "s" : ""})` : ""}`;
    }),
    stacks: st,
  };
}

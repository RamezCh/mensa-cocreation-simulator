import type { Feature, FurniturePreset, Item, Layout, Vec } from "./types";
import { clone, nextFeatureId, nextId, round, STATION_KINDS, STATION_LABEL } from "./util";
import { ellipseOutline, rectOutline, withFeatureOutline, type Outline } from "./shapes";

/** What the library shows as a thumbnail. Drawn in Library.tsx as a small plan symbol. */
export type Glyph =
  | { kind: "rect"; w: number; d: number; tone?: string; seats?: number; tall?: boolean }
  | { kind: "circle"; w: number; tone?: string; seats?: number }
  | { kind: "door"; tag?: "in" | "out" }
  | { kind: "stairs"; tag?: "in" | "out" }
  | { kind: "spiral" }
  | { kind: "lift" }
  | { kind: "window" }
  | { kind: "column" }
  | { kind: "outlet" }
  | { kind: "area"; tone: string; dashed?: boolean; round?: boolean; solid?: boolean }
  | { kind: "service"; tone: string; lane?: boolean }
  | { kind: "curtain" }
  | { kind: "wall" };

export type GroupId = "access" | "circulation" | "structure" | "service" | "selfservice" | "furniture" | "acoustics" | "environment" | "custom";

export const GROUPS: { id: GroupId; label: string }[] = [
  { id: "access", label: "Entrances & exits" },
  { id: "circulation", label: "Stairs & lifts" },
  { id: "structure", label: "Structure" },
  { id: "service", label: "Food service" },
  { id: "selfservice", label: "Self-service stations" },
  { id: "furniture", label: "Furniture" },
  { id: "acoustics", label: "Acoustics" },
  { id: "environment", label: "Environment" },
  { id: "custom", label: "Your items" },
];

export interface PlaceCtx { layout: Layout; x: number; y: number }
export type Placed = { item: Item } | { feature: Feature } | { items: Item[] };

export interface LibEntry {
  id: string;
  group: GroupId;
  label: string;
  meta: string;
  keywords?: string;
  glyph: Glyph;
  make: (c: PlaceCtx) => Placed;
  /** Custom presets can be removed from the library. */
  removable?: boolean;
}

export const AREA_TONES: Record<string, { fill: string; stroke: string; label: string }> = {
  calm: { fill: "rgba(47,133,90,0.12)", stroke: "#2f855a", label: "Calm" },
  loud: { fill: "rgba(201,106,32,0.13)", stroke: "#c96a20", label: "Loud" },
  floor: { fill: "rgba(120,113,108,0.10)", stroke: "#8a837d", label: "Floor" },
  solid: { fill: "#d9d5cf", stroke: "#6b655f", label: "Solid" },
};

/** Muted finishes offered for floor and solid areas. */
export const FINISHES: { id: string; label: string; color: string }[] = [
  { id: "stone", label: "Stone", color: "#e7e4df" },
  { id: "wood", label: "Wood", color: "#e9dcc8" },
  { id: "carpet", label: "Carpet", color: "#d8dde6" },
  { id: "planting", label: "Planting", color: "#cfdcc6" },
  { id: "terrace", label: "Terrace", color: "#e2ddd2" },
  { id: "concrete", label: "Concrete", color: "#d4d4d2" },
];

const snap10 = (v: number) => round(Math.round(v * 10) / 10, 2);

function nearestWall(poly: Vec[], x: number, y: number) {
  let best = { i: 0, d: Infinity, px: x, py: y, t: 0, len: 0 };
  for (let i = 0; i < poly.length; i++) {
    const [x1, y1] = poly[i], [x2, y2] = poly[(i + 1) % poly.length];
    const dx = x2 - x1, dy = y2 - y1, L2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / L2));
    const px = x1 + t * dx, py = y1 + t * dy;
    const d = Math.hypot(x - px, y - py);
    if (d < best.d) best = { i, d, px, py, t, len: Math.sqrt(L2) };
  }
  return best;
}

function area(c: PlaceCtx, o: Outline, extra: Partial<Feature>): Placed {
  const id = nextFeatureId(c.layout, "Z");
  return { feature: withFeatureOutline({ id, type: "zone", ...extra }, o) };
}

function feat(c: PlaceCtx, letter: string, f: Omit<Feature, "id">): Placed {
  return { feature: { id: nextFeatureId(c.layout, letter), ...f } as Feature };
}

function itemFrom(c: PlaceCtx, p: FurniturePreset, extra: Partial<Item> = {}): Placed {
  return {
    item: {
      id: nextId(c.layout), label: p.label, x_m: snap10(c.x), y_m: snap10(c.y), rotation_deg: 0,
      ...(p.shape ? { shape: p.shape } : {}),
      ...((p as FurniturePreset & { decor?: Item["decor"]; color?: string }).decor ? { decor: (p as any).decor } : {}),
      ...((p as FurniturePreset & { color?: string }).color ? { color: (p as any).color } : {}),
      ...((p as any).chairs_one_side ? { chairs_one_side: true } : {}),   // e.g. a modular chair laid down as a table
      dimensions_m: { ...p.dimensions_m }, properties: { ...p.properties }, modes: clone(p.modes), ...extra,
    },
  };
}

function door(role?: "entrance" | "exit"): (c: PlaceCtx) => Placed {
  return (c) => {
    const w = nearestWall(c.layout.room.vertices_m, c.x, c.y);
    return feat(c, "D", { type: "entry_door", x: round(w.px, 2), y: round(w.py, 2), width_m: 1.6, ...(role ? { role, label: role === "entrance" ? "Entrance" : "Exit" } : {}) });
  };
}

function stairs(role: "entrance" | "exit" | "both"): (c: PlaceCtx) => Placed {
  return (c) => feat(c, "ST", {
    type: "stairs", label: role === "entrance" ? "Entrance stairs" : role === "exit" ? "Exit stairs" : "Stairs", role,
    x: snap10(c.x), y: snap10(c.y), width_m: 2, depth_m: 3.2, rotation_deg: 0,
  });
}

const seatsOf = (p: FurniturePreset) => Math.max(0, ...p.modes.map((m) => m.seat_capacity));
const isAcoustic = (p: FurniturePreset) => p.properties.is_call_pod || p.properties.acoustic_loss_db > 0 || p.dimensions_m.height >= 1.4;

function presetEntry(p: FurniturePreset, group: GroupId, removable = false): LibEntry {
  const d = p.dimensions_m, seats = seatsOf(p);
  const traits = [
    seats ? `${seats} seats` : "no seats",
    p.properties.has_power && "power",
    p.properties.has_writable_surface && "writable",
    p.properties.acoustic_loss_db > 0 && `−${p.properties.acoustic_loss_db} dB`,
  ].filter(Boolean).join(" · ");
  return {
    id: `preset:${p.preset_id}`, group, label: p.label, removable,
    meta: `${d.width} × ${d.depth} m · ${traits}`,
    keywords: `${p.preset_id} table chair seat`,
    glyph: p.shape === "circle"
      ? { kind: "circle", w: d.width, seats }
      : { kind: "rect", w: d.width, d: d.depth, seats, tall: d.height >= 1.4, tone: p.properties.is_call_pod ? "#e4ddef" : undefined },
    make: (c) => itemFrom(c, p),
  };
}

const PLANT_WALL: FurniturePreset = {
  preset_id: "plant_wall", label: "Plant wall",
  dimensions_m: { width: 2.0, depth: 0.45, height: 1.6 },
  properties: { is_moveable: true, has_power: false, has_writable_surface: false, is_call_pod: false, acoustic_loss_db: 4, circular_repo_item: false },
  modes: [],
};

export function buildLibrary(presets: FurniturePreset[], custom: FurniturePreset[]): LibEntry[] {
  const out: LibEntry[] = [
    { id: "door", group: "access", label: "Door", meta: "In and out · snaps to the nearest wall", keywords: "entry", glyph: { kind: "door" }, make: door() },
    { id: "door_in", group: "access", label: "Entrance door", meta: "People only come in here", glyph: { kind: "door", tag: "in" }, make: door("entrance") },
    { id: "door_out", group: "access", label: "Exit door", meta: "People only leave here", glyph: { kind: "door", tag: "out" }, make: door("exit") },
    { id: "stairs_in", group: "access", label: "Entrance stairs", meta: "2 × 3.2 m · arrivals", glyph: { kind: "stairs", tag: "in" }, make: stairs("entrance") },
    { id: "stairs_out", group: "access", label: "Exit stairs", meta: "2 × 3.2 m · departures", glyph: { kind: "stairs", tag: "out" }, make: stairs("exit") },

    { id: "stairs", group: "circulation", label: "Stairs", meta: "2 × 3.2 m · both directions", glyph: { kind: "stairs" }, make: stairs("both") },
    {
      id: "spiral", group: "circulation", label: "Spiral stairs", meta: "Ø 2.8 m · shared up and down, ~18 people/min", glyph: { kind: "spiral" },
      make: (c) => feat(c, "ST", { type: "stairs", label: "Spiral stairs", role: "both", x: snap10(c.x), y: snap10(c.y), radius_m: 1.4, width_m: 2.8, depth_m: 2.8,
        capacity_ppm: 18, rise_m: 3, landing_x: snap10(c.x), landing_y: snap10(c.y - 1.7) }),
    },
    { id: "elevator", group: "circulation", label: "Elevator", meta: "2 × 2.2 m · step-free access", keywords: "lift", glyph: { kind: "lift" },
      make: (c) => feat(c, "EL", { type: "elevator", label: "Elevator", x: snap10(c.x), y: snap10(c.y), width_m: 2, depth_m: 2.2 }) },

    {
      id: "window", group: "structure", label: "Window wall", meta: "4 m of glazing on the nearest wall", keywords: "glass", glyph: { kind: "window" },
      make: (c) => {
        const poly = c.layout.room.vertices_m, w = nearestWall(poly, c.x, c.y);
        const a = poly[w.i], b = poly[(w.i + 1) % poly.length];
        const half = Math.min(2, w.len / 2) / (w.len || 1);
        const t0 = Math.max(0, w.t - half), t1 = Math.min(1, w.t + half);
        const at = (t: number) => [round(a[0] + (b[0] - a[0]) * t, 2), round(a[1] + (b[1] - a[1]) * t, 2)];
        const [x1, y1] = at(t0), [x2, y2] = at(t1);
        return feat(c, "W", { type: "window_wall", x1, y1, x2, y2 });
      },
    },
    { id: "wall", group: "structure", label: "Wall", meta: "3 m · 0.15 m thick, blocks walking and sound", keywords: "partition interior",
      glyph: { kind: "wall" },
      make: (c) => {
        const pts: Vec[] = [[snap10(c.x - 1.5), snap10(c.y)], [snap10(c.x + 1.5), snap10(c.y)]];
        const id = nextFeatureId(c.layout, "WL");
        return { feature: withFeatureOutline({ id, type: "wall", label: "Wall", width_m: 0.15 }, { kind: "polygon", open: true, points: pts, radii: [] }) };
      } },
    { id: "door_inner", group: "access", label: "Inner door", meta: "0.9 m · a door between rooms, drawn with its swing", keywords: "interior internal",
      glyph: { kind: "door" },
      make: (c) => feat(c, "D", { type: "entry_door", label: "Door", role: "internal", x: snap10(c.x), y: snap10(c.y), width_m: 0.9, rotation_deg: 0, swing: -1, hinge: "start" }) },
    { id: "column", group: "structure", label: "Column", meta: "Ø 0.6 m · structural", glyph: { kind: "column" },
      make: (c) => feat(c, "C", { type: "column", x: snap10(c.x), y: snap10(c.y), radius_m: 0.3 }) },
    { id: "outlet", group: "structure", label: "Power outlet", meta: "Powers tables within 3 m", keywords: "socket plug", glyph: { kind: "outlet" },
      make: (c) => feat(c, "P", { type: "power_outlet", x: snap10(c.x), y: snap10(c.y) }) },

    { id: "food_line", group: "service", label: "Food line", meta: "4 × 1 m · hot food, queue of 6", keywords: "counter serving", glyph: { kind: "service", tone: "#f1d7a6" },
      make: (c) => {
        const id = nextFeatureId(c.layout, "L");
        return { feature: { id, type: "food_line", label: `Line ${id.slice(1)}`, offering: "main", x: snap10(c.x), y: snap10(c.y), width_m: 4, depth_m: 1,
          service_s_per_person: 21, queue_capacity: 6, noise_db: 60, active_min: [180, 390] } };
      } },
    { id: "cashier", group: "service", label: "Cashier lane", meta: "1.2 × 8 m · side station, queue, till", keywords: "till pay checkout", glyph: { kind: "service", tone: "#efc3b2", lane: true },
      make: (c) => {
        const id = nextFeatureId(c.layout, "K");
        return { feature: { id, type: "cashier_lane", label: `Cashier ${id.slice(1)}`, x: snap10(c.x), y: snap10(c.y), width_m: 1.2, length_m: 8, rotation_deg: 0,
          side_station: true, service_s_per_person: 20, queue_capacity: 8 } };
      } },
    { id: "trays", group: "service", label: "Tray cart", meta: "0.6 m · first stop of the visit", glyph: { kind: "service", tone: "#cfd3d8" },
      make: (c) => feat(c, "TR", { type: "tray_station", label: "Tray cart", x: snap10(c.x), y: snap10(c.y) }) },
    { id: "dish_return", group: "service", label: "Dish return", meta: "3 × 0.8 m · conveyor, 66 dB", glyph: { kind: "service", tone: "#d5dae0" },
      make: (c) => feat(c, "DR", { type: "dish_return", label: "Dish return", x: snap10(c.x), y: snap10(c.y), width_m: 3, depth_m: 0.8, service_s_per_person: 6, noise_db: 66 }) },
    { id: "food_counter", group: "service", label: "Food counter", meta: "4 × 1 m · noise source, 70 dB", glyph: { kind: "service", tone: "#efcfa5" },
      make: (c) => feat(c, "F", { type: "food_counter", x: snap10(c.x), y: snap10(c.y), width_m: 4, depth_m: 1, noise_db: 70, active_min: [180, 390] }) },

    ...STATION_KINDS.map<LibEntry>((k) => ({
      id: `station:${k}`, group: "selfservice", label: STATION_LABEL[k], meta: "1.6 × 0.8 m · self-service", keywords: k,
      glyph: { kind: "service", tone: "#e6e2d8" },
      make: (c) => feat(c, "S", { type: "station", station_kind: k, label: STATION_LABEL[k], x: snap10(c.x), y: snap10(c.y),
        service_s_per_person: k === "water" ? 15 : 12, queue_capacity: 4 }),
    })),

    { id: "calm", group: "acoustics", label: "Calm area", meta: "Quiet study, no calls, softer talking", keywords: "zone quiet", glyph: { kind: "area", tone: AREA_TONES.calm.stroke, dashed: true },
      make: (c) => area(c, rectOutline(snap10(c.x - 2), snap10(c.y - 1.5), snap10(c.x + 2), snap10(c.y + 1.5), 0.3), { zone_kind: "calm", label: "Calm area" }) },
    { id: "loud", group: "acoustics", label: "Loud area", meta: "Group work, calls and talking", keywords: "zone social", glyph: { kind: "area", tone: AREA_TONES.loud.stroke, dashed: true },
      make: (c) => area(c, rectOutline(snap10(c.x - 2), snap10(c.y - 1.5), snap10(c.x + 2), snap10(c.y + 1.5), 0.3), { zone_kind: "loud", label: "Loud area" }) },

    { id: "curtain", group: "acoustics", label: "Curtain", meta: "3 m · about −10 dB, people can push through", keywords: "drape partition soft",
      glyph: { kind: "curtain" },
      make: (c) => {
        const pts: Vec[] = [[snap10(c.x - 1.5), snap10(c.y)], [snap10(c.x), snap10(c.y)], [snap10(c.x + 1.5), snap10(c.y)]];
        const id = nextFeatureId(c.layout, "CT");
        return { feature: withFeatureOutline({ id, type: "curtain", label: "Curtain", acoustic_loss_db: 10 }, { kind: "polygon", open: true, points: pts, radii: [] }) };
      } },
    { id: "floor", group: "environment", label: "Floor area", meta: "Rug, terrace or finish · no effect on people", keywords: "zone rug carpet terrace", glyph: { kind: "area", tone: "#8a837d" },
      make: (c) => area(c, rectOutline(snap10(c.x - 1.5), snap10(c.y - 1), snap10(c.x + 1.5), snap10(c.y + 1)), { label: "Floor area", color: FINISHES[1].color }) },
    { id: "planter", group: "environment", label: "Planter", meta: "Ø 1.2 m · solid, people walk around it", keywords: "plant tree green", glyph: { kind: "area", tone: "#7d9a6f", round: true, solid: true },
      make: (c) => area(c, ellipseOutline(snap10(c.x), snap10(c.y), 0.6, 0.6), { label: "Planter", solid: true, color: FINISHES[3].color }) },
    { id: "island", group: "environment", label: "Built-in island", meta: "2 × 1 m · solid, reshape freely", keywords: "block kiosk", glyph: { kind: "area", tone: "#6b655f", solid: true },
      make: (c) => area(c, rectOutline(snap10(c.x - 1), snap10(c.y - 0.5), snap10(c.x + 1), snap10(c.y + 0.5), 0.1), { label: "Island", solid: true, color: FINISHES[5].color }) },
  ];

  for (const p of presets) out.push(presetEntry(p, isAcoustic(p) ? "acoustics" : "furniture"));
  const mod = presets.find((p) => p.preset_id === "modular_high_back_chair");
  if (mod) out.push(...modularArrangements(mod));
  const tbl = presets.find((p) => p.preset_id === "modular_chair_table_double");
  if (tbl) out.push(...modularTables(tbl));
  if (mod && tbl) out.push(modularDesk(mod, tbl));
  out.push({
    ...presetEntry(PLANT_WALL, "environment"), id: "plant_wall", meta: "2 × 0.45 m · 1.6 m tall, −4 dB",
    glyph: { kind: "rect", w: 2, d: 0.45, tone: "#cfdcc6" },
    make: (c) => itemFrom(c, PLANT_WALL, { color: "#cfdcc6", seating: "none" }),
  });
  for (const p of custom) out.push(presetEntry(p, "custom", true));
  return out;
}

export const LIB_MIME = "application/x-mensa-library";


/**
 * Ready-made arrangements of the modular high-back chair (the back is drawn on the chair's top and left side):
 * - sofa: two chairs side by side with their backs forming one long back and closed ends; two people sit together
 * - cross: four chairs with all backs meeting in the middle, each seat facing outwards; four separate seats
 */
/**
 * Modular chairs laid down as tables, joined into bigger tables. Each piece is 1.8 x 0.6 m with a closed long side
 * (the panel standing on the floor, drawn dark, at the bottom when not turned) and an open long side for the legs,
 * where the chairs go.
 * - back to back: the closed sides meet in the middle, both open sides face out: people sit on both long sides
 * - in a row: pieces end to end, all open sides on the same side: put the closed side against a wall
 */
function modularTables(p: FurniturePreset): LibEntry[] {
  const place = (c: PlaceCtx, parts: [number, number, number][], label: string): Placed => {
    const items: Item[] = [];
    let L = c.layout;
    const group_id = `table_${Date.now().toString(36)}`;   // the pieces move and turn together
    for (const [dx, dy, rot] of parts) {
      const one = itemFrom({ ...c, layout: L, x: c.x + dx, y: c.y + dy }, p, {
        rotation_deg: rot, x_m: round(snap10(c.x) + dx, 2), y_m: round(snap10(c.y) + dy, 2),
      }) as { item: Item };
      const it = { ...one.item, arrangement: "table", group_id, label } as Item;
      items.push(it);
      L = { ...L, items: [...L.items, it] };
    }
    return { items };
  };
  return [
    {
      id: "modular_table_back", group: "furniture", label: "Modular table, back to back (2 chairs)",
      meta: "1.8 × 1.2 m · 4 people facing each other · closed sides in the middle", keywords: "modular chair table laid down desk bigger combine",
      glyph: { kind: "rect", w: 1.8, d: 1.2, seats: 4 },
      make: (c) => place(c, [[0, -0.3, 0], [0, 0.3, 180]], "Modular chair as table (joined)"),
    },
    {
      id: "modular_table_row", group: "furniture", label: "Modular table, in a row (2 chairs)",
      meta: "3.6 × 0.6 m · 4 people on the open side · closed side to the wall", keywords: "modular chair table laid down desk long bench wall",
      glyph: { kind: "rect", w: 3.6, d: 0.6, seats: 4 },
      make: (c) => place(c, [[-0.9, 0, 0], [0.9, 0, 0]], "Modular chair as table (joined)"),
    },
    {
      id: "modular_table_big", group: "furniture", label: "Modular big table (4 chairs)",
      meta: "3.6 × 1.2 m · 8 people · two rows back to back", keywords: "modular chair table laid down big meeting team",
      glyph: { kind: "rect", w: 3.6, d: 1.2, seats: 8 },
      make: (c) => place(c, [[-0.9, -0.3, 0], [0.9, -0.3, 0], [-0.9, 0.3, 180], [0.9, 0.3, 180]], "Modular chair as table (joined)"),
    },
  ];
}

/**
 * A desk made only of modular chairs: one chair laid down as a table (only a surface, no seats of its own) and two
 * chairs on its open side, facing it. Uses 3 modules for 2 seats with a desk, instead of 3 seats without one.
 * Note the low top: the table is 60 cm high, the chair seat 40 cm (a normal desk is about 72-75 cm with 45 cm seats).
 */
function modularDesk(chair: FurniturePreset, table: FurniturePreset): LibEntry {
  return {
    id: "modular_desk", group: "furniture", label: "Modular desk (1 table + 2 chairs)",
    meta: "1.8 × 1.3 m · 3 modules · 2 seats at a desk", keywords: "modular chair table laid down desk study laptop pair",
    glyph: { kind: "rect", w: 1.8, d: 1.3, seats: 2 },
    make: (c) => {
      const items: Item[] = [];
      let L = c.layout;
      const group_id = `desk_${Date.now().toString(36)}`;   // the pieces move and turn together
      // [dx, dy, rotation, which]: the table's open side is its top edge, the chairs sit there facing it
      const parts: [number, number, number, "t" | "c"][] = [[0, 0.33, 0, "t"], [-0.5, -0.32, 0, "c"], [0.5, -0.32, 90, "c"]];
      for (const [dx, dy, rot, kind] of parts) {
        const p = kind === "t" ? table : chair;
        const one = itemFrom({ ...c, layout: L, x: c.x + dx, y: c.y + dy }, p, {
          rotation_deg: rot, x_m: round(snap10(c.x) + dx, 2), y_m: round(snap10(c.y) + dy, 2),
        }) as { item: Item };
        const it = kind === "t"
          ? { ...one.item, arrangement: "table", group_id, label: "Modular chair as table (desk)", seating: "none", modes: [] } as Item
          : {
              ...one.item, arrangement: "desk", group_id, label: "Modular chair (desk)",
              // at a desk two people can also work together
              modes: one.item.modes.map((m) => ({ ...m, allowed_tasks: m.allowed_tasks.includes("group_work") ? m.allowed_tasks : [...m.allowed_tasks, "group_work"] })),
            } as Item;
        items.push(it);
        L = { ...L, items: [...L.items, it] };
      }
      return { items };
    },
  };
}

function modularArrangements(p: FurniturePreset): LibEntry[] {
  const place = (c: PlaceCtx, parts: [number, number, number][], arrangement: "sofa" | "cross"): Placed => {
    const items: Item[] = [];
    let L = c.layout;
    const group_id = `${arrangement}_${Date.now().toString(36)}`;   // the pieces move and turn together
    for (const [dx, dy, rot] of parts) {
      const one = itemFrom({ ...c, layout: L, x: c.x + dx, y: c.y + dy }, p, {
        rotation_deg: rot, x_m: round(snap10(c.x) + dx, 2), y_m: round(snap10(c.y) + dy, 2),
      }) as { item: Item };
      const it = { ...one.item, arrangement, group_id, label: arrangement === "sofa" ? "Modular chair (sofa)" : "Modular chair (cross)" } as Item;
      if (arrangement === "cross") it.properties = { ...it.properties, joinable: false };   // four separate seats
      items.push(it);
      L = { ...L, items: [...L.items, it] };
    }
    return { items };
  };
  return [
    {
      id: "modular_sofa", group: "furniture", label: "Modular sofa (2 chairs)",
      meta: "1.2 × 0.6 m · 2 seats together · backs joined into one", keywords: "modular high back chair sofa bench pair",
      glyph: { kind: "rect", w: 1.2, d: 0.6, seats: 2, tall: true },
      make: (c) => place(c, [[-0.3, 0, 0], [0.3, 0, 90]], "sofa"),
    },
    {
      id: "modular_cross", group: "furniture", label: "Modular cross (4 single seats)",
      meta: "1.2 × 1.2 m · 4 separate seats facing out · backs in the middle", keywords: "modular high back chair cross single private",
      glyph: { kind: "rect", w: 1.2, d: 1.2, seats: 4, tall: true },
      make: (c) => place(c, [[-0.3, -0.3, 180], [0.3, -0.3, 270], [0.3, 0.3, 0], [-0.3, 0.3, 90]], "cross"),
    },
  ];
}

import type { Feature, Item, Layout, Mode } from "./types";

export const TASKS = ["solo_study", "group_work", "eat", "call", "socialize"] as const;
export const TASK_LABEL: Record<string, string> = {
  solo_study: "Solo study",
  group_work: "Group work",
  eat: "Eat",
  call: "Call",
  socialize: "Socialize",
};

export const STATE_COLORS: Record<string, string> = {
  WORKING: "#2e86de",
  CO_CREATING: "#85c1e9",
  CALL: "#76d7c4",
  EATING: "#2b2d42",
  SOCIALIZING: "#17a589",
  SEARCHING: "#9b59b6",
  QUEUE_FOOD: "#e9a400",
  AT_STATION: "#c38d2c",
  QUEUE_CASHIER: "#b5651d",
  RETURNING_DISHES: "#566573",
};
export const STATE_LABEL: Record<string, string> = {
  WORKING: "Studying",
  CO_CREATING: "Co-creating",
  CALL: "Calls",
  EATING: "Eating",
  SOCIALIZING: "Socializing",
  SEARCHING: "Searching seat",
  QUEUE_FOOD: "Food-line queue",
  AT_STATION: "Tray / cutlery / self-service",
  QUEUE_CASHIER: "Cashier lane",
  RETURNING_DISHES: "Dish return",
};

export const PERSONA_FALLBACK = ["#4C78A8", "#F58518", "#54A24B", "#B279A2", "#E45756", "#72B7B2", "#EECA3B", "#9D755D"];

export const SNAP = 0.5;
export const snap = (v: number, step = SNAP) => Math.round(v / step) * step;
export const round = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d;

export function minToClock(m: number): string {
  const total = 8 * 60 + m;
  const h = Math.floor(total / 60);
  const mm = total % 60;
  return `${String(h).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

/** "HH:MM" to minutes after 08:00, the start of the simulated day. Earlier times clamp to 08:00. */
export function clockToMin(s: string): number {
  const [h, m] = s.split(":").map(Number);
  return Math.max(0, (h || 0) * 60 + (m || 0) - 8 * 60);
}

/** Text colour (white or ink) that reads best on a solid background colour. */
export function inkOn(hex: string): string {
  const h = hex.replace("#", "");
  const lin = [0, 2, 4].map((i) => {
    const c = parseInt(h.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const L = 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
  return 1.05 / (L + 0.05) >= (L + 0.05) / 0.0674 ? "#ffffff" : "#1d2430";
}

export function activeMode(item: Item, minute: number): Mode | undefined {
  let found: Mode | undefined;
  for (const m of item.modes) if (m.active_min[0] <= minute && minute < m.active_min[1]) found = m;
  return found;
}

export function rectCorners(x: number, y: number, w: number, d: number, rot: number): [number, number][] {
  const t = (rot * Math.PI) / 180;
  const c = Math.cos(t),
    s = Math.sin(t);
  return [
    [-w / 2, -d / 2],
    [w / 2, -d / 2],
    [w / 2, d / 2],
    [-w / 2, d / 2],
  ].map(([lx, ly]) => [x + lx * c - ly * s, y + lx * s + ly * c] as [number, number]);
}

export function bbox(points: [number, number][]) {
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

export function nextId(layout: Layout, prefix = "item_"): string {
  const used = new Set([...layout.items.map((i) => i.id), ...layout.room.features.map((f) => f.id)]);
  let k = layout.items.length + 1;
  while (used.has(`${prefix}${String(k).padStart(2, "0")}`)) k++;
  return `${prefix}${String(k).padStart(2, "0")}`;
}

export function nextFeatureId(layout: Layout, letter: string): string {
  const used = new Set(layout.room.features.map((f) => f.id));
  let k = 1;
  while (used.has(`${letter}${k}`)) k++;
  return `${letter}${k}`;
}

export const clone = <T,>(o: T): T => JSON.parse(JSON.stringify(o));

export function heat(t: number): string {
  const stops = [
    [0.0, [49, 54, 149]],
    [0.25, [69, 117, 180]],
    [0.45, [171, 217, 233]],
    [0.6, [254, 224, 144]],
    [0.8, [244, 109, 67]],
    [1.0, [165, 0, 38]],
  ] as const;
  const x = Math.max(0, Math.min(1, t));
  for (let i = 1; i < stops.length; i++) {
    if (x <= stops[i][0]) {
      const [t0, c0] = stops[i - 1];
      const [t1, c1] = stops[i];
      const f = (x - t0) / (t1 - t0);
      const c = c0.map((v, k) => Math.round(v + (c1[k] - v) * f));
      return `rgb(${c[0]},${c[1]},${c[2]})`;
    }
  }
  return "rgb(165,0,38)";
}

export function greens(t: number): string {
  const x = Math.max(0, Math.min(1, t));
  const a = [240, 249, 232],
    b = [35, 139, 69],
    c = [0, 68, 27];
  const [p, q, f] = x < 0.7 ? [a, b, x / 0.7] : [b, c, (x - 0.7) / 0.3];
  const col = p.map((v, k) => Math.round(v + (q[k] - v) * f));
  return `rgb(${col[0]},${col[1]},${col[2]})`;
}

export function download(filename: string, text: string) {
  const blob = new Blob([text], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export interface KpiDef { key: string; label: string; unit: string; better: "low" | "high" | "none"; digits: number; group: string }
/** Every number of a run, in plain words and grouped by the question it answers. better "none": it just describes. */
export const KPI_DEFS: KpiDef[] = ([
  ["Do people find a place?", [
    ["served_rate_pct", "Found a seat", "%", "high", 1],
    ["balking_rate_pct", "Gave up: no seat or queue too long", "%", "low", 1],
    ["queue_balk_rate_pct", "… of these: queue too long", "%", "low", 1],
    ["seat_utilization_morning_pct", "Seats taken, morning", "%", "none", 0],
    ["seat_utilization_lunch_pct", "Seats taken, 11:00–14:30", "%", "none", 0]]],
  ["Is it quiet enough?", [
    ["noise_exit_rate_pct", "Left because it was too loud", "%", "low", 1],
    ["quiet_enough_pct", "Seated time within people's own noise limit", "%", "high", 1],
    ["moved_to_quieter_seat", "Moved to a quieter seat", "people", "none", 0],
    ["mean_experienced_db", "Noise people sit in", "dB", "low", 1],
    ["mean_room_db", "Room level at the seats, whole day", "dB", "low", 1],
    ["mean_lunch_room_db", "Room level at the seats, 11:00–14:30", "dB", "low", 1],
    ["peak_room_db", "Room level, loudest minute", "dB", "low", 1]]],
  ["How is the space used?", [
    ["hours_of_use", "Hours of use (all seated time)", "h", "high", 0],
    ["study_cocreation_hours", "Study & group-work hours", "h", "high", 1],
    ["call_hours", "Call hours", "h", "none", 1],
    ["peak_lunch_throughput_per_h", "Peak lunch throughput", "/h", "high", 0],
    ["lunch_covers", "Lunch covers served", "", "high", 0],
    ["circularity_pct", "Circularity score", "%", "high", 0]]],
  ["Waiting", [
    ["mean_food_wait_min", "Mean meal wait (queue → cashier)", "min", "low", 1],
    ["p90_food_wait_min", "Longest waits for a meal (1 in 10 waits longer)", "min", "low", 1],
    ["mean_purchase_wait_min", "Wait at the machines", "min", "low", 1],
    ["peak_queue_overflow_people", "Most people queueing outside the marked areas", "people", "low", 0],
    ["stairs_peak_waiting", "Most people waiting at the spiral stairs", "people", "low", 0],
    ["stairs_mean_delay_min", "Delay at the spiral stairs", "min", "low", 2]]],
  ["Furniture", [
    ["groups_joining_tables", "Groups pushing tables or chairs together", "groups", "none", 0],
    ["chairs_borrowed", "Chairs pulled up to other tables", "chairs", "none", 0],
    ["chairs_from_storage", "Chairs fetched from the storage room", "chairs", "none", 0],
    ["modular_chairs_laid_down", "Modular chairs laid down as tables", "times", "none", 0],
    ["modular_tables_stood_up", "Modular tables stood up as chairs", "times", "none", 0],
    ["people_moved_by_rearranging", "People asked to move when staff rearranged", "people", "low", 0]]],
  ["Food and paying", [
    ["snacks_sold", "Coffee & snack purchases", "", "high", 0],
    ["meals_sold", "Hot meals sold", "", "high", 0],
    ["breakfasts_sold", "Croissant breakfasts (before 11:00)", "", "high", 0],
    ["revenue_eur", "Turnover", "€", "high", 0],
    ["brought_own_food", "Brought own lunch", "people", "none", 0],
    ["card_topups", "Card top-ups", "people", "none", 0],
    ["sent_back_to_top_up", "Sent back from the cashier to top up", "people", "low", 0],
    ["turned_away_no_cash", "Left: balance too low, no banknotes", "people", "low", 0],
    ["left_nothing_suitable_pct", "Left: nothing on the menu for them", "%", "low", 1],
    ["no_dish_for_diet", "Found no dish for their diet", "people", "low", 0],
    ["no_dish_in_budget", "Found no dish within budget", "people", "low", 0],
    ["nothing_appealing", "Didn't fancy any dish", "people", "low", 0],
    ["snack_instead_of_meal", "Bought a snack instead of a meal", "people", "low", 0],
    ["came_along_without_food", "Came along with friends, no food", "people", "none", 0],
    ["groups_split_up", "Groups that split up to buy food", "groups", "none", 0],
    ["regroup_delay_min", "Time until a split group is together again", "min", "low", 1]]],
] as [string, [string, string, string, KpiDef["better"], number][]][])
  .flatMap(([group, rows]) => rows.map(([key, label, unit, better, digits]) => ({ key, label, unit, better, digits, group })));

export const STATION_KINDS = ["bakery", "cutlery", "topup", "yoghurt", "cake", "dessert", "coffee", "fruit", "salad", "soup", "water", "vending"] as const;
export const STATION_LABEL: Record<string, string> = {
  bakery: "Croissants & pastries (until 11:00)", cutlery: "Cutlery & napkins", topup: "Card top-up (notes only)", yoghurt: "Yoghurt", cake: "Cake", dessert: "Dessert", coffee: "Coffee", fruit: "Fruit",
  salad: "Salad", soup: "Soup", water: "Water refill", vending: "Snack machine",
};
export const STATION_COLOR: Record<string, string> = {
  bakery: "#e9b872", cutlery: "#d9dde3", topup: "#9fd3c7", yoghurt: "#f4f1fb", cake: "#f6d3b5", dessert: "#f3c6d8", coffee: "#c9a27a", fruit: "#ffd76a",
  salad: "#bfe3a5", soup: "#f2b66d", water: "#a9d8f5", vending: "#d7c3e0",
};

export const JOURNEY = [
  { key: "topup", label: "Topping up the card", color: "#16a085" },
  { key: "tray", label: "Take a tray", color: "#8d99ae" },
  { key: "food", label: "Food queue", color: "#e9a400" },
  { key: "extras", label: "Extras: salad, dessert, coffee, croissants", color: "#c38d2c" },
  { key: "cashier", label: "Cashier", color: "#a85c18" },
  { key: "cutlery", label: "Cutlery & napkins", color: "#8a9697" },
  { key: "machine", label: "At the machines: coffee, snacks, water", color: "#c38d2c" },
  { key: "seat", label: "Finding a seat", color: "#9b59b6" },
  { key: "eat", label: "Eating", color: "#2b2d42" },
  { key: "study", label: "Studying / working", color: "#4a96e6" },
  { key: "talk", label: "Talking / calls", color: "#17a589" },
  { key: "return", label: "Returning tray", color: "#566573" },
  { key: "stairs", label: "Waiting at the stairs to go down", color: "#a0522d" },
] as const;
export type JourneyKey = (typeof JOURNEY)[number]["key"];
export const JOURNEY_COLOR: Record<string, string> = Object.fromEntries(JOURNEY.map((j) => [j.key, j.color]));

/** Steps that exist in a canteen with food counters, and in a co-working space with machines only. */
export const MENSA_STEPS: JourneyKey[] = ["topup", "tray", "food", "extras", "cashier", "cutlery", "seat", "eat", "study", "talk", "return", "stairs"];
export const MACHINE_STEPS: JourneyKey[] = ["machine", "seat", "eat", "study", "talk", "stairs"];
export const servesFood = (features: { type: string }[]) => features.some((f) => f.type === "food_line");

export function journeyStep(state: string, server?: { kind: string; station_kind: string | null }, machinesOnly = false): JourneyKey {
  if (machinesOnly && state === "AT_STATION") return "machine";
  switch (state) {
    case "QUEUE_FOOD": return "food";
    case "QUEUE_CASHIER": return "cashier";
    case "RETURNING_DISHES": return "return";
    case "ON_STAIRS": return "stairs";
    case "SEARCHING": return "seat";
    case "EATING": return "eat";
    case "WORKING": case "CO_CREATING": return "study";
    case "SOCIALIZING": case "CALL": return "talk";
    case "AT_STATION":
      if (server?.kind === "tray") return "tray";
      if (server?.station_kind === "topup") return "topup";
      if (server?.station_kind === "cutlery" || server?.station_kind === "water") return "cutlery";
      return "extras";
    default: return "seat";
  }
}

export function loudness(t: number): string {
  const x = Math.max(0, Math.min(1, t));
  const a = [220, 240, 222], b = [255, 236, 170], c = [240, 120, 110];
  const [p, q, f] = x < 0.5 ? [a, b, x / 0.5] : [b, c, (x - 0.5) / 0.5];
  const col = p.map((v, k) => Math.round(v + (q[k] - v) * f));
  return `rgb(${col[0]},${col[1]},${col[2]})`;
}

export function heatRgb(t: number): [number, number, number] {
  const m = heat(t).match(/\d+/g)!.map(Number);
  return [m[0], m[1], m[2]];
}

export function trafficRgb(t: number): [number, number, number] {
  const stops: [number, number[]][] = [[0, [255, 250, 205]], [0.35, [253, 174, 97]], [0.7, [215, 48, 39]], [1, [84, 39, 143]]];
  const x = Math.max(0, Math.min(1, t));
  for (let i = 1; i < stops.length; i++)
    if (x <= stops[i][0]) {
      const [t0, c0] = stops[i - 1];
      const [t1, c1] = stops[i];
      const f = (x - t0) / (t1 - t0);
      return [0, 1, 2].map((k) => Math.round(c0[k] + (c1[k] - c0[k]) * f)) as [number, number, number];
    }
  return [84, 39, 143];
}
export const rgbCss = (c: [number, number, number]) => `rgb(${c[0]},${c[1]},${c[2]})`;

export function p95(values: (number | null)[][]): number {
  const v = values.flat().filter((x): x is number => x != null && x > 0).sort((a, b) => a - b);
  if (!v.length) return 1;
  return Math.max(1, v[Math.floor(0.95 * (v.length - 1))]);
}

export const trafficOverlayRgba = (t: number): [number, number, number, number] => [70, 20, 130, 0.15 + 0.8 * Math.max(0, Math.min(1, t))];

export type SeatingStyle = "chairs" | "benches" | "stools" | "none";
const NO_CHAIR_WORDS = ["sofa", "armchair", "pod", "divider", "banquette", "bench seat", "couch"];

export function seatingStyle(it: Item): SeatingStyle {
  if (it.seating) return it.seating;
  const lab = (it.label || "").toLowerCase();
  const isTable = lab.includes("table") || lab.includes("desk") || lab.includes("tisch");
  if (it.properties.is_call_pod || it.dimensions_m.height >= 1.4 || (!isTable && NO_CHAIR_WORDS.some((w) => lab.includes(w)))) return "none";
  if (!it.modes.some((m) => m.seat_capacity > 0)) return "none";
  if (lab.includes("bench") || lab.includes("bank")) return isTable ? "benches" : "none";
  if (it.dimensions_m.height >= 1.0) return "stools";
  return "chairs";
}

export function chairSpots(it: Item, n: number): [number, number][] {
  if (n <= 0) return [];
  const { width: w, depth: d } = it.dimensions_m;
  const local: [number, number][] = [];
  if (it.shape === "circle") {
    const r = w / 2 + 0.3;
    for (let k = 0; k < n; k++) {
      const a = (2 * Math.PI * k) / n - Math.PI / 2;
      local.push([r * Math.cos(a), r * Math.sin(a)]);
    }
  } else {
    const horiz = w >= d;
    const L = horiz ? w : d, D = horiz ? d : w;
    const maxPerSide = Math.max(1, Math.floor(L / 0.55));
    const ends = it.chairs_one_side ? 0 : Math.min(2, Math.max(0, n - 2 * maxPerSide));
    const side = n - ends;
    const top = it.chairs_one_side ? side : Math.ceil(side / 2), bottom = side - top;
    const row = (count: number, off: number) => {
      for (let i = 0; i < count; i++) {
        const u = -L / 2 + (L * (i + 0.5)) / count;
        local.push(horiz ? [u, off] : [off, u]);
      }
    };
    row(top, -(D / 2 + 0.3));
    row(bottom, D / 2 + 0.3);
    for (let e = 0; e < ends; e++) {
      const u = (e === 0 ? 1 : -1) * (L / 2 + 0.3);
      local.push(horiz ? [u, 0] : [0, u]);
    }
  }
  const t = (it.rotation_deg * Math.PI) / 180;
  const c = Math.cos(t), s = Math.sin(t);
  return local.map(([x, y]) => [it.x_m + x * c - y * s, it.y_m + x * s + y * c]);
}

export function seatsNow(it: Item, minute: number, extra = 0): number {
  const m = activeMode(it, minute);
  return Math.max(0, (m?.seat_capacity ?? 0) + extra);
}

export function sitOnSpots(it: Item, n: number): [number, number][] {
  const { width: w, depth: d } = it.dimensions_m;
  const horiz = w >= d, L = horiz ? w : d;
  const t = (it.rotation_deg * Math.PI) / 180, c = Math.cos(t), s = Math.sin(t);
  const out: [number, number][] = [];
  for (let i = 0; i < Math.max(1, n); i++) {
    const u = -L / 2 + (L * (i + 0.5)) / Math.max(1, n);
    const [x, y] = horiz ? [u, 0] : [0, u];
    out.push([it.x_m + x * c - y * s, it.y_m + x * s + y * c]);
  }
  return out;
}

export const QUEUE_FEATURES = ["food_line", "station", "tray_station", "dish_return"];
const WALL_DIMS: Record<string, [number, number]> = { food_line: [4.0, 1.0], dish_return: [3.0, 0.8], station: [1.6, 0.8], food_counter: [3.0, 1.0] };

function edgeInfo(poly: [number, number][], x: number, y: number) {
  let bi = 0, bd = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const [x1, y1] = poly[i], [x2, y2] = poly[(i + 1) % poly.length];
    const dx = x2 - x1, dy = y2 - y1, L2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / L2));
    const d = Math.hypot(x - (x1 + t * dx), y - (y1 + t * dy));
    if (d < bd) { bd = d; bi = i; }
  }
  const [x1, y1] = poly[bi], [x2, y2] = poly[(bi + 1) % poly.length];
  return Math.atan2(y2 - y1, x2 - x1);
}

function insidePoly(poly: [number, number][], px: number, py: number) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

export type QueueGeom = { front: [number, number]; dir: [number, number]; row: number; turn: [number, number] };

function turnOf(f: Feature, dir: [number, number]): [number, number] {
  if (f.queue_turn_deg == null) return [-dir[1], dir[0]];
  const a = (f.queue_turn_deg * Math.PI) / 180;
  return [Math.cos(a), Math.sin(a)];
}

export function queueGeom(f: Feature, poly: [number, number][]): QueueGeom {
  const x = f.x ?? 0, y = f.y ?? 0;
  const dep = f.depth_m ?? (f.type === "tray_station" ? 0.6 : 1.0);
  let dir: [number, number];
  let ext = dep / 2;
  if (f.queue_dir_deg != null || f.queue_side_deg != null) {
    const dirDeg = (f.queue_dir_deg ?? f.queue_side_deg) as number;
    const sideDeg = f.queue_side_deg ?? dirDeg;
    const [dw, dd] = WALL_DIMS[f.type] ?? [0.6, 0.6];
    const w = f.width_m ?? dw, d = f.depth_m ?? dd;
    const ang = f.rotation_deg != null ? (f.rotation_deg * Math.PI) / 180 : edgeInfo(poly, x, y);
    const extent = (a: number) => Math.abs((w / 2) * Math.cos(a - ang)) + Math.abs((d / 2) * Math.sin(a - ang));
    const ad = (dirDeg * Math.PI) / 180, as = (sideDeg * Math.PI) / 180;
    dir = [Math.cos(ad), Math.sin(ad)];
    const side: [number, number] = [Math.cos(as), Math.sin(as)];
    const es = extent(as);
    const diff = Math.abs((((dirDeg - sideDeg + 180) % 360) + 360) % 360 - 180);
    const shift = diff > 1e-6 ? Math.max(0, extent(ad) - 0.3) : 0;
    return {
      front: [x + side[0] * (es + 0.4) - dir[0] * shift, y + side[1] * (es + 0.4) - dir[1] * shift],
      dir,
      row: f.queue_row_people ?? 30,
      turn: turnOf(f, dir),
    };
  } else if (f.rotation_deg != null) {
    const t = (f.rotation_deg * Math.PI) / 180;
    dir = [-Math.sin(t), Math.cos(t)];
  } else {
    const t = edgeInfo(poly, x, y);
    dir = [-Math.sin(t), Math.cos(t)];
    if (!insidePoly(poly, x + dir[0] * (ext + 0.4), y + dir[1] * (ext + 0.4))) dir = [-dir[0], -dir[1]];
  }
  return { front: [x + dir[0] * (ext + 0.4), y + dir[1] * (ext + 0.4)], dir, row: f.queue_row_people ?? 30, turn: turnOf(f, dir) };
}

export function queueSpot(g: QueueGeom, k: number): [number, number] {
  const a = Math.min(k, g.row - 1), b = Math.max(0, k - (g.row - 1));
  const [fx, fy] = g.front, [dx, dy] = g.dir, [tx, ty] = g.turn;
  return [fx + (dx * a + tx * b) * 0.6, fy + (dy * a + ty * b) * 0.6];
}

export const dirLabel = (deg?: number | null) => (deg == null ? "auto" : `${Math.round(((deg % 360) + 360) % 360)}°`);

export function foodSlots(layout: Layout): [string, number][] {
  const c = new Map<string, number>();
  for (const f of layout.room.features) {
    if (f.type !== "food_line") continue;
    const sl = f.counter_slot || f.offering || "main";
    c.set(sl, (c.get(sl) ?? 0) + 1);
  }
  return [...c.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

/* ---------- Noise bands ----------
   Four named bands, the same words the day summary uses (dashboard soundLike): one scale for every
   noise map, table colour and legend. Light to dark and cream to red, so they also read in greyscale
   and for red-green colour blindness. */
export const NOISE_BANDS = [
  { upTo: 55, label: "Quiet", hint: "like a library", rgb: [244, 241, 228] as [number, number, number] },
  { upTo: 62, label: "Conversation", hint: "normal talking", rgb: [246, 211, 138] as [number, number, number] },
  { upTo: 68, label: "Busy", hint: "like a busy restaurant", rgb: [237, 140, 79] as [number, number, number] },
  { upTo: Infinity, label: "Loud", hint: "hard to concentrate", rgb: [190, 54, 52] as [number, number, number] },
];
export function noiseBand(db: number) {
  return NOISE_BANDS.find((b) => db <= b.upTo) ?? NOISE_BANDS[NOISE_BANDS.length - 1];
}
export const noiseRgb = (db: number): [number, number, number] => noiseBand(db).rgb;
export const noiseCss = (db: number) => rgbCss(noiseRgb(db));
export const bandRange = (i: number) =>
  i === 0 ? `≤ ${NOISE_BANDS[0].upTo} dB` : i === NOISE_BANDS.length - 1 ? `> ${NOISE_BANDS[i - 1].upTo} dB` : `${NOISE_BANDS[i - 1].upTo}–${NOISE_BANDS[i].upTo} dB`;

/** Sequential purple for counts (people giving up). */
export function purples(t: number): string {
  const x = Math.max(0, Math.min(1, t));
  const a = [242, 238, 248], b = [158, 127, 196], c = [84, 39, 143];
  const [p, q, f] = x < 0.6 ? [a, b, x / 0.6] : [b, c, (x - 0.6) / 0.4];
  const col = p.map((v, k) => Math.round(v + (q[k] - v) * f));
  return `rgb(${col[0]},${col[1]},${col[2]})`;
}


/** 97.5 % quantile of Student's t for df degrees of freedom (two-sided 95 % interval). */
export function tQuantile(df: number): number {
  const t = [12.71, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228, 2.201, 2.179, 2.16, 2.145, 2.131,
    2.12, 2.11, 2.101, 2.093, 2.086, 2.08, 2.074, 2.069, 2.064, 2.06, 2.056, 2.052, 2.048, 2.045, 2.042];
  return df >= 1 && df <= 30 ? t[df - 1] : 1.96;
}

/**
 * Two runs of the same days (same seeds, same visitors) compared day by day: the mean difference and its 95 %
 * interval. Much tighter than comparing two means with their own intervals, because the day-to-day ups and downs
 * cancel. null when the runs are not paired.
 */
export function pairedDiff(a: RunLike, b: RunLike, key: string): { mean: number; ci: number; sig: boolean } | null {
  const A = a.per_seed_kpis, B = b.per_seed_kpis;
  if (!A?.length || !B?.length || A.length !== B.length || a.params?.base_seed !== b.params?.base_seed) return null;
  if (A.some((r, i) => r.visitors !== B[i].visitors)) return null;
  const d: number[] = [];
  for (let i = 0; i < A.length; i++) {
    const x = A[i][key], y = B[i][key];
    if (x == null || y == null) return null;
    d.push(x - y);
  }
  const n = d.length;
  if (n < 2) return null;
  const mean = d.reduce((s, v) => s + v, 0) / n;
  const sd = Math.sqrt(d.reduce((s, v) => s + (v - mean) ** 2, 0) / (n - 1));
  const ci = (tQuantile(n - 1) * sd) / Math.sqrt(n);
  return { mean, ci, sig: Math.abs(mean) > ci + 1e-9 };
}
type RunLike = { per_seed_kpis?: Record<string, number | null>[]; params?: Record<string, any> };

import type { Item, Layout, Mode } from "./types";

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

export function clockToMin(s: string): number {
  const [h, m] = s.split(":").map(Number);
  return h * 60 + (m || 0) - 8 * 60;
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

/** Sequential colour scale (cool -> hot) for t in [0,1]. */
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

/** Occupancy scale: white -> green -> dark green */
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

export const KPI_DEFS: { key: string; label: string; unit: string; better: "low" | "high"; digits: number }[] = [
  { key: "balking_rate_pct", label: "Balking rate", unit: "%", better: "low", digits: 1 },
  { key: "noise_exit_rate_pct", label: "Noise early-exit rate", unit: "%", better: "low", digits: 1 },
  { key: "study_cocreation_hours", label: "Co-creation & study hours", unit: "h", better: "high", digits: 1 },
  { key: "peak_lunch_throughput_per_h", label: "Peak lunch throughput", unit: "/h", better: "high", digits: 0 },
  { key: "circularity_pct", label: "Circularity score", unit: "%", better: "high", digits: 0 },
  { key: "mean_food_wait_min", label: "Mean meal wait (queue → cashier)", unit: "min", better: "low", digits: 1 },
  { key: "p90_food_wait_min", label: "P90 meal wait", unit: "min", better: "low", digits: 1 },
  { key: "peak_queue_overflow_people", label: "Peak queue overflow (outside lanes)", unit: "people", better: "low", digits: 0 },
  { key: "queue_balk_rate_pct", label: "Left because queue too long", unit: "%", better: "low", digits: 1 },
  { key: "call_hours", label: "Call hours", unit: "h", better: "high", digits: 1 },
  { key: "breakfasts_sold", label: "Croissant breakfasts (before 11:00)", unit: "", better: "high", digits: 0 },
  { key: "meals_sold", label: "Hot meals sold", unit: "", better: "high", digits: 0 },
  { key: "lunch_covers", label: "Lunch covers served", unit: "", better: "high", digits: 0 },
  { key: "mean_lunch_room_db", label: "Mean lunch room level", unit: "dB", better: "low", digits: 1 },
  { key: "peak_room_db", label: "Peak room level", unit: "dB", better: "low", digits: 1 },
];

export const STATION_KINDS = ["bakery", "cutlery", "yoghurt", "cake", "dessert", "coffee", "fruit", "salad", "soup", "water"] as const;
export const STATION_LABEL: Record<string, string> = {
  bakery: "Croissants & pastries (until 11:00)", cutlery: "Cutlery & napkins", yoghurt: "Yoghurt", cake: "Cake", dessert: "Dessert", coffee: "Coffee", fruit: "Fruit",
  salad: "Salad", soup: "Soup", water: "Water refill",
};
export const STATION_COLOR: Record<string, string> = {
  bakery: "#e9b872", cutlery: "#d9dde3", yoghurt: "#f4f1fb", cake: "#f6d3b5", dessert: "#f3c6d8", coffee: "#c9a27a", fruit: "#ffd76a",
  salad: "#bfe3a5", soup: "#f2b66d", water: "#a9d8f5",
};

/** The visitor journey, in order. Used by the live view and the legends. */
export const JOURNEY = [
  { key: "tray", label: "Take a tray", color: "#8d99ae" },
  { key: "food", label: "Food queue", color: "#e9a400" },
  { key: "extras", label: "Extras: salad, dessert, coffee, croissants", color: "#c38d2c" },
  { key: "cashier", label: "Cashier", color: "#b5651d" },
  { key: "cutlery", label: "Cutlery & napkins", color: "#7f8c8d" },
  { key: "seat", label: "Finding a seat", color: "#9b59b6" },
  { key: "eat", label: "Eating", color: "#2b2d42" },
  { key: "study", label: "Studying / working", color: "#2e86de" },
  { key: "talk", label: "Talking / calls", color: "#17a589" },
  { key: "return", label: "Returning tray", color: "#566573" },
] as const;
export type JourneyKey = (typeof JOURNEY)[number]["key"];
export const JOURNEY_COLOR: Record<string, string> = Object.fromEntries(JOURNEY.map((j) => [j.key, j.color]));

export function journeyStep(state: string, server?: { kind: string; station_kind: string | null }): JourneyKey {
  switch (state) {
    case "QUEUE_FOOD": return "food";
    case "QUEUE_CASHIER": return "cashier";
    case "RETURNING_DISHES": return "return";
    case "SEARCHING": return "seat";
    case "EATING": return "eat";
    case "WORKING": case "CO_CREATING": return "study";
    case "SOCIALIZING": case "CALL": return "talk";
    case "AT_STATION":
      if (server?.kind === "tray") return "tray";
      if (server?.station_kind === "cutlery" || server?.station_kind === "water") return "cutlery";
      return "extras";
    default: return "seat";
  }
}

/** Soft quiet -> loud scale for the live view (pale green -> yellow -> soft red), keeps people dots readable. */
export function loudness(t: number): string {
  const x = Math.max(0, Math.min(1, t));
  const a = [220, 240, 222], b = [255, 236, 170], c = [240, 120, 110];
  const [p, q, f] = x < 0.5 ? [a, b, x / 0.5] : [b, c, (x - 0.5) / 0.5];
  const col = p.map((v, k) => Math.round(v + (q[k] - v) * f));
  return `rgb(${col[0]},${col[1]},${col[2]})`;
}

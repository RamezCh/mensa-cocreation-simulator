import type { Dashboard } from "./dashboard";
import type { Outline } from "./shapes";

export type Vec = [number, number];

export interface Feature {
  id: string;
  type:
    | "window_wall" | "entry_door" | "food_counter" | "power_outlet" | "column"
    | "food_line" | "cashier_lane" | "tray_station" | "dish_return" | "stairs" | "zone"
    | "station" | "elevator" | "curtain" | "wall";
  zone_kind?: "loud" | "calm";
  capacity_ppm?: number;
  rise_m?: number;
  x?: number;
  y?: number;
  x1?: number;
  y1?: number;
  x2?: number;
  y2?: number;
  width_m?: number;
  depth_m?: number;
  radius_m?: number;
  noise_db?: number;
  active_min?: [number, number];
  rotation_deg?: number;
  length_m?: number;
  label?: string;
  offering?: string;
  service_s_per_person?: number;
  queue_capacity?: number;
  side_station?: boolean;
  role?: "entrance" | "exit" | "both" | "internal";
  /** Door drawn as an architect's swing symbol: side the leaves open to (local y) and where they are hinged. */
  swing?: 1 | -1;
  /** a door only staff use */
  staff_only?: boolean | null;
  hinge?: "start" | "end" | "both";
  station_kind?: string;
  staff_id?: string;
  queue_dir_deg?: number | null;
  queue_row_people?: number | null;
  queue_side_deg?: number | null;
  queue_turn_deg?: number | null;
  landing_x?: number;
  landing_y?: number;
  counter_slot?: string | null;
  /** Editable outline of a drawn area (zones). */
  outline?: Outline;
  /** Flattened polygon of the outline, read by the simulation. */
  vertices_m?: Vec[];
  /** Solid area: people walk around it (planter, built-in island). */
  solid?: boolean;
  color?: string;
  /** Curtains: sound reduction for sound passing through (dB). */
  acoustic_loss_db?: number;
  /** Where an area's name is written, if not in its middle. */
  label_at?: Vec;
}

export interface Room {
  shape: "rectangle" | "l_shape" | "custom_polygon";
  vertices_m: Vec[];
  ceiling_height_m: number;
  ambient_db: number;
  absorption_gamma: number;
  ceiling_baffles: boolean;
  features: Feature[];
  /** Editable outline of the walls; `vertices_m` is derived from it when present. */
  outline?: Outline;
  /** Room edges that are not walls (terrace edge, open passages) as [x1, y1, x2, y2]; drawn dashed. */
  open_edges?: number[][];
}

export interface Mode {
  name: string;
  active_min: [number, number];
  seat_capacity: number;
  allowed_tasks: string[];
}

export interface ItemProperties {
  is_moveable: boolean;
  has_power: boolean;
  has_writable_surface: boolean;
  is_call_pod: boolean;
  acoustic_loss_db: number;
  circular_repo_item: boolean;
  daisy_chain?: boolean;
  joinable?: boolean;
}

export interface Item {
  id: string;
  label: string;
  shape?: "rect" | "circle";
  x_m: number;
  y_m: number;
  rotation_deg: number;
  dimensions_m: { width: number; depth: number; height: number };
  properties: ItemProperties;
  modes: Mode[];
  seating?: "chairs" | "benches" | "stools" | "none";
  chairs_one_side?: boolean;
  color?: string;
  /** Drawing style for special furniture: stage platforms (module grid) and table tennis tables. */
  decor?: "stage" | "table_tennis" | "table_soccer" | "modular_chair" | "modular_table";
  /** modular chairs set as a ready-made arrangement: "sofa" (pair), "cross" (four single seats), "table" (laid down)
   *  or "desk" (chairs at a laid-down chair); they keep their angle */
  arrangement?: "sofa" | "cross" | "table" | "desk";
  /** in the storage room in this time slot of the furniture plan */
  stored?: boolean;
  modules?: [number, number];
}

export interface Layout {
  layout_id: string;
  name?: string;
  description?: string;
  room: Room;
  items: Item[];
  demand_scale?: number;
  default_menu?: string;
  preset_group?: string;
  preset?: "empty" | "hackathon" | "mensa" | "quiet_active" | "live_music" | "collab_work" | "games" | "talks";
  preset_label?: string;
  preset_text?: string;
  preset_tags?: string;
  preset_source?: "architect";
  zone_presets?: ZonePreset[];
  /** what happens on the stage, and when; the seats in front of it are ordinary seats the rest of the day */
  stage_programme?: StageEvent[];
  /** furniture plan by time of day: from each slot's start, staff move, store or change these pieces */
  schedule?: PlanSlot[];
  close_minute?: number;
}

export interface StageEvent {
  /** minutes after opening (0 = 08:00) */
  start_min: number;
  end_min: number;
  kind: "talk" | "music";
  title: string;
  /** loudness at 1 m; empty = 66 dB for a talk, 76 dB for music */
  noise_db?: number | null;
}

/** Where one piece stands in a time slot of the furniture plan (only what differs from the layout). */
export interface Placement {
  x_m?: number;
  y_m?: number;
  rotation_deg?: number;
  /** a modular chair stood up or laid down as a table */
  form?: "chair" | "table";
  /** in the storage room: no seats, still blocks the floor where it stands */
  stored?: boolean;
}

export interface PlanSlot {
  /** minutes after opening (0 = 08:00) */
  start_min: number;
  label: string;
  note?: string;
  placements: Record<string, Placement>;
}

export interface ZonePreset {
  id: string;
  kind: "loud" | "calm";
  label: string;
  x: number;
  y: number;
  width_m: number;
  depth_m: number;
  default_on?: boolean;
}

export interface FurniturePreset {
  preset_id: string;
  label: string;
  shape?: "rect" | "circle";
  dimensions_m: Item["dimensions_m"];
  properties: ItemProperties;
  modes: Mode[];
}

export interface RoomTemplate {
  template_id: string;
  label: string;
  room: Room;
}

export interface Issue {
  severity: "error" | "warning";
  code: string;
  message: string;
  item_ids: string[];
  feature_ids: string[];
}

export interface Validation {
  ok: boolean;
  n_errors: number;
  n_warnings: number;
  issues: Issue[];
  powered_item_ids: string[];
  circularity_pct?: number;
}

export interface Stat {
  mean: number | null;
  std: number | null;
  ci95: number | null;
  min: number | null;
  max: number | null;
}

export interface PersonaKpi {
  persona_id: string;
  name: string;
  visitors: number;
  balk_pct: number;
  noise_exit_pct: number;
  served_pct: number;
  mean_experienced_db: number | null;
  noise_limit_db: number;
  queue_balk_pct?: number;
  mean_purchase_wait_min?: number | null;
  left_nothing_suitable_pct?: number;
  mean_spend_eur?: number | null;
}

export interface ServerMetrics {
  kind: "food" | "cashier" | "return" | "station" | "tray";
  label: string;
  offering: string | null;
  slot?: string | null;
  dishes?: string[] | null;
  queue_capacity: number;
  mean_queue_lunch: number;
  peak_queue: number;
  utilization_lunch_pct: number;
  served_people: number;
  queue_balks: number;
  minutes_over_capacity: number;
}

export interface SimResult {
  /** true when the same request was answered from memory */
  from_cache?: boolean;
  run_id: string;
  layout_id: string;
  layout_name: string;
  created_at: string;
  params: Record<string, any>;
  runtime_s: number;
  n_seeds: number;
  kpis: Record<string, Stat>;
  persona_kpis: PersonaKpi[];
  timeseries: {
    minutes: number[];
    states: Record<string, number[]>;
    by_persona: Record<string, number[]>;
    noise_exits_cum_by_persona: Record<string, number[]>;
    balks_cum_by_persona: Record<string, number[]>;
    room_db_mean: number[];
    room_db_p10: number[];
    room_db_p90: number[];
    experienced_db_mean: (number | null)[];
    queue_people_by_kind?: Record<string, number[]>;
    queue_overflow?: number[];
  };
  servers?: Record<string, ServerMetrics>;
  food?: FoodResults | null;
  playback?: Playback | null;
  dashboard?: Dashboard | null;
  flow_enabled?: boolean;
  items: Record<string, Record<string, number | null>>;
  /** KPIs of each simulated day, in seed order: runs with the same seeds can be compared day by day */
  per_seed_kpis?: Record<string, number | null>[];
  robustness?: Robustness | null;
  warnings?: RunWarning[];
  door_balks: number;
  grid: { x0: number; y0: number; cell: number; nx: number; ny: number; layers: Record<string, (number | null)[][]>; traffic?: Record<string, (number | null)[][]>; traffic_grid?: { x0: number; y0: number; cell: number; nx: number; ny: number } };
  validation: Validation;
  telemetry_file: string | null;
}

export type RunSummary = Pick<
  SimResult,
  "run_id" | "layout_id" | "layout_name" | "created_at" | "params" | "n_seeds" | "kpis" | "persona_kpis" | "telemetry_file"
  | "per_seed_kpis" | "robustness" | "warnings"
>;

/** The same days run with visitors tolerating less and more noise (an unmeasured assumption). */
export interface Robustness {
  delta_db: number;
  n_seeds: number;
  kpis: Record<string, { base: number; less_tolerant: number; more_tolerant: number }>;
}

/** A visitor type that comes but (almost) never gets a seat, and why. */
export interface RunWarning {
  persona_id: string;
  name: string;
  task: string;
  visitors_per_day: number;
  seated_pct?: number;
  message: string;
}

export interface ActivityStep {
  task: string;
  dwell_mean_min: number;
  dwell_std_min: number;
  probability?: number;
  purchase?: "meal" | "snack" | "none" | null;
}

export interface Persona {
  persona_id: string;
  name: string;
  color?: string;
  daily_group_count_mean: number;
  arrival_windows: { start_min: number; end_min: number; weight: number }[];
  group_size_probs: Record<string, number>;
  activity_sequence: ActivityStep[];
  menu_weights?: Record<string, number>;
  side_station_prob?: number;
  queue_patience_min?: number;
  station_probs?: Record<string, number>;
  category?: string;
  portion_size?: number;
  scoop_speed?: number;
  walk_speed_mps?: number;
  own_food_prob?: number;
  balance_mean_eur?: number;
  has_cash_prob?: number;
  forget_topup_prob?: number;
  price_group?: "student" | "staff" | "guest";
  seat_preferences?: Record<string, number>;
  stress_recovery_per_min?: number;
  activity_variants?: { weight: number; sequence: ActivityStep[] }[];
  noise_limit_db: number;
  needs_power: boolean;
  needs_writable_surface: boolean;
  needs_call_pod: boolean;
  balk_patience_min: number;
  stress_patience_min?: number;
  emission_db?: number;
  diet_mix?: Record<string, number>;
  max_spend_eur?: number;
  price_sensitivity?: number;
  taste?: Record<string, number>;
  soup_prob?: number;
  pickiness?: number;
  no_match_leave_prob?: number;
}

export type DishDiet = "vegan" | "vegetarian" | "fish" | "meat";
export type DishCategory = "main" | "special" | "soup" | "extra";

export interface Dish {
  dish_id: string;
  name: string;
  category: DishCategory;
  diet: DishDiet;
  pork: boolean;
  prices: { student: number; staff: number; guest: number };
  tags: string[];
  popularity: number;
  portion?: number;
  half_of?: string | null;
  counters: string[];
}

export interface MenuDay {
  date: string;
  weekday: string;
  dishes: Dish[];
}

export interface Menu {
  menu_id: string;
  name: string;
  mensa?: string | null;
  source_url?: string | null;
  days: MenuDay[];
}

export interface MenuSummary {
  menu_id: string;
  name: string;
  mensa?: string | null;
  source: "sample" | "saved";
  days: { date: string; weekday: string }[];
}

export interface FoodResults {
  date: string;
  weekday: string;
  dishes: { dish_id: string; name: string; category: DishCategory; diet: DishDiet; pork: boolean; price_student: number;
    counters: string[]; sold: number; share_pct: number; by_persona: Record<string, number> }[];
  slots: Record<string, { lines: number; dishes: string[]; features: string[]; served: number; peak_queue: number; utilization_lunch_pct: number }>;
  diets: { diet: string; label: string; people: number; bought_meal: number; no_match: number; left_mensa: number; no_match_pct: number; mean_wait_min: number | null }[];
  no_match_reasons: Record<string, number>;
  revenue_eur: number;
}

export type Selection = { kind: "item"; id: string } | { kind: "feature"; id: string } | { kind: "vertex"; id: string; owner?: string } | null;

export type OverlayMode = "none" | "occupancy" | "acoustic" | "traffic" | "both" | "balking" | "queues";

export interface Playback {
  seed: number;
  states: string[];
  /** [visitor type, size, entrance, exit, walking speed, group they came with (-1), which member of it they are] */
  groups: [number, number, number, number, number?, number?, number?][];
  /** [minute, group, ...members]: who is with the group from then on (the others are at a machine or have left) */
  crews?: number[][];
  /** what is heard most at each item, per minute: an item (someone there talks), then `static`, then `servers` (-1: nothing) */
  item_src?: number[][];
  static?: string[];
  menu?: { date: string; weekday: string; by_slot: Record<string, string[]>; servers: Record<string, string> };
  frames: number[][];
  item_db: number[][];
  entrances: [number, number][];
  exits: [number, number][];
  servers: { fid: string; kind: string; station_kind: string | null; label: string; front?: [number, number]; qdir?: [number, number]; row?: number; turn?: [number, number] }[];
  nav?: { x0: number; y0: number; cell: number; nx: number; ny: number; walk: string[] };
  chair_moves?: [number, number, number][];
  table_joins?: number[][];
  /** [minute, from item (-1 = storage room), to item (-1 = storage room), chairs]: chairs carried to or back */
  chair_carries?: number[][];
  /** where chairs from the storage room come out (its door) */
  storage_xy?: [number, number] | null;
  stairs?: { fid: string; top: [number, number]; away: [number, number] }[];
  stair_wait?: [number, number][][];
  staff?: Record<string, { name: string; time_factor: number; color?: string }>;
  noise_grid?: { x0: number; y0: number; cell: number; nx: number; ny: number; inside: string[]; every_min: number; frames: number[][] };
  /** modular chairs changing form: [minute, item, 0 chair / 1 laid down as a table, x, y, rotation] */
  module_forms?: [number, number, number, number, number, number][];
  /** what a modular chair looks like and offers in each form */
  module_specs?: { chair: Partial<Item>; table: Partial<Item> };
  /** events on the stage and the items (seats) that are their audience */
  stage?: { start: number; end: number; kind: "talk" | "music"; title: string; db: number; audience: number[] }[];
  /** furniture plan by time of day: from each slot's start, every item as it stands then, and the walking grid */
  slots?: { start: number; label: string; nav: { x0: number; y0: number; cell: number; nx: number; ny: number; walk: string[] }; items: Record<string, Item> }[];
}

export interface HeatLayer {
  x0: number;
  y0: number;
  cell: number;
  nx: number;
  ny: number;
  values: (number | null)[][];
  color: (v: number) => [number, number, number] | [number, number, number, number];
  opacity?: number;
}
export type Period = "morning" | "lunch" | "extended" | "day";

export interface StaffProfile {
  staff_id: string;
  name: string;
  role?: "cashier";
  time_factor: number;
  weight: number;
  color?: string;
}

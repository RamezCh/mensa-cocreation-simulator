export type Status = "good" | "ok" | "poor";

export interface Metric {
  value: number;
  status: Status;
}

export interface HourBar {
  label: string;
  people: number;
  capacity_pct: number;
  /** % of seated time within people's own noise limit (null: nobody seated) */
  comfort: number | null;
  status: Status;
}

export interface StairsSummary {
  peak_waiting: Metric;
  mean_delay_min: Metric;
  people_per_hour: number;
}

export interface Dashboard {
  seats: number;
  open_from_min: number;
  open_to_min: number;
  capacity_peak_pct: Metric;
  seat_availability_pct: Metric;
  /** left_pct is missing in runs made before December 22, 2026, whose value was a 0-100 score of the room level */
  comfort_score: Metric & { mean_db: number | null; left_pct?: number };
  space_utilization_pct: Metric;
  wait_min: Metric;
  turned_away_pct: Metric;
  peak_hour: { label: string; people: number };
  stairs: StairsSummary | null;
  hourly: HourBar[];
  people_inside: number[];
  free_seats: number[];
  /** seats offered each minute (they change with a furniture plan by time of day) */
  seats_by_minute?: number[];
  advice: string[];
}

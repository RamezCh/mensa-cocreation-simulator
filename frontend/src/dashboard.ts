export type Status = "good" | "ok" | "poor";

export interface Metric {
  value: number;
  status: Status;
}

export interface HourBar {
  label: string;
  people: number;
  capacity_pct: number;
  comfort: number;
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
  comfort_score: Metric & { mean_db: number };
  space_utilization_pct: Metric;
  wait_min: Metric;
  turned_away_pct: Metric;
  peak_hour: { label: string; people: number };
  stairs: StairsSummary | null;
  hourly: HourBar[];
  people_inside: number[];
  free_seats: number[];
  advice: string[];
}

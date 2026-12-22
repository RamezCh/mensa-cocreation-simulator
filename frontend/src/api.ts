import type { FurniturePreset, Layout, Menu, MenuSummary, Persona, StaffProfile, RoomTemplate, RunSummary, SimResult, Validation } from "./types";

async function req<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    let msg = `${res.status} ${res.statusText}`;
    try {
      const j = await res.json();
      msg = typeof j.detail === "string" ? j.detail : JSON.stringify(j.detail ?? j);
    } catch {}
    throw new Error(msg);
  }
  return res.json() as Promise<T>;
}

export interface LayoutSummary {
  layout_id: string;
  name: string;
  description?: string;
  source: "sample" | "saved";
  n_items: number;
}

export interface SimParams {
  n_seeds: number;
  base_seed: number;
  absorption_gamma: number | null;
  ceiling_baffles: boolean | null;
  end_minute: number;
  telemetry: "none" | "first_seed" | "all";
  demand_scale?: number | null;
  playback?: boolean;
  menu_day?: number;
  /** also run the same days with visitors tolerating 5 dB less and more noise */
  robustness?: boolean;
}

export const api = {
  presets: () => req<{ furniture: FurniturePreset[]; room_templates: RoomTemplate[] }>("GET", "/api/presets"),
  layouts: () => req<LayoutSummary[]>("GET", "/api/layouts"),
  layout: (id: string) => req<Layout>("GET", `/api/layouts/${encodeURIComponent(id)}`),
  saveLayout: (l: Layout) => req<{ saved: string }>("PUT", `/api/layouts/${encodeURIComponent(l.layout_id)}`, l),
  deleteLayout: (id: string) => req<{ deleted: string }>("DELETE", `/api/layouts/${encodeURIComponent(id)}`),
  validate: (l: Layout) => req<Validation>("POST", "/api/validate", l),
  simulate: (layout: Layout, params: SimParams, menu?: Menu | null) =>
    req<SimResult>("POST", "/api/simulate", { layout, params, menu: menu ?? undefined, save_run: true }),
  menus: () => req<MenuSummary[]>("GET", "/api/menus"),
  menu: (id: string) => req<Menu>("GET", `/api/menus/${encodeURIComponent(id)}`),
  saveMenu: (m: Menu) => req<{ saved: string }>("PUT", `/api/menus/${encodeURIComponent(m.menu_id)}`, m),
  deleteMenu: (id: string) => req<{ deleted: string }>("DELETE", `/api/menus/${encodeURIComponent(id)}`),
  importMenu: (mensa: string) => req<Menu>("POST", "/api/menus/import", { mensa }),
  menuPreview: (layout: Layout, menu: Menu, day: number) =>
    req<{ by_slot: Record<string, string[]>; counters: Record<string, string[]>; slots: Record<string, number> }>("POST", "/api/menus/preview", { layout, menu, day }),
  runs: () => req<RunSummary[]>("GET", "/api/runs"),
  run: (id: string) => req<SimResult>("GET", `/api/runs/${encodeURIComponent(id)}`),
  deleteRun: (id: string) => req<{ deleted: string }>("DELETE", `/api/runs/${encodeURIComponent(id)}`),
  deleteRuns: (ids: string[]) => req<{ deleted: string[]; missing: string[] }>("POST", "/api/runs/delete", { run_ids: ids }),
  telemetryUrl: (id: string) => `/api/runs/${encodeURIComponent(id)}/telemetry`,
  personas: () => req<Persona[]>("GET", "/api/personas"),
  savePersonas: (p: Persona[]) => req<{ saved: number }>("PUT", "/api/personas", p),
  resetPersonas: () => req<Persona[]>("POST", "/api/personas/reset"),
  staff: () => req<StaffProfile[]>("GET", "/api/staff"),
  saveStaff: (s: StaffProfile[]) => req<{ saved: number }>("PUT", "/api/staff", s),
  resetStaff: () => req<StaffProfile[]>("POST", "/api/staff/reset"),
  personaSets: () => req<{ name: string; n_personas: number }[]>("GET", "/api/persona-sets"),
  personaSet: (n: string) => req<Persona[]>("GET", `/api/persona-sets/${encodeURIComponent(n)}`),
  savePersonaSet: (n: string, p: Persona[]) => req<{ saved: string }>("PUT", `/api/persona-sets/${encodeURIComponent(n)}`, p),
  deletePersonaSet: (n: string) => req<{ deleted: string }>("DELETE", `/api/persona-sets/${encodeURIComponent(n)}`),
};

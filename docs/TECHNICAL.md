# Technical documentation

How the simulator is built and how the model works. For a plain-language guide, see [USER_GUIDE.md](USER_GUIDE.md).

**Contents:** 1 Architecture · 2 Simulation model · 3 Service flow · 4 Self-service stations · 5 Elevators & accessibility · 6 Lighting, sun & weather · 7 Personas & persistence · 8 Data schemas & API · 9 Sample layouts & sources · 10 Assumptions & limitations

## 1. Architecture

```
backend/
  app/
    main.py          FastAPI endpoints (+ serves frontend/dist if built)
    schemas.py       Pydantic models: layout_config, personas, simulation request
    geometry.py      rotated rectangles, SAT overlap, vectorised segment tests
    validation.py    collisions, ≥1.2 m egress aisle (raster + distance transform), power reach
    acoustics.py     propagation model, precomputed source→listener coefficient matrices
    engine.py        one Monte Carlo replication (agents, seat choice, Lombard, stress)
    runner.py        multi-seed loop, KPIs, heatmap aggregation, telemetry export
    data/
      personas.json            6 seed personas (editable through the UI and API)
      furniture_presets.json   palette presets
      room_templates.json      30×10 conservatory hall, 20×15 L-shape
      layouts/                 baseline_grid.json, zoned_hub.json
  scripts/build_samples.py     regenerates presets, templates and sample layouts
  storage/                     created at runtime: saved layouts, personas, runs + telemetry
  tests/test_core.py
frontend/
  src/App.tsx                  shell: Design / Results / Compare / Personas
  src/components/Floorplan.tsx SVG editor + heatmap overlays
  src/components/…             Palette, Inspector, ModesEditor, TimeSeriesChart, Scorecard, PersonaEditor
start.ps1 / start.sh           one-command setup + run
```

**Why this stack:** the simulation is numerical. Furniture is static during a run, so every source→listener attenuation (distance decay, barriers, walls) is precomputed once per layout and each simulated minute costs a single matrix–vector product. NumPy handles that well, and 20 seeds take about 1 s. FastAPI and Pydantic give typed JSON schemas shared by the editor and the engine. React and SVG work in metres directly (`viewBox` is in metres), so dragging, snapping and heatmap overlays need no canvas library. The only runtime dependencies are React plus the Python scientific stack.

---

## 2. Simulation model

### 2.1 Time and space
- 1-minute ticks: minute 0 = 08:00 up to 390 (14:30), or up to 600 (18:00) in extended mode.
- Continuous 2D metres, 0.5 m snap, `height_m` on every object; room = any simple polygon.

### 2.2 Spatial guardrails (pre-simulation, live in the editor)
- **Collisions:** separating-axis test for rotated item rectangles against each other, against columns (circles) and against the food counter footprint. Items must lie fully inside the room polygon (this handles concave L-shapes).
- **Fire egress aisle ≥ 1.2 m:** the room is rasterised at 0.1 m. Furniture, columns, the counter and walls are obstacles, and door gaps are opened to the outside. A Euclidean distance transform marks cells where a 1.2 m wide body fits, and the connected component touching a door is the egress network. A seating item is flagged when its edge is more than 1.4 m (narrow walking between chairs) from the edge of that aisle network. The overlay shows the network in green and narrower walkable floor in orange.
- **Power:** an item with `has_power` must be within 3.0 m of a `power_outlet`, or be marked `daisy_chain` and lie within 3.0 m of an item that is powered (chains propagate).

### 2.3 Acoustics
At every minute and every furniture unit *j*:

$$L_{i\to j} = L_{src,i} - 10\,\gamma\,\log_{10}\max(1, d_{ij}) - \sum \Delta L_{barrier} - \Delta L_{wall}$$

$$L_{total,j} = 10\log_{10}\Big(10^{L_{amb}/10} + \sum_{i\ne j} 10^{L_{i\to j}/10}\Big)$$

- **Emission:** WORKING 40 dB (+10·log₁₀ n for study pairs), EATING 45 dB (solo) or 62 dB (2+), CO_CREATING 68, CALL 65, SOCIALIZING 70 (72 for 5+), food counter 70 dB during its `active_min` (default 11:00–14:30). A persona's `emission_db` overrides the group value (coffee groups: 71 dB).
- **Barriers:** any object with `height_m ≥ 1.4` whose footprint the direct path crosses subtracts its `acoustic_loss_db` (divider 10 dB, whiteboard 8–12 dB). Tables provide no shielding. Call pods additionally act as **enclosures**: their loss applies when the source or the listener is inside.
- **Walls (L-shapes):** a 10 dB diffraction loss applies when the direct path leaves the room polygon.
- **γ:** default 1.5 for a reflective glass and tile hall. Ceiling baffles add +0.5.
- All groups at one item emit from its centre. A group hears the field from all other items plus the other groups at its own table, but not itself.
- **Lombard effect:** CO_CREATING and SOCIALIZING groups whose previous-minute level exceeded 65 dB raise their emission by 0.5 dB per dB above 65 (capped at +10 dB).
- **Acoustic stress:** every minute above `noise_limit_db` adds 1. When the total exceeds `stress_patience_min` (default 10), the group leaves (`LEFT_EARLY_NOISE`). Optionally, `stress_recovery_per_min` (default 0, which is the spec behaviour) lets stress decay during quiet minutes.

### 2.4 Arrivals, seat choice, balking
- Per persona and seed: number of groups ~ Poisson(`daily_group_count_mean`). Each group gets an arrival minute drawn uniformly within a weighted window, a size from `group_size_probs`, and an activity sequence. Dwell times ~ Normal(mean, std), at least 5 min. Steps can be optional (`probability`), and `activity_variants` gives alternative sequences.
- **Candidates:** items whose active mode allows the task and has enough free seats for the whole group. Strangers may share a table. Seats louder than the persona's limit + 8 dB are not considered.
- **Utility** = 1.0·group_fit ± 1.5·power (if needed) ± 1.5·writable surface (if needed) + 3.0·call pod (call seekers) + 0.4·window (adjacent within 3 m and not blocked by a > 1.4 m object within 2 m) − 0.15·max(0, L_local − limit) − 0.6·sharing + small random tie-break. The weights are in `engine.UTILITY_WEIGHTS`.
- No acceptable seat within `balk_patience_min` means `BALKED`. The balk is attributed on the map to the seat the group would have preferred if it had been free.
- **Mode switches:** occupants keep their seat when a mode changes (for example at 11:00), but new arrivals only see the remaining capacity of the new mode. A group whose next activity isn't allowed at its table searches again. If that search fails, it leaves (counted as COMPLETED, not BALKED).

### 2.5 KPIs (per seed, then mean ± sd ± 95 % CI)
| KPI | Definition |
|---|---|
| Balking rate % | people who never found a seat ÷ people arrived |
| Noise early-exit rate % | people with `LEFT_EARLY_NOISE` ÷ people arrived |
| Co-creation & study hours | person-minutes in WORKING + CO_CREATING ÷ 60 (calls are reported separately) |
| Peak lunch throughput | most diners seated within any 60-min window between 11:00 and 14:30 |
| Circularity score | % of furniture items with `circular_repo_item: true` |
| also | lunch covers, call hours, mean/peak room dB, mean experienced dB, morning/lunch seat utilisation, per-persona balk/exit/served % |

### 2.6 Telemetry (Schema 3)
Per run, either the first seed (default), all seeds or none is written to `backend/storage/runs/<run_id>/sim_telemetry.parquet` (or `.csv.gz` without pyarrow). Columns: `layout_id, seed, minute, group_id, persona_id, group_size, state, item_id, local_db, db_excess, utility_score`. There is one row per group per minute while it is searching or seated, plus one row for each terminal event (BALKED, LEFT_EARLY_NOISE).

---

## 3. Service flow (food lines → stations → cashier lanes → seat → dish return)

The flow switches on automatically as soon as a layout has at least one `cashier_lane`. Layouts without one (both TU samples) behave exactly as before.

1. **Purchase:** before an `eat` step a group buys a **meal**. Before a `socialize` step it buys a **snack** (cashier only). Override this per step with `purchase: meal | snack | none`. If no food line is open (they default to 11:00–14:30), a meal becomes a snack.
2. **Food line:** the group picks an offering by the persona's `menu_weights` (default main 0.7 / veg 0.2 / special 0.1), then the shortest queue among lines with that offering. Lines with the same offering are interchangeable.
3. **Queue patience:** if the expected wait on arrival (queued service work at the chosen line plus the shortest cashier queue) exceeds `queue_patience_min`, the group leaves (`BALKED`, counted in *queue balking*).
4. **Cashier lane:** the group takes the shortest lane. With probability `side_station_prob` it first spends about 0.5 min per person at the side station, then joins the cashier queue. Groups that are already seated (for example a studier going to lunch) keep their table while they fetch food.
5. **Servers** are FIFO queues processing 1 minute of service work per tick. Each person needs ~Normal(service_s, 25 %): food line 21 s, cashier 20 s, dish return 6 s by default, all editable per feature. A queue longer than the feature's `queue_capacity` counts as **overflow** (people standing in walkways).
6. **Seat search** happens only after paying. Afterwards the tray goes to the nearest dish return, then the group leaves via the exit.
7. **Noise:** food lines (60 dB) and the dish return (66 dB) are static sources while active. Queueing groups of 2+ talk at 60 dB at their queue position.

New states: `QUEUE_FOOD`, `QUEUE_CASHIER`, `RETURNING_DISHES`. New KPIs: mean and P90 meal wait, queue balking %, peak queue overflow, overflow person-minutes, food-line and cashier utilisation, meals and snacks sold. Per service point you get peak and mean queue, utilisation and people served (**Queues** overlay, "Service points" table and **Queues** chart).

New features in the editor (Room panel → *Service flow*): food line, cashier lane, tray station, dish return, stairs. Stairs count as egress targets. New furniture: square 6-seat table, round 4-seat table (`shape: "circle"`), two-seat table, lounge armchair.

**Demand:** a layout's `demand_scale` multiplies every persona. `persona_demand` (for example `{"P_MASTER_LUNCH_1130": 2.5}`) scales individual personas for a bigger venue. The simulation panel's *demand ×* overrides the global factor for a single run.

## 4. Self-service stations

Feature type `station` with `station_kind` ∈ `yoghurt, cake, dessert, coffee, fruit, salad, soup, water`. Each station is its own FIFO queue, like a food line: by default 12 s per person and a queue area for 4 people. It is drawn along the nearest wall unless `rotation_deg` is set, which makes it a freestanding island.

- When a group starts a purchase, it rolls once per station kind present in the room against the persona's `station_probs`. A **snack** purchase only considers coffee, cake, dessert, yoghurt, fruit and water.
- Stations are visited **after the food line and before the cashier**. The one exception is **water refill**, which is visited **after paying** and before looking for a seat.
- If several stations share a kind, the group picks the one with the shortest queue. Coffee, water and cake stations are open all day; the others follow the lunch window unless they have their own `active_min`.
- Queueing groups of 2+ add chatter noise at the station, and stations appear in the **Queues** overlay and the service-point table.
- The built-in side station inside a cashier lane (`side_station: true`) still exists, for lanes where salad, pasta and desserts are part of the lane itself.

## 5. Elevators & accessibility

Feature type `elevator` (default 2.0 × 2.2 m) is a solid obstacle for collisions and egress. It is **not** used as a fire-egress route. The validator raises `NO_STEP_FREE_ACCESS` when a floor is reachable only by stairs, meaning it has neither an elevator nor a level `entry_door`. The TU sample has its elevator behind the rear entrance, as described on the TU accessibility page.

## 6. Lighting, sun & weather

Every furniture item gets an illuminance value (lux) for every simulated minute:

`lux = base_lux + Σ lamps + Σ windows daylight`

- **`room.base_lux`**: general artificial lighting (default 300 lux; 250 in the TU hall).
- **`light` features**: `lux_at_1m / max(1, d)²`, for example pendant lamps over tables.
- **Daylight per `window_wall`**: `DF · E_sky(weather) · sin(sun elevation)`, where `DF = 8 % · (transmittance/0.7) · exp(−d / 2.5 m)` and `d` is the seat's distance to the glazing. Diffuse sky illuminance at the zenith is sunny 25,000, partly cloudy 18,000, overcast 10,000 and rainy 5,000 lux.
- **Sun position**: an astronomical approximation for Berlin (52.52° N), mid-month, local clock time with summer time. It uses the chosen **month** in the simulation panel.
- **Orientation**: `room.north_deg` is the compass bearing of the plan's "up" direction (default 0° = north is up; set it in *Light & sun*). A window's outward normal is converted to a compass bearing, which decides when the sun shines in.
- **Glare**: when the weather is sunny (or partly cloudy, with a reduced depth), the sun is more than 3° above the horizon and within ±75° of a window's outward bearing, seats closer than 3.5 m to that window get direct-sun glare.
- **Behaviour**: seat utility loses 0.4 per 100 lux below the persona's `min_lux`, and 1.2 if the seat has glare and the persona is `glare_sensitive`. Seed values: studiers need 500 lux and avoid glare; project teams and call students need 300; diners need 200; coffee groups need 150.
- **KPIs**: `seated_time_below_min_lux_pct` and `glare_person_minutes`. Per item you get `lux_<period>` and `glare_pct_<period>`, shown in the **Light & glare** overlay.
- **Weather and demand** (`weather_affects_demand`, on by default): rain makes coffee groups ×1.2, studiers and project teams ×1.1 and lunch waves ×1.05; sunshine makes coffee groups ×0.85 and lunch waves ×0.95.

## 7. Personas & persistence

| What | Where it is stored | Survives restart |
|---|---|---|
| Active personas (used by every run) | `backend/storage/personas.json` (falls back to `backend/app/data/personas.json`) | yes |
| Named persona sets | `backend/storage/persona_sets/<name>.json` | yes |
| Saved layouts | `backend/storage/layouts/<layout_id>.json` (overrides a sample with the same id) | yes |
| Runs (results, layout snapshot, **persona snapshot**, telemetry) | `backend/storage/runs/<run_id>/` | yes |
| Custom furniture presets | browser `localStorage` | per browser |

Everything in `backend/storage/` is plain JSON. Back up or version that folder to keep your work. The Personas tab can add, duplicate, delete, import and export personas, and save or load named sets. Every persona field is editable either in the form or in the advanced JSON view.

New persona fields: `menu_weights` (main / veg / special / pasta), `station_probs`, `side_station_prob`, `queue_patience_min`, `min_lux`, `glare_sensitive`, `stress_recovery_per_min`, plus per-step `purchase`.

## 8. Data schemas & API

- **Schema 1, `layout_config.json`:** exactly as in the spec, plus optional `name`, `description`, feature `depth_m` (counter) and item property `daisy_chain`. See `backend/app/data/layouts/*.json`.
- **Schema 2, `personas.json`:** as in the spec, plus optional `activity_variants`, step `probability`, `stress_patience_min`, `stress_recovery_per_min`, `emission_db` and `color`. Unknown keys are preserved, so survey pipelines can add metadata.
- **Schema 3:** see 2.6.

Pydantic validates everything at the API boundary (`backend/app/schemas.py`).

### API

Persona sets: `GET /api/persona-sets`, `GET|PUT|DELETE /api/persona-sets/{name}`. Persona snapshot of a run: `GET /api/runs/{id}/personas`. Simulation params also take `weather` (`sunny|partly_cloudy|overcast|rainy`), `month` (1–12), `weather_affects_demand`.


| Method | Path | |
|---|---|---|
| GET | `/api/presets` | furniture presets + room templates |
| GET | `/api/layouts` · `/api/layouts/{id}` | list / fetch (saved copies override samples) |
| PUT · DELETE | `/api/layouts/{id}` | save / delete a user-saved layout |
| POST | `/api/validate` | guardrails + egress raster |
| GET · PUT | `/api/personas` · POST `/api/personas/reset` | persona store |
| POST | `/api/simulate` | `{layout, params:{n_seeds, base_seed, absorption_gamma, ceiling_baffles, end_minute, telemetry}, personas?}` |
| GET · DELETE | `/api/runs`, `/api/runs/{id}`, `/api/runs/{id}/layout`, `/api/runs/{id}/telemetry` | saved runs |

---

## 9. Sample layouts & sources

Both use the same 30 × 10 m conservatory hall (glass north wall, west door, east counter, 4 columns, 6 outlets).

- **Baseline Cafeteria Grid**: 26 fixed tables (124 seats), one all-day mode, no zoning.
- **Zoned Modular Co-Creation Hub**: a west quiet zone (window desks, an acoustic divider spine, 3 call pods), a central co-creation zone (two powered whiteboard islands, flip-top tables that switch to dining at 11:00) and an east dining/social zone (sofas and dining tables by the counter), separated by rolling dividers. 93 % of its furniture is reused (circular).

Default settings, 20 seeds, base seed 42:

| KPI | Baseline grid | Zoned hub |
|---|---|---|
| Balking rate | 1.3 % | 12.6 % |
| Noise early-exit rate | 30.8 % | 17.7 % |
| Co-creation & study hours | 37.9 h | 74.3 h |
| Peak lunch throughput | 108 /h | 91 /h |
| Call-seeker noise exits | 93 % | 0 % |
| Circularity | 0 % | 93 % |

The hub roughly doubles productive hours and removes call failures, but has fewer lunch seats, so 20 % of the 11:30 Master's wave balks. The **By persona** chart shows the 08:30 studiers being driven out at 11:30–12:00 in both layouts. Their 54 dB limit combined with cumulative stress is hard to meet in a γ = 1.5 hall. The baffles toggle and the zoning together cut exits further (hub + baffles: about 12 % overall). These are good levers to explore: more dining seats in the hub, more pods, longer flip-top dining modes, baffles.

- **BHT Mensa (Mensa level, approximation)** (`bht_mensa`) and **TU Mensa Hardenbergstraße (1st floor, approximation)** (`tu_mensa`) are approximations of the two real canteens, based on a student's description, the studierendenWERK photos and the TU accessibility page. Room dimensions are estimates. See 9.1 for exactly what comes from which source.

  Default settings (partly cloudy, November), 20 seeds:

  | KPI | BHT (real) | TU (real) |
  |---|---|---|
  | Visitors / day (demand profile per venue) | ~620 | ~740 |
  | Mean meal wait incl. stations (P90) | 5.3 min (8.6) | 5.4 min (8.8) |
  | Peak queue overflow outside lanes | ~26 people | ~24 people |
  | Balking (no seat / queue too long) | 9.4 % | 0.2 % |
  | Peak lunch throughput | ~230 /h | ~317 /h |
  | Seated time too dark (Nov, partly cloudy) | 16 % | 12 % |

  At BHT, seats are the bottleneck: ~200 seats on the Mensa level, so about 18 % of the 11:30 wave finds no table within 2 minutes. At TU, the two main-dish lines are the bottleneck (peak ~18 people each), while the hall has spare seats.

### 9.1 Sources for the BHT & TU approximations (and what is estimated)

| | BHT Mensa (Luxemburger Str. 9, Haus Bauwesen) | TU Mensa (Hardenbergstr. 34) |
|---|---|---|
| Room size & shape | **Estimated**: ~36 × 29 m rectangle, kitchen strip behind the counters left out | **Estimated**: ~52 × 54 m, kitchen block (top right) left out, glass façade at the bottom |
| Doors / stairs | Student's description: entrance stairs (with trays) on the left, exit stairs on the right; a level door added on the front | TU accessibility page: a staircase from the campus entrance leads up into the serving area, a second staircase leads from the seating hall back down; elevator behind the rear entrance |
| Serving | studierendenWERK photos: back-wall counters + free-standing island counters, salad bar, soup, cashier area, open staircases to a gallery. Student: 6 lines (4 identical), 3 vertical cashier lanes with salad/pasta/fruit/yoghurt/cake station and tray carts, dish return by the exit | studierendenWERK photos/captions: Aktionsstand (front cooking), Pastatheke, Salatbar, main-dish counters, starters/desserts |
| Seating | Student: 6-seat squares, round tables, 2-seat tables, sofas, normal chairs | Photos: round wood-floor islands edged by curved green benches with tables inside, rows of wooden tables with green chairs, window tables, round tables |
| **Estimated** | Room dimensions, kitchen depth, exact counter positions, furniture counts (202 seats), service times, columns; upper gallery seats not modelled | Room dimensions, kitchen block, number of cashiers (4), furniture counts (362 seats), service times; gallery rooms (82 + 56 seats per the TU room database) not modelled |

Both layouts are ordinary layout files: correct anything you know better in the editor and save.

---

## 10. Assumptions & limitations

- Each group occupies one furniture item and queues as one unit: its service time is the sum over its members. Groups don't join adjacent tables or split up.
- Walking time between service points isn't modelled, and neither are queues physically blocking aisles. Overflow is reported as a count, not as an obstacle.
- Sound sources sit at item centres. The barrier test uses 2D footprints only, with no diffraction over the top and no reflections beyond what γ absorbs.
- The Lombard effect uses the previous minute's level, which avoids an implicit fixed-point solve.
- Egress is a raster approximation (0.1 m cells): an aisle of exactly 1.2 m may register as 1.1–1.2 m.
- The seed personas and emission levels follow the specification. They are not yet calibrated. Replace them through the Personas tab once survey data exists.

- Lighting is a simple daylight-factor model, not a ray-traced simulation. Blinds, neighbouring buildings and reflections are not modelled. Glare is a yes/no flag per seat.
- Weather is one setting per run, not a weather time series.
- Stations, food lines and cashiers serve whole groups; walking between them takes no time.

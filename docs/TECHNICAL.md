# Technical documentation

How the simulator is built and how the model works. For a plain-language guide, see [USER_GUIDE.md](USER_GUIDE.md).

**Contents:** 1 Architecture · 1b Simulation approach, libraries and why · 1c How a run works, step by step · 2 Simulation model · 3 Service flow · 4 Self-service stations · 5 Elevators & accessibility · 6 Live view (playback) · 7 Personas & persistence · 8 Data schemas & API · 9 Sample layouts & sources · 10 Assumptions & limitations

## 1. Architecture

```
backend/
  app/
    main.py          FastAPI endpoints (+ serves frontend/dist if built)
    schemas.py       Pydantic models: layout_config, personas, simulation request
    geometry.py      rotated rectangles, SAT overlap, vectorised segment tests
    validation.py    collisions, ≥1.2 m egress aisle (raster + distance transform), power reach
    acoustics.py     propagation model, precomputed source→listener coefficient matrices
    menu.py          studierendenWERK menu parser (JSON-LD), diet / pork / fish / tag detection, counter placement
    engine.py        one Monte Carlo replication (agents, dish choice, group splitting, seat choice, Lombard, stress)
    runner.py        multi-seed loop, KPIs, heatmap aggregation, telemetry export
    data/
      personas.json            10 seed personas (editable through the UI and API)
      furniture_presets.json   palette presets
      room_templates.json      30×10 conservatory hall, 20×15 L-shape, BHT and TU halls
      layouts/                 baseline_grid, zoned_hub, bht_mensa, tu_mensa
      menus/                   built-in menu weeks for BHT and TU Hardenbergstraße
  scripts/build_samples.py     regenerates presets, templates and sample layouts
  storage/                     created at runtime: saved layouts, personas, runs + telemetry
  tests/test_core.py
frontend/
  src/App.tsx                  shell: Design layout / Live view / Results / Compare layouts / Menu / Personas
  src/components/Floorplan.tsx SVG editor + heatmap overlays + live people layer
  src/components/LiveView.tsx  animated playback of one simulated day
  src/components/MenuEditor.tsx  menus: import, day tabs, dish table, counter placement preview
  src/components/FoodResults.tsx what people ate: dishes, counters, diets, reasons, persona × dish
  src/components/…             Palette, Inspector, ModesEditor, TimeSeriesChart, Scorecard, PersonaEditor, StaffEditor
start.ps1 / start.sh           one-command setup + run
```

## 1b. Simulation approach, libraries and why

### What kind of simulation this is

The engine is a **discrete-time, agent-based Monte Carlo simulation** written from scratch in Python:

- **Agents** are visitor *groups* (1–6 people). Each group has its own persona, arrival minute, activity plan, card balance, seat preference and walking speed, and moves through a state machine: `AT_STATION` (tray cart, top-up machine, self-service station, cutlery) → `QUEUE_FOOD` → `QUEUE_CASHIER` → `SEARCHING` (for a seat) → an activity state at the table (`EATING`, `WORKING`, `CO_CREATING`, `CALL`, `SOCIALIZING`) → `RETURNING_DISHES` → `COMPLETED`; or it ends early as `BALKED` (no seat, queue too long, no money) or `LEFT_EARLY_NOISE`.
- **Time** advances in fixed 1-minute ticks (390 ticks for 08:00–14:30). Every tick: new groups arrive, every service point processes one minute of work, seated groups advance their activity, the sound field is recomputed, stressed groups may leave, and positions are recorded.
- **Service points** (tray carts, food counters, stations, top-up machines, cashier lanes, the tray return) are **FIFO queues with a work budget**: each tick a server removes 1 minute of service work from the front of its queue. A person's service time is drawn per visit (Normal around the feature's seconds-per-person, scaled by portion size, persona speed or the cashier's speed).
- **Monte Carlo:** one simulated day is one *replication* ("seed"). A run repeats the day `n_seeds` times (default 20) with different random numbers and reports mean, standard deviation, min/max and a 95 % confidence interval for every KPI.

**Why not a simulation framework?** We looked at the usual options:

| Option | What it is | Why we didn't use it |
|---|---|---|
| **SimPy** | discrete-event simulation (processes, resources, an event queue) | Queues would be easy, but the acoustic model needs the *whole room's* state every minute (who is talking where, how loud). With events at arbitrary times we would have to resample the sound field at every event; a fixed minute grid makes noise, stress and the Lombard effect a single vectorised step. Minute resolution is also what the KPIs, heatmaps and replay need. |
| **Mesa** | agent-based modelling framework (scheduler, grid/continuous space) | Adds a scheduler and space abstractions we don't need. Our agents interact only through shared resources (seats, queues, sound), which plain NumPy arrays and deques handle faster. One Mesa step per agent in Python would make 20 seeds take minutes instead of ~6 s. |
| **AnyLogic / Vadere / JuPedSim** | commercial or research pedestrian simulators | Heavy installs, no simple JSON API, and the pedestrian physics (social-force models) are far more detail than a 2-day hackathon tool needs. They also don't model noise or seat choice. |

A custom engine of ~1,300 lines keeps everything in one file (`engine.py`), runs in about 0.25 s per simulated day, and depends only on NumPy.

### Libraries and what each one does

**Backend (Python 3.10+)**

| Library | Used for | Why this one |
|---|---|---|
| **NumPy** | All numerical work in the engine: the random generators (`np.random.default_rng`, one independent stream per seed and purpose: arrivals/behaviour, cashier rota, entrance choice, seat preferences), per-minute arrays (occupancy, queue lengths, noise per item), the source→listener attenuation matrices and the 1 m traffic and noise grids. | Vectorised arithmetic: the sound level at every table is one matrix–vector product per minute (`E_src @ coef`) instead of a Python double loop. The modern `Generator` API gives reproducible, independent streams. |
| **SciPy** (`scipy.ndimage`) | Layout validation: `distance_transform_edt` finds where a 1.2 m-wide body fits (fire-egress aisle), `label` finds the aisle network connected to an exit. | A well-tested Euclidean distance transform; writing one by hand is slow and error-prone. Only the validator uses SciPy; the engine itself doesn't. |
| **Pydantic v2** | `schemas.py`: every layout, persona, staff profile and simulation request is a typed model, validated at the API boundary. Defaults (e.g. `own_food_prob = 0.05`) live there, unknown keys are kept (`extra="allow"`), and old files are migrated (retired `light` features are dropped). | One source of truth for the data format, shared by the API, the engine and the tests; invalid JSON fails with a clear message instead of a crash deep inside the simulation. |
| **FastAPI** + **uvicorn** | `main.py`: the REST API (layouts, personas, staff, validate, simulate, runs) and serving the built frontend from `frontend/dist`. | Typed endpoints straight from the Pydantic models, automatic docs at `/docs`, and one process for API and UI, so the start script is a single command. |
| **pyarrow** (optional) | Writes per-minute telemetry as Parquet. | Compact and fast to load in pandas / Polars for later analysis. Without it the runner falls back to `csv.gz` (standard library `csv` + `gzip`). |
| **pytest** + **httpx** | `tests/test_core.py`: the tests for geometry, validation, acoustics, the service flow order, croissants before 11:00, card top-ups, seat spread, chair borrowing, staff speeds, the heatmap grids, playback, the menu parser, counter placement, dish choice by diet and budget, group splitting and the API. | Standard Python testing; httpx powers FastAPI's `TestClient`. |
| standard library | `dataclasses` (the `Group` and `Server` agents), `collections.deque` (FIFO queues), `math`, `json`, `uuid`, `pathlib`; `re` + `json` parse the menu's JSON-LD and `urllib.request` fetches the Mensa page for the import. | No extra dependencies needed; no HTML parser library, because the menu data is a JSON block inside the page. |

**Frontend (TypeScript)**

| Library | Used for | Why this one |
|---|---|---|
| **React 18** | The whole UI: layout editor, live view, results, comparison, persona and staff editors. | Component state fits an editor well (select, drag, undo), and it's widely known. |
| **TypeScript** | `types.ts` mirrors the Pydantic schemas, so a field renamed in the backend breaks the build instead of silently showing nothing. | Type safety for a data-heavy UI. |
| **Vite** | Dev server and production build into `frontend/dist`. | Fast builds (~1 s), zero configuration. |
| **SVG** (no chart or canvas library) | Floor plan, furniture, heatmaps, people, charts. The SVG `viewBox` is in metres, so one unit on screen is one metre in the model. | No coordinate conversions; dragging and snapping are simple arithmetic; crisp at any zoom. |
| own code: `movement.ts` | A* path finding on the 0.3 m navigation grid, line-of-sight path smoothing, a path cache, standing-spot assignment and a separation step. | A pathfinding library would need its own grid format; our grid comes straight from the backend recording, and the A* with a binary heap is ~150 lines. |

Other runtime dependencies: none. No database: everything is JSON files in `backend/storage/`.

## 1c. How a run works, step by step

1. **Request.** The browser sends `POST /api/simulate` with the layout, the parameters (seeds, closing time, demand, absorption, playback, menu day) and the chosen menu; personas and cashier profiles come from the server's store unless the request carries its own. FastAPI validates it into Pydantic models.
2. **Preparation (once per layout, `engine.prepare`).**
   - Seating items, their capacity per mode and minute, and seat positions.
   - Service points from the room features (`_server_specs`): kind, service time, opening hours, queue front, queue direction, turn and start side.
   - Acoustics (`acoustics.py`): for every pair of items the attenuation (distance decay with absorption γ, barriers ≥ 1.4 m high, call-pod enclosures, walls of concave rooms) is turned into a linear coefficient matrix; the same for every 1 m grid cell for the noise heatmap.
   - The navigation grid (0.3 m cells; furniture, counters, columns, stairs, lifts blocked with 0.12 m clearance).
   - Seat preference scores per item (near exit, quiet back, by the wall, …).
   - With a menu: the day's dishes are placed on the counter slots (`build_menu_ctx`, section 3b) and turned into price, popularity, tag and diet-eligibility arrays.
3. **Replications (`engine.run_seed`, `n_seeds` times with seed = base seed + k).** Groups are generated from the personas (Poisson count, arrival windows, group size, activity plan, balance, preferences), then the minute loop runs as described in section 2 and 3. The first seed also records the live-view playback.
4. **Aggregation (`runner.py`).** Per seed: KPIs, per-persona outcomes, per-server queues and utilisation, per-item occupancy and noise, traffic and noise grids. Across seeds: mean, sample standard deviation (`ddof=1`), min, max and the 95 % confidence half-width `1.96 · sd / √n`. Time series (queues, sound level, states) are averaged per minute.
5. **Storage.** The result, the layout snapshot, the persona and staff snapshots go to `backend/storage/runs/<run_id>/`; the playback is stored separately in `playback.json` and merged back when the run is opened, so the run list stays fast.
6. **Display.** The browser shows the scorecard and charts, and the live view replays the recorded day, interpolating movement between minutes with A* paths.

**Reproducibility:** the same layout, personas and base seed give exactly the same numbers. Independent random streams per purpose (seed, seed + 104729 for the cashier rota, seed + 7919 for entrances, seed + 31337 for seat preferences) mean that, for example, changing the cashier profiles doesn't reshuffle who arrives when.

**Performance:** BHT with ~1,100 visitors: about 0.25 s per simulated day without a menu and 0.4–0.5 s with one (every person makes a dish choice, parties split and merge), so 20 seeds take roughly 6–14 s on a laptop; the playback is ~1–1.5 MB of JSON.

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
- **Utility** = 1.0·group_fit ± 1.5·power (if needed) ± 1.5·writable surface (if needed) + 3.0·call pod (call seekers) − 0.15·max(0, L_local − limit) − 0.6·sharing + 1.6·location preference + 0.3·random. The weights are in `engine.UTILITY_WEIGHTS`.
- **Location preference:** each group draws one preference per visit from the persona's `seat_preferences` weights. Scores per item are in [0, 1]: `near_exit` / `near_entrance` / `near_food` = 1 − distance to the nearest stair landing / food line or cashier ÷ (half the room diagonal); `quiet_back` = distance from the serving area ÷ its maximum; `by_the_wall` = 1 − wall distance ÷ 4 m; `lounge` = 1 for sofas and armchairs; `anywhere` = closeness to a random seating item drawn for the group. This spreads groups over the whole hall instead of everyone picking the same "best" tables.
- **Seats:** each item keeps a bitmask of taken seats; a group takes specific free seat indices (first within the current capacity, then any). The recording sends the bitmask, so every seated person is drawn on their own chair.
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
| also | lunch covers, call hours, mean/peak room dB, mean experienced dB, morning/lunch seat utilisation, per-persona balk/exit/served %, meals / croissant breakfasts / snacks sold |

### 2.5b Chairs and chair borrowing

**Seating style** (`seating_style` in `engine.py`, `seatingStyle` in `util.ts`, same rules) decides where an item's guests sit. The item's `seating` field wins if set; the editor's **Seating** select sets it. Otherwise:
- Call pods and items 1.4 m or taller → `none`.
- Names without "table" / "desk" / "tisch" that contain sofa, armchair, couch, banquette, pod or divider → `none`.
- Items with no seats → `none`.
- A name with "bench" / "bank" → `benches` if it is a table, else `none` (the bench itself is the seat).
- Height ≥ 1.0 m → `stools`.
- Everything else → `chairs`.

With `chairs` / `stools`, guests sit on chairs drawn around the table (the same spots block the walking grid). With `benches` they sit on bench strips along the long sides. With `none` they sit on the item itself, along its long axis; the plan draws such seats with a backrest on the side facing the nearest wall (not for benches), armrests and one cushion per seat.
Each item has a seating style (`item.seating`: `chairs`, `benches`, `stools`, `none`; inferred from the label and height if missing: sofas / armchairs / pods / dividers / banquettes → none, labels with "bench" → benches, height ≥ 1.0 m → stools, otherwise chairs). The editor draws one chair per seat (long sides first, then the ends) and hides chairs that would stand in a wall or another piece of furniture.

If a group of 3+ finds no table with enough free seats, it tries (probability 0.8) to **pull up chairs**: it picks, by the usual utility, a table that allows its task, has at least one free seat and is at most `MAX_EXTRA_CHAIRS` = 2 short, and takes the missing chairs from free seats at tables with movable chairs within 6 m (nearest first). The donor tables' capacity drops and the receiving table's capacity rises by the same number; the chairs go back when the group leaves the table. KPIs: `chairs_borrowed`, `groups_pulling_up_chairs`; per item `chairs_pulled_up`. The live recording has `chair_moves` = `[minute, item, ±chairs]`, so the frontend draws the moved chairs (orange) and seats people on them.

### 2.5c Speeds: self-service, machines and cashier staff
Food lines and the self-scooped stations (bakery, salad, soup, yoghurt, fruit, dessert) take `service_s × portion_size / scoop_speed` per person; tray carts, cutlery and the top-up machines take `service_s / scoop_speed` (persona fields, default 1). Cashier lanes take `service_s × time_factor` of the cashier on duty. Cashier profiles (`StaffProfile`: `staff_id, name, time_factor, weight`) live in `backend/storage/staff.json` (seed `backend/app/data/staff.json`: fast 0.75, average 1.0, slow 1.3, trainee 1.6; API `GET|PUT /api/staff`, `POST /api/staff/reset`). Each seed draws one profile per lane by weight from a separate random stream, unless the lane's `staff_id` pins one. Each run stores the staff snapshot (`staff.json`) and, for the recorded day, who was on which lane (`playback.staff`). The persona's `walk_speed_mps` (default 1.3 m/s) is used for movement in the live view.

### 2.5d Card balance and top-up machines
If the layout has `station_kind: topup` machines (open all day, 30 s per person ÷ `scoop_speed`), every person in a group that starts a purchase gets a card balance ~ Exponential(`balance_mean_eur`). If it is below the price of the purchase, that person needs to top up. With a menu the price is the person's own dish (plus soup), at their `price_group`'s price (student / staff / guest, taken from the menu). Without a menu flat prices apply, set near the real studierendenWERK levels: meal 2.50 / 4.60 / 5.30 €, breakfast 1.60 / 2.00 / 2.30 €, snack 1.30 / 1.60 / 1.80 €. The machines take banknotes only: each such person has notes with probability `has_cash_prob`; a lone visitor without notes leaves (counted as balked, KPI `turned_away_no_cash`), in a group a friend pays. With probability `forget_topup_prob` the group forgets: it is only stopped at the cashier, goes to the shortest top-up queue and then joins a cashier queue again (`sent_back_to_top_up`). Otherwise the top-up comes first, before the tray. KPI `card_topups` counts the people who topped up.

### 2.6 Traffic heatmap
Every minute each group present has a position: its table when seated, its spot in a queue (see section 6), the cashier exit after paying, or its last position while searching. When the position changes between two minutes (including entrance → first position, last position → exit, and a split-off party → its group's table), the move is routed over the walkable floor (`NavRouter`, below) and added to a **0.5 m grid** (`result.grid.traffic_grid`) as footfall. The grid is summed per period (morning / lunch / extended), averaged over seeds and divided by the period's hours and the cell width: `result.grid.traffic[period]` = people per hour walking through each metre of floor, shown in the **Where do people walk?** overlay.

**`NavRouter`** (built once per layout in `prepare`, shared by all seeds) turns the walkable grid into a graph:
- 8 neighbours, no corner cutting;
- an extra cost of 1.5 for cells next to an obstacle, so routes keep to the middle of aisles;
- only the largest connected area counts as floor, and every position is snapped to its nearest cell there (SciPy `distance_transform_edt`).

A move with a clear straight line is drawn straight. Otherwise the shortest path comes from a Dijkstra tree (SciPy `csgraph.dijkstra`) rooted at one end. Up to 1,500 trees are cached, so routing adds little time to a run.

### 2.7 Telemetry (Schema 3)
Per run, either the first seed (default), all seeds or none is written to `backend/storage/runs/<run_id>/sim_telemetry.parquet` (or `.csv.gz` without pyarrow). Columns: `layout_id, seed, minute, group_id, persona_id, group_size, state, item_id, local_db, db_excess, utility_score`. There is one row per group per minute while it is searching or seated, plus one row for each terminal event (BALKED, LEFT_EARLY_NOISE).

---

## 3. Service flow (tray → food → cashier → cutlery → seat → dish return)

The flow switches on automatically as soon as a layout has at least one `cashier_lane`. Layouts without one (the two concept layouts) skip the purchase and go straight to the seat search.

The journey of a group that buys a meal:

1. **Tray** (`tray_station`, 4 s per person): the open cart with the smallest queue, weighted by distance to the food line the group is heading for.
2. **Food line** (`food_line`, from 11:00): with a menu, **every person picks their own dish** (section 3b) and the group may split up. Without a menu, the group picks an offering by the persona's `menu_weights`, then the shortest queue among lines with that offering. Lines with the same offering are interchangeable.
3. **Extras** (optional): self-service stations rolled from `station_probs` (salad, soup, dessert, yoghurt, fruit, cake, coffee), and/or the side station inside the cashier lane (`side_station_prob`, ~0.5 min per person).
4. **Cashier**: the shortest open lane.
5. **Cutlery & napkins** (`station_kind: cutlery`, 5 s per person): always after paying for a tray, 30 % for snacks. **Water refill** comes after that.
6. **Seat search**, then the activity steps (eat / study / talk / call).
7. **Dish return** (3 s per person by default) on the way out, then the exit.

**Not everyone returns something:** groups that only study, read or work at a laptop never bought anything and walk straight to the exit. Some bring their own lunch: before a meal or breakfast purchase, each group skips buying with the persona's `own_food_prob` (Bachelor/Master lunch 8 %, PhD 10 %, staff 12 %, professors 3 %, externals 2 %, breakfast 10 %); they go straight to a seat and leave without the tray return (KPI `brought_own_food`). Half of the snack buyers (a coffee in a paper cup, a croissant in a bag: `SNACK_NOTHING_TO_RETURN` = 0.5) also leave directly.

**Before 11:00 (breakfast):** food lines are closed by default (`active_min` 11:00–14:30). A meal purchase becomes a **breakfast** if a `bakery` station (croissants & pastries, open 08:00–11:00) is open: tray → bakery → (coffee, more likely than usual) → cashier → cutlery & napkins → seat. Breakfast stays last 60 % of the persona's eating time. Without a bakery, a meal before 11:00 becomes a snack.

**Snacks:** before a `socialize` step a group buys a snack (no tray: extras such as coffee, cake or croissants, then the cashier). Override per step with `purchase: meal | snack | none`.

- **Queue patience:** if the expected wait on arrival (queued work at the chosen food line plus the shortest cashier queue) exceeds `queue_patience_min`, the group leaves (`BALKED`, counted as *queue balking*). With a menu, dishes whose counter queue is too long are simply not considered; if that rules out every dish for most of the group, the group leaves as queue balking.
- **Servers** are FIFO queues processing 1 minute of service work per tick. Each person needs ~Normal(service_s, 25 %): food line 21 s, cashier 20 s, station 12 s by default, all editable per feature. A queue longer than the feature's `queue_capacity` counts as **overflow** (people standing in walkways).
- Groups that are already seated (for example a studier going to lunch) keep their table while they fetch food.
- **Noise:** food lines (60 dB) and the dish return (66 dB) are static sources while active. Queueing groups of 2+ talk at 60 dB at their queue position.

States: `QUEUE_FOOD`, `AT_STATION` (tray carts, cutlery and self-service stations), `QUEUE_CASHIER`, `RETURNING_DISHES`. KPIs: mean and P90 meal wait, queue balking %, peak queue overflow, overflow person-minutes, food-line and cashier utilisation, meals, breakfasts and snacks sold. Per service point you get peak and mean queue, utilisation and people served (**Queues** overlay, "Service points" table and **Queues** chart).

**Demand:** a layout's `demand_scale` multiplies every persona; `persona_demand` (for example `{"P_PHD": 1.5}`) scales individual personas. The simulation panel's *How busy?* overrides the global factor for a single run.

## 3b. Real menus, dish choice and groups that split up

**Menus** (`backend/app/menu.py`, schema `Menu → MenuDay → Dish`) come from the studierendenWERK BERLIN Mensa pages. Each page embeds the next two weeks as schema.org JSON-LD (`@graph` of `Menu` objects with `hasMenuSection` → `hasMenuItem` → `offers` + `suitableForDiet`). `parse_stw_html` reads that, so the import needs no browser and no PDF parsing. `POST /api/menus/import {"mensa": "bht" | "tu"}` fetches the page from the machine running the backend and saves the menu in `backend/storage/menus/`. Two weeks (BHT and TU Hardenbergstraße, 07.–11.12.2026) ship as samples in `backend/app/data/menus/`, so everything works offline.

Per dish the parser derives:

| Field | How |
|---|---|
| `category` | section *Essen* → `main`, *Aktionen* → `special`, *Suppen* → `soup`; items under 1.00 € in those sections (grated cheese, vegan cheese) → `extra`, ignored. Salads, sides and desserts stay at the self-service stations and are not imported as dishes. |
| `diet` | `vegan` / `vegetarian` from `suitableForDiet`; otherwise `fish` if the name contains a fish word (Seelachs, Fischstäbchen, …), else `meat` |
| `pork` | meat dishes whose name contains Schwein, Speck, Currywurst, Schinken, … |
| `tags` | keyword lists: `junk` (pizza, burger, pommes, schnitzel, bällchen, …), `pasta`, `asian`, `hearty`, `healthy`, `sweet` |
| `half_of`, `portion` | "1/2 …", "Halbe Portion …" → linked to the full dish, portion 0.5, same diet and tags |
| `popularity` | 1.0 base, +0.6 junk, +0.3 pasta, −0.35 sweet, +0.2 vegan/vegetarian; soup 0.15; half portions ×0.35; cheap specials under 2 € (plain fries) ×0.35 |
| `prices` | the three offers: students, staff (Bedienstete), guests |

All of it is editable in the **Menu** tab and saved as JSON.

**Counter slots.** Each `food_line` has a `counter_slot` (falls back to its `offering`); lines with the same slot serve the same dishes. At BHT the six counters are four slots: **A** (top pair), **B** (bottom pair), **C** and **D** (the two middle counters). At TU each line is its own slot (Essen 1–3, Aktion, Pasta, Aktion 2). `assign_counters` places every dish that the user hasn't fixed to a counter:

1. Expected demand per dish = popularity × e^(−0.35 · student price) × the share of a default diet mix that may eat it.
2. Slot names act as hints: a slot called "Pasta" first gets the most-demanded pasta dish, "Aktion" a special, "Wok" an asian dish, "Pizza" a junk-food dish.
3. Remaining mains in order of demand: one per empty slot (pairs first, because they have the most lines), then each extra dish to the slot with the lowest demand per line. With fewer dishes than slots, the top dishes are also served at the leftover slots.
4. Soup goes to the slot with the lowest demand; half portions go with their full dish.

`POST /api/menus/preview` returns this placement for the Menu tab.

**Dish choice per person** (`choose_meals` in `engine.py`). For each member of a group that starts a meal purchase while food is served:

1. **Diet** drawn from the persona's `diet_mix`: `anything`, `no_pork`, `halal_kosher` (vegan, vegetarian or fish, because the menus carry no halal or kosher label), `vegetarian`, `vegan`.
2. **Budget** = `max_spend_eur` × e^(N(0, 0.25)), so individual limits spread ±25 %.
3. **Eligible dishes:** allowed for the diet, price (for the persona's price group) within budget, counter open, and wait at the counter + shortest cashier wait ≤ `queue_patience_min`.
4. **Utility** per dish = ln(popularity) + Σ taste[tag] + taste[meat] (meat or fish, only for `anything` / `no_pork` eaters) − `price_sensitivity` · price − 0.12 · counter wait in minutes + Gumbel noise. "Nothing" has utility −1.5 + `pickiness` + Gumbel noise. The person takes the best option, which is a multinomial-logit choice.
5. If the person takes nothing, the reason is recorded: `diet` (no dish allowed at all), `budget` (allowed dishes all too expensive), `queue` (affordable ones all too long a wait) or `taste` (didn't beat "nothing").

With probability `soup_prob` a buyer also takes the soup if the budget allows; if the soup is served at another counter, their party queues there too (a `food:<slot>` stop in the plan).

**What happens next:**

- **Nobody in the group found a dish:** mostly queue → queue balking. Otherwise the group leaves the Mensa with probability `no_match_leave_prob` (KPI `left_nothing_suitable`), else buys a snack instead (`snack_instead_of_meal`).
- **Some members found nothing:** they come along with the others without food (`came_along_without_food`).
- **Everyone wants dishes from the same counter:** the group stays together as before.
- **Dishes from different counters: the group splits into parties**, one per counter. Each party is its own `Group` (with `parent` set): its own tray, food queue, soup stop, cashier (balance check per person, a friend covers missing banknotes), cutlery.
- **The first party to finish** looks for a table for the **whole** group, or goes back to the table the group already holds. It sits down; the group is now "present" with that party's size.
- **Later parties** walk to the table and merge into the group one minute later. With probability 0.35 a party first wanders past another table for 1–2 extra minutes, looking for its friends. If the table isn't found yet, they wait.
- When a party merges, the group's remaining eating time is extended to at least 80 % of a full meal, so late arrivals get to eat too.
- If the group gives up searching, or has already left, the remaining parties leave on their own after buying.

KPIs: `groups_split_up`, `regroup_delay_min` (minutes from the first party sitting down until each later party joins).

Only the people present count everywhere: for state counts, noise emission, experienced noise and the live view's seat bitmask (`present_bits`). Seats are reserved for the whole group from the start.

**Results** (`result.food`):

- `dishes`: sold per day, share, counters, price, by persona;
- `slots`: what each counter served, people served, peak queue, utilisation;
- `diets`: people, found a meal, nothing for them, left, mean wait;
- `no_match_reasons`;
- `revenue_eur` (dishes, soups, snacks and breakfasts).

Per persona: `left_nothing_suitable_pct` and `mean_spend_eur`. A run uses one day: `params.menu_day` is an index into the menu's days, and the request carries the `menu` object. The run folder stores `menu.json`.

**Persona food fields and seed values:**

| Persona | diet mix (anything / no pork / halal-kosher / vegetarian / vegan) | max spend € | price sensitivity | strongest tastes |
|---|---|---|---|---|
| Bachelor (lunch, team) | .45 / .05 / .17 / .20 / .13 | 4.00 | 0.45 | fast food .7, pasta .4 |
| Bachelor breakfast | same | 3.50 | 0.50 | fast food .6 |
| Master (lunch, study) | .42 / .05 / .15 / .23 / .15 | 4.50 / 4.00 | 0.40 / 0.45 | fast food .5, pasta .4, asian .4 |
| PhD | .45 / .05 / .12 / .23 / .15 | 5.00 | 0.30 | healthy .4, asian .4 |
| Staff | .55 / .05 / .08 / .20 / .12 | 7.00 | 0.15 | hearty .5, meat .5 |
| Professor | .55 / .05 / .05 / .25 / .10 | 9.00 | 0.10 | hearty .4, healthy .4 |
| External | .60 / .05 / .10 / .18 / .07 | 9.00 | 0.15 | fast food .5, meat .5 |

Staff and guests pay roughly two to 2.3 times the student price, so their budgets are higher. These are estimates to replace with survey data.

## 4. Self-service stations

Feature type `station` with `station_kind` ∈ `bakery, cutlery, yoghurt, cake, dessert, coffee, fruit, salad, soup, water`. Each station is its own FIFO queue, like a food line: by default 12 s per person (cutlery 5 s, water 10 s) and a queue area for 4 people. It is drawn along the nearest wall unless `rotation_deg` is set, which makes it a freestanding island.

- When a group starts a purchase, it rolls once per station kind present in the room against the persona's `station_probs`. Snacks and breakfasts only consider bakery, coffee, cake, dessert, yoghurt, fruit and water.
- Stations are visited **after the food line and before the cashier**. **Cutlery & napkins** and **water refill** come **after paying**, before the seat search.
- If several stations share a kind, the group picks the one with the shortest queue. Opening hours by default: bakery 08:00–11:00; coffee, water, cake and cutlery all day; the others 11:00–14:30. A station's own `active_min` overrides this.
- Queueing groups of 2+ add chatter noise at the station, and stations appear in the **Queues** overlay and the service-point table.
- The built-in side station inside a cashier lane (`side_station: true`) still exists, for lanes where salad, pasta and desserts are part of the lane itself.

## 5. Elevators & accessibility

Feature type `elevator` (default 2.0 × 2.2 m) is a solid obstacle for collisions and egress. It is **not** used as a fire-egress route. The validator raises `NO_STEP_FREE_ACCESS` when a floor is reachable only by stairs, meaning it has neither an elevator nor a level `entry_door`. Both real-canteen samples have their lifts where the floor plans show them.

## 6. Live view (playback)

With `params.playback` (on by default) the first seed is recorded minute by minute and returned as `result.playback`:

- `groups`: `[persona index, size, entrance index, exit index, walking speed in cm/s, parent]` per group. `parent` is −1 for a group and the parent's index for a party that split off to buy at another counter (parties are appended when they split).
- `menu` (with a menu): date, weekday, the dishes per counter slot and each food line's slot. The live view labels the counters with today's dishes.
- `frames[t]`: a flat list of 6 integers per group present at minute *t*: `group, state, x·10, y·10, item, extra`. Seated groups have `item ≥ 0` and `extra` = the bitmask of the seats they hold at the table.
- `nav`: the walkable floor on a 0.3 m grid. No furniture is walkable: a cell is blocked if **any part** of it (grown by 0.12 m clearance) touches a table, sofa, counter, station, column, stair or lift. Chairs and stools (at the same spots the editor draws them, for the item's largest seat count) and bench seats are blocked too. Cashier lanes stay walkable only where people queue inside the lane; lanes with a queue beside them are blocked. Groups in the flow have `item = −1`, their position in decimetres, and `extra` = server index + 1 (which cart, counter, station or lane).
- `item_db[t]`: the sound level at every item at minute *t*.
- `entrances`, `exits` (stairs by role at their `landing_x/landing_y`, else their centre; otherwise doors) and `servers` (id, kind, station kind, label, queue front and direction).

- `noise_grid`: the room's sound field on the 1 m grid every 2 minutes (`frames` = one dB value per inside cell, row by row; `inside` marks which cells are in the room). Drawn by the **Noise right now** heatmap. **Traffic + noise** draws the noise map at reduced opacity with the traffic layer on top in a single purple hue whose opacity grows with footfall (the Results tab has the same combination as *Walking + noise*).

The **Traffic (last 15 min)** heatmap is computed in the browser from the frames: every group's move between consecutive minutes (entrance → first position, position → position, last position → exit or → its group's table) is routed with the same path finder as the people and drawn into a 0.5 m grid, so the map shows the actual walking lines along the aisles.

Speeds go from real time (1/60 simulated minute per second, clock with seconds) to 15 simulated minutes per second; the timeline, a *Go to* time field and ±1 / ±10 minute steps let you replay any moment.

Queues are **single straight lines**, 0.6 m per person. The line starts at the counter front and runs along the queue direction; after `queue_row_people` people (default 30, i.e. effectively never) it turns once by a right angle, or towards `queue_turn_deg` if set, and continues straight: it never doubles back into a second row. The direction is the feature's `queue_dir_deg` if set (0° = +x / right, 90° = +y / down on the plan; the front sits just outside the footprint on that side), otherwise automatic: the inward wall normal, the island's +normal side, or back up a cashier lane. `queue_side_deg` picks the side of the counter where the first person stands; when it differs from the direction, people line up *along* that side of a long counter, starting at its downstream end (the tray return uses this: the line runs along the top of the return counter, starting at the exit end). Cashier lanes with `queue_side_deg` set have people walking **beside** the lane (the lane itself, where trays slide, is then blocked for walking); without it they queue inside the lane. The editor draws the same spots as a dotted line (`util.queueGeom` / `queueSpot` mirror `engine._server_specs` / `qpos`). Group members stand one behind the other along that direction.

**Movement in the browser** (`frontend/src/movement.ts`): every person has a target spot for each minute: their own chair (from the seat bitmask; on sofas and benches along the seat) or a standing spot. Standing spots are snapped to the nearest free walkable cell, and a used cell blocks its four neighbours, so standing people never overlap. Only the largest connected walkable area is used, so nobody gets routed into a pocket enclosed by chairs.

Between two minutes each person walks from the old spot to the new one:
- **Straight** only if the whole line runs through cells that are at least one cell away from any obstacle.
- **Otherwise an A* path** on the `nav` grid: 8 neighbours, no corner cutting, an extra cost next to obstacles so people walk in the middle of aisles.
- **Smoothing:** the path is shortened with the same clearance test; in tight spots it falls back to a plain line-of-sight test over at most six cells.
- **Chairs and seats:** someone getting up from a chair first steps to the nearest free cell, and someone sitting down steps off the path into their chair; no other part of a path enters a blocked cell.
- Paths are cached. They walk at their persona's speed, start at a staggered moment within the minute, and group members follow each other in single file. Arrivals walk in from their stair landing, departures walk to the exit landing. A party that merges into its group walks to the group's table instead of the exit, and the group's newly present members start where that party was. A light separation step keeps walking people at least 0.38 m apart. A recording is roughly 1–1.5 MB of JSON for a busy day.

## 7. Personas & persistence

| What | Where it is stored | Survives restart |
|---|---|---|
| Active personas (used by every run) | `backend/storage/personas.json` (falls back to `backend/app/data/personas.json`) | yes |
| Named persona sets | `backend/storage/persona_sets/<name>.json` | yes |
| Saved layouts | `backend/storage/layouts/<layout_id>.json` (overrides a sample with the same id) | yes |
| Runs (results, layout snapshot, **persona snapshot**, menu, telemetry) | `backend/storage/runs/<run_id>/` | yes |
| Imported or edited menus | `backend/storage/menus/<menu_id>.json` (built-in weeks in `backend/app/data/menus/`) | yes |
| Custom furniture presets | browser `localStorage` | per browser |

Everything in `backend/storage/` is plain JSON. Back up or version that folder to keep your work. The Personas tab can add, duplicate, delete, import and export personas, and save or load named sets. Every persona field is editable either in the form or in the advanced JSON view.

Persona fields beyond the spec: `category` (Bachelor student, Master student, PhD, Staff, Professor, External, …), `menu_weights` (main / veg / special / pasta), `station_probs`, `side_station_prob`, `queue_patience_min`, `stress_recovery_per_min`, `color`, plus per-step `purchase`.

### Seed personas

| id | category | groups/day × layout demand | arrives | does | noise limit |
|---|---|---|---|---|---|
| `P_BACHELOR_LUNCH` | Bachelor student | 30 | lecture breaks 11:30 / 12:15 / 13:15 | eat 25 min, 40 % chat 15 min, big plate (1.2) | 75 dB |
| `P_BACHELOR_BREAKFAST` | Bachelor student | 12 | 08:30–10:30 | croissant 20 min (×0.6), 30 % study | 70 dB |
| `P_BACHELOR_TEAM` | Bachelor student | 6 | 09:00–10:30, 13:20–14:10 | group work (power + writable), sometimes lunch first | 70 dB |
| `P_MASTER_LUNCH` | Master student | 20 | 11:15–12:45 | eat 30 min, 30 % study 40 min | 73 dB |
| `P_MASTER_STUDY` | Master student | 12 | 08:00–10:00 | study ~110 min with power, optional breakfast and call | 62 dB |
| `P_PHD` | PhD | 14 | 12:00–13:00 | eat 35 min, 35 % coffee & talk | 72 dB |
| `P_STAFF` | Staff | 12 | 11:30–13:00 | eat 30 min, queue patience 10 min, quick at the counters (1.2) | 71 dB |
| `P_PROFESSOR` | Professor | 4 | 12:00–13:30 | eat 40 min, patience 8 min | 70 dB |
| `P_EXTERNAL` | External | 6 | 11:30–13:30 | eat 30 min, more specials and desserts, slow at the counters (0.75), walks slowly, low card balance (guest price) | 73 dB |
| `P_COFFEE_BREAK` | Mixed | 14 | 09:15–10:45, 13:30–14:25 | coffee / cake / croissant, talk 20 min | 72 dB |

The values are plausible starting points, not survey data: replace them once you have counts or a survey. If `backend/storage/personas.json` was saved with an older version, press **Reset to seed** in the Personas tab to load this set.

## 8. Data schemas & API

- **Schema 1, `layout_config.json`:** exactly as in the spec, plus optional `name`, `description`, feature `depth_m` (counter) and item property `daisy_chain`. See `backend/app/data/layouts/*.json`.
- **Schema 2, `personas.json`:** as in the spec, plus optional `category`, `activity_variants`, step `probability` and `purchase`, `stress_patience_min`, `stress_recovery_per_min`, `emission_db` and `color`. Unknown keys are preserved, so survey pipelines can add metadata.
- **Schema 3:** see 2.7.

Pydantic validates everything at the API boundary (`backend/app/schemas.py`).

### API

Persona sets: `GET /api/persona-sets`, `GET|PUT|DELETE /api/persona-sets/{name}`. Persona snapshot of a run: `GET /api/runs/{id}/personas`. Older layouts that still contain `light` features load fine; those features are dropped.


| Method | Path | |
|---|---|---|
| GET | `/api/presets` | furniture presets + room templates |
| GET | `/api/layouts` · `/api/layouts/{id}` | list / fetch (saved copies override samples) |
| PUT · DELETE | `/api/layouts/{id}` | save / delete a user-saved layout |
| POST | `/api/validate` | guardrails + egress raster |
| GET · PUT | `/api/personas` · POST `/api/personas/reset` | persona store |
| POST | `/api/simulate` | `{layout, params:{n_seeds, base_seed, absorption_gamma, ceiling_baffles, end_minute, demand_scale, telemetry, playback, menu_day}, personas?, staff?, menu?}` |
| GET | `/api/menus` · `/api/menus/{id}` | list / fetch menus (saved and imported override built-in) |
| PUT · DELETE | `/api/menus/{id}` | save / delete a saved menu |
| POST | `/api/menus/import` | `{mensa: "bht" \| "tu"}` or `{url}` of a studierendenWERK Mensa page: fetch and save the current two weeks |
| POST | `/api/menus/preview` | `{layout, menu, day}` → which dishes each counter serves |
| GET · DELETE | `/api/runs`, `/api/runs/{id}`, `/api/runs/{id}/layout`, `/api/runs/{id}/telemetry` | saved runs |

---

## 9. Sample layouts & sources

Both use the same 30 × 10 m conservatory hall (glass north wall, west door, east counter, 4 columns, 6 outlets).

- **Baseline Cafeteria Grid**: 26 fixed tables (124 seats), one all-day mode, no zoning.
- **Zoned Modular Co-Creation Hub**: a west quiet zone (window desks, an acoustic divider spine, 3 call pods), a central co-creation zone (two powered whiteboard islands, flip-top tables that switch to dining at 11:00) and an east dining/social zone (sofas and dining tables by the counter), separated by rolling dividers. 93 % of its furniture is reused (circular).

Default settings, 20 seeds, base seed 42:

| KPI | Baseline grid | Zoned hub |
|---|---|---|
| Seats | 124 | 102 |
| Balking rate | 1.3 % | 7.9 % |
| Noise early-exit rate | 7.5 % | 6.3 % |
| Master students studying: left because of noise | 85 % | 36 % |
| Mean lunch room level | 63.5 dB | 58.6 dB |
| Circularity | 0 % | 93 % |

The hub's dividers and quiet zone keep most of the morning studiers in when lunch starts and make the hall about 5 dB quieter, at the cost of fewer lunch seats (more balking).

- **BHT Mensa (Mensa level, from floor plan)** (`bht_mensa`) and **TU Mensa (from floor plan, EG)** (`tu_mensa`) are traced from floor plans of the two canteens. See 9.1 for what is traced and what is estimated.

  Default settings, 20 seeds:

  | KPI | BHT | TU |
  |---|---|---|
  | Seats | 273 | 358 |
  | Visitors / day | ~1,100 | ~1,290 |
  | Croissant breakfasts / hot meals | ~100 / ~810 | ~120 / ~950 |
  | Mean meal wait (P90) | 6.5 min (11.1) | 3.3 min (5.5) |
  | Longest queues | the 3 cashiers, ~23–28 people each | the main-dish lines, ~13 people |
  | Peak queue overflow outside lanes | ~50 people | ~13 people |
  | Balking (no seat / queue too long) | 4.4 % | 6.2 % |
  | Noise early-exit rate | 18 % | 17 % |
  | Mean lunch room level | 66.9 dB | 67.2 dB |

  At BHT the three cashiers are the bottleneck when the 12:15 lecture break arrives; the traffic map shows the busiest floor between the food counters and the tray carts, west of the cashiers at the cutlery spots, and on the way to the dish return and exit stairs. At TU the six cashiers keep up, but the hall fills up and the four round islands get loud. In both canteens the professors and the master students who study in the morning are the groups most often driven out by noise.

### 9.1 Sources for the BHT & TU layouts (and what is estimated)

| | BHT Mensa (Haus Bauwesen, Mensa level) | TU Mensa (ground floor, EG) |
|---|---|---|
| Traced from the floor plan | Hall 36.0 × 25.4 m (rooms D M/101 + D M/102), 6 m column grid, two internal staircases (19 steps, 30 cm treads; used for the scale) | Serving block with island counters and a row of cashier booths, entrance lobby with stairs and lifts (east), dining hall with four round islands in a wave (tables inside, curved bench on one side), long tables between the islands, round tables, table row along the façade, stairs down in the hall |
| From photos | wooden tables with chairs and with benches, Chesterfield leather sofas, a long white tall table with white bar stools, a grey banquette along the window wall with small tables |
| From a student's description | no doors: in by the entrance stairs, out by the exit stairs (the kitchen door behind the food counters is outside this room); you arrive at the top of the entrance stairs facing the food counters, with three tray stacks beside the landing; croissants & coffee right under the entrance stairs; lifts on the top wall above the entrance stairs; a tray cart at the start of each cashier lane on its upper side; the long tray & dish return line with Restmüll right before the exit stairs, the queue standing in the gap between them; 6 food counters on the east wall: Menu 1 at two counters, Menu 2 at two counters, Special and Pasta at the two middle counters, which stand further out; 3 cashier lanes with their tray carts between the two staircases (lanes 1–2 with a salad / pasta / fruit stop); yoghurt, cake, crème and water refill before the bottom lane; two cutlery & napkin spots after the cashiers in the middle of the hall; a tall white table for ~20 people in the centre; two card top-up machines (notes only) after the cashiers, one above and one below the cutlery spots with room for three people in between; the tray return queue is one straight line; furniture mix (6-seat squares, round, two-seat, sofas, normal chairs) | – |
| **Estimated** | Which plan staircase is entrance and which exit, the number of lifts (3), the exact position of the two card top-up machines (after the cashiers, above and below the cutlery spots), exact counter / lane / station positions, furniture positions and counts, service times | Scale (~30 px/m from the structural grid), the hall's east end (cut off on the plan), which counter serves what, number of cashiers (6), stations, service times |

Both layouts are ordinary layout files: correct anything you know better in the editor and save.

---

## 10. Assumptions & limitations

- Each group occupies one furniture item. Without a menu it queues as one unit (service time = sum over members); with a menu it splits into one party per counter and regroups at the table (section 3b). Groups don't join adjacent tables.
- Dish popularity, taste weights, diet mixes and budgets are estimates, not sales data. The halal / kosher diet is modelled as "vegan, vegetarian or fish" because the menus have no halal or kosher label. No dish sells out.
- Walking time between service points isn't part of the engine's timing, and queues don't physically block aisles in the engine: overflow is reported as a count. In the live view people walk A* paths around furniture between their minute positions, and both traffic heatmaps use routed paths over the same walkable floor.
- Sound sources sit at item centres. The barrier test uses 2D footprints only, with no diffraction over the top and no reflections beyond what γ absorbs.
- The Lombard effect uses the previous minute's level, which avoids an implicit fixed-point solve.
- Egress is a raster approximation (0.1 m cells): an aisle of exactly 1.2 m may register as 1.1–1.2 m.
- The seed personas and emission levels are plausible estimates, not calibrated. Replace them through the Personas tab once survey or count data exists.
- Daylight, weather and lighting are not modelled.
- Stations, food lines and cashiers serve whole groups; walking between them takes no time.

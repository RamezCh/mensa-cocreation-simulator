# Technical documentation

How the Mensa Co-Creation Simulator is built, how every mechanic works, what is random and what is fixed, and how far the results can be trusted. For a plain-language guide see [USER_GUIDE.md](USER_GUIDE.md); for installation see [INSTALL.md](INSTALL.md).

---

## Contents

**Part I – Overview**
1. [Summary for reviewers](#1-summary-for-reviewers)
2. [System architecture](#2-system-architecture)
3. [How a run works, end to end](#3-how-a-run-works-end-to-end)

**Part II – The world model**

4. [Space: coordinates, room, furniture, features](#4-space-coordinates-room-furniture-features)
5. [What is table, what is floor, what is walkable](#5-what-is-table-what-is-floor-what-is-walkable)
6. [Time: the one-minute tick](#6-time-the-one-minute-tick)

**Part III – The simulation**

7. [Visitors: personas, groups and their plans](#7-visitors-personas-groups-and-their-plans)
8. [The visitor journey and the state machine](#8-the-visitor-journey-and-the-state-machine)
9. [Service points and queues](#9-service-points-and-queues)
10. [Payment: card balance and top-up machines](#10-payment-card-balance-and-top-up-machines)
11. [Food: real menus, dish choice, groups that split up](#11-food-real-menus-dish-choice-groups-that-split-up)
12. [Seats: choosing a table, chairs, borrowing chairs, pushing tables together](#12-seats-choosing-a-table-chairs-borrowing-chairs-pushing-tables-together)
13. [Acoustics: how loud it is and who leaves because of it](#13-acoustics-how-loud-it-is-and-who-leaves-because-of-it)
14. [Movement, positions and the live view](#14-movement-positions-and-the-live-view)

**Part IV – Randomness, results and trust**

15. [What is random and what is not](#15-what-is-random-and-what-is-not)
16. [Outputs: KPIs, statistics, heatmaps, telemetry](#16-outputs-kpis-statistics-heatmaps-telemetry)
17. [Verification, validation and calibration status](#17-verification-validation-and-calibration-status)
18. [Performance and scaling](#18-performance-and-scaling)

**Part V – Reference**

19. [Technology choices](#19-technology-choices)
20. [Data, persistence and API](#20-data-persistence-and-api)
21. [Sample layouts, sources and reference results](#21-sample-layouts-sources-and-reference-results)
22. [Assumptions and limitations](#22-assumptions-and-limitations)
23. [Questions a reviewer would ask](#23-questions-a-reviewer-would-ask)

---

# Part I – Overview

## 1. Summary for reviewers

| | |
|---|---|
| **Problem** | Before rearranging a university Mensa into a place for eating *and* studying / co-creation, planners want to know: will people find seats, how long will they queue, how loud does it get, and who leaves because of it? |
| **What the tool does** | A floor-plan editor plus a stochastic simulation of one opening day (08:00–14:30, optionally to 18:00), repeated many times. It replays one simulated day as an animation and reports KPIs with confidence intervals. |
| **Model type** | Discrete-time (1 minute), agent-based Monte Carlo. Agents are visitor groups; service points are FIFO queues; sound is a physical propagation model recomputed every minute. |
| **Inputs** | A layout (room polygon, furniture, counters, cashiers, stations, stairs), personas (who comes when, in what group size, doing what, with which tolerances, diet and budget), cashier speed profiles, optionally a real menu of the day. |
| **Outputs** | Waiting times, balking, seat use, noise levels, early exits due to noise, sales per dish and counter, outcomes per persona and diet, traffic and noise heatmaps, a minute-by-minute replay. |
| **Built with** | Python (FastAPI, NumPy, SciPy, Pydantic) and TypeScript (React, Vite, SVG). No database, no external services needed at run time. |
| **Speed** | ~0.25–0.6 s per simulated day for a 1,100-visitor Mensa; 20 replications in 6–14 s on a laptop. |
| **Trust level** | Verified (34 automated tests: geometry, conservation of people, determinism, flow order, menu logic …). **Not yet calibrated** against counts from the real Mensas: persona numbers, service times and emission levels are informed estimates. Use the tool for **comparing layouts under the same assumptions**, not for predicting absolute numbers, until survey and count data are in (see §17). |

## 2. System architecture

```mermaid
flowchart LR
  subgraph Browser["Browser (React + SVG)"]
    E[Layout editor] --> API
    M[Menu tab] --> API
    P[Personas tab] --> API
    API[[api.ts]]
    L[Live view<br/>A* movement] 
    R[Results / Compare]
  end
  subgraph Server["FastAPI server (Python)"]
    V[validation.py<br/>collisions, power]
    RU[runner.py<br/>n seeds, KPIs, CI]
    EN[engine/<br/>one simulated day]
    AC[acoustics.py<br/>sound propagation]
    MN[menu.py<br/>menu import + counter placement]
    ST[(storage/ JSON files)]
  end
  API -- validate --> V
  API -- simulate --> RU --> EN
  EN --> AC
  RU -- uses --> MN
  RU -- result + playback --> API
  API --> L
  API --> R
  RU --> ST
  MN -. fetch .-> STW[(studierendenWERK<br/>Mensa web pages)]
```

| Module | Lines | Responsibility |
|---|---|---|
| `backend/app/schemas.py` | ~260 | Pydantic models for layouts, personas, staff, menus, requests. Single source of truth for the data format. |
| `backend/app/geometry.py` | ~220 | Rotated rectangles, separating-axis overlap, point-in-polygon, segment tests. |
| `backend/app/validation.py` | ~240 | Collisions (furniture, columns, counters, walls), power reach, step-free access. |
| `backend/app/acoustics.py` | ~150 | Emission levels, propagation, barrier and wall losses, precomputed coefficient matrices. |
| `backend/app/menu.py` | ~310 | Menu parser for the studierendenWERK pages, diet / pork / fish / tag detection, counter placement. |
| `backend/app/engine/` | ~2,400 | One replication, split by subsystem (below). |
| `engine/constants.py`, `furniture.py`, `navigation.py`, `layout_prep.py`, `agents.py`, `menu_ctx.py` | | Set-up, once per layout: tuning constants; seating styles and chair positions; walkable grid and router; `prepare()` → `PreparedLayout`; people (`Group`) and counters (`Server`); the menu for a day. |
| `engine/day.py` | | `DaySimulation`: builds a day for one seed and steps through the minutes (`minute()` → arrivals, service, seat search, regrouping, noise, seated people, counting). `run_seed()` is a thin wrapper. |
| `engine/queues.py`, `payment.py`, `seating.py`, `movement.py`, `recording.py` | | The subsystems, mixed into `DaySimulation`: queues and stations; dish choice, card balance and paying; seats, chairs and joined tables; traffic and stairs; telemetry and playback. |
| `backend/app/runner.py` | ~390 | Runs n replications, aggregates KPIs (mean, sd, 95 % CI), heatmaps, food results, telemetry. |
| `backend/app/main.py` | ~400 | REST API, file storage, serves the built frontend. |
| `frontend/src/movement.ts` | ~290 | Walkable grid in the browser, A* path finding, smoothing, separation. |
| `frontend/src/components/Dialog.tsx` | ~120 | In-app confirm and text-input dialogs (no browser pop-ups). |
| `frontend/src/App.tsx`, `components/*` | ~3,400 | Editor, live view, results, menu editor, persona and staff editors. |

```
backend/
  app/            the modules above
  app/data/       seed personas, staff, furniture presets, room templates, 4 sample layouts, 2 menu weeks
  scripts/        build_samples.py regenerates presets, templates and sample layouts;
                  check_ts_parity.py compares the frontend's seating and routing with the backend's
  storage/        created at run time: saved layouts, personas, menus, runs (not in git)
  tests/          test_core.py (47 tests)
frontend/
  src/            App.tsx, api.ts, types.ts, util.ts, movement.ts, components/
start.ps1 / start.sh   one-command setup, rebuild on change, run
```

## 3. How a run works, end to end

```mermaid
sequenceDiagram
  participant UI as Browser
  participant API as FastAPI
  participant RUN as runner
  participant ENG as engine
  UI->>API: POST /api/simulate {layout, params, menu}
  API->>RUN: validated models (+ stored personas, staff)
  RUN->>ENG: prepare(layout) once
  Note over ENG: seats, service points, acoustic matrices,<br/>walkable grid + router, seat-preference scores
  RUN->>RUN: place today's dishes on the counters
  loop k = 0 … n_seeds−1
    RUN->>ENG: run_seed(seed = base_seed + k)
    ENG-->>RUN: per-day arrays (KPIs, queues, noise, traffic, sales …)
  end
  RUN->>RUN: mean / sd / min / max / 95 % CI, heatmaps, food tables
  RUN-->>API: result (+ playback of seed 0)
  API->>API: save run to storage/runs/<id>/
  API-->>UI: result → scorecard, charts, live replay
```

1. **Request.** The browser sends the layout, the parameters (number of replications, base seed, closing time, demand factor, absorption, ceiling panels, menu day) and the selected menu. Personas and cashier profiles come from the server's store unless the request carries its own.
2. **Preparation (once per layout).** Everything that depends only on geometry is computed once and shared by all replications: seat capacities per minute, service-point geometry, acoustic coefficient matrices, the walkable grid and its router, seat-preference scores. This is deterministic.
3. **Replications.** `run_seed` simulates one day with its own random numbers (§15). The first replication also records the playback for the live view.
4. **Aggregation.** Each KPI is computed per day, then summarised across days. Time series are averaged minute by minute; heatmaps are averaged cell by cell.
5. **Storage and display.** The result, snapshots of the inputs (layout, personas, staff, menu) and the playback are written to `backend/storage/runs/<run_id>/`, so every run can be reopened and reproduced.

---

# Part II – The world model

## 4. Space: coordinates, room, furniture, features

- **Coordinates:** continuous 2D, in metres, origin top-left, *x* to the right, *y* downwards (the same as SVG, so the editor needs no conversion). The editor snaps to 0.5 m. Rotations are in degrees, clockwise.
- **Room:** any simple polygon (`room.vertices_m`), so L-shapes and irregular halls work. Walls are the polygon's edges.
- **Items** (`layout.items`) are **furniture people use**: tables, sofas, armchairs, benches, phone pods, dividers, whiteboards. Each has a footprint (rectangle or circle with width, depth, rotation), a height, properties (`has_power`, `has_writable_surface`, `is_call_pod`, `acoustic_loss_db`, `is_moveable`, `circular_repo_item` …), a seating style and **modes**: time windows with a seat capacity and the activities allowed (for example a flip-top table that is a study desk until 11:00 and a dining table afterwards).
- **Features** (`room.features`) are **the fixed parts of the building and the service**: entry doors, stairs (entrance / exit) with their landing point, lifts, columns, power outlets, windows, food lines, cashier lanes, tray carts, self-service stations (bakery, coffee, cutlery, top-up machines, water, salad …), the dish return, and decorative floor zones.

**Items and features are different things on purpose.** Items carry seats and modes and can be moved and borrowed from; features are service points or building elements with service times and queues. The app knows what something *is* from its type, never from its colour or drawing.

## 5. What is table, what is floor, what is walkable

The app keeps **four separate grids**, each built for one purpose, all derived from the same layout:

| Grid | Cell | Built in | Used for | What blocks a cell |
|---|---|---|---|---|
| **Walkable grid** (`nav`) | 0.2 m | `engine.nav_grid` | Routing people (engine heatmap + live view) | See below: walls absolutely; furniture, counters and lifts as hard; chairs and benches as soft |
| **Acoustic grid** | 1.0 m | `acoustics.py` | Noise heatmap | Nothing (it samples the sound field everywhere inside the room) |
| **Traffic grid** | 0.5 m | `engine.traffic_grid_spec` | "Where do people walk?" heatmap | Nothing (it counts footfall; routes already avoid obstacles) |

### 5.1 Is it a table or a seat? The seating style

Every seating item has a **seating style** that decides where its guests sit. The same function exists in Python (`engine.seating_style`) and TypeScript (`util.seatingStyle`), so the simulation and the drawing agree:

1. If the item's `seating` field is set (editor: **Seating** select in the right panel), that wins.
2. Call pods and anything 1.4 m or taller → `none` (people are inside it / it is a wall element).
3. A name *without* "table", "desk" or "tisch" that contains sofa, armchair, couch, banquette, pod or divider → `none`.
4. No seats in any mode → `none`.
5. A name with "bench" / "bank" → `benches` if it is a table, otherwise `none` (the bench itself is the seat).
6. Height ≥ 1.0 m → `stools` (a high table).
7. Everything else → `chairs`.

| Style | Where people sit | How it is drawn |
|---|---|---|
| `chairs` / `stools` | On chairs placed around the table: long sides first (one per 0.55 m), then the two ends; round tables evenly around the rim, 0.3 m outside the edge | One chair or stool per seat |
| `benches` | On bench strips along the two long sides | Two bench strips |
| `none` | On the item itself, along its long axis | Backrest on the side facing the nearest wall (not for benches), armrests, one cushion per seat |

### 5.2 What is walkable

The walkable grid has 0.2 m cells. Every cell gets one of four codes (sent to the browser as one digit per cell):

| Code | Meaning | Cost to step into it |
|---|---|---|
| `0` | outside the room, or an interior wall | never: no route ever enters it |
| `1` | free floor | 0, or +0.6 next to an obstacle so routes keep to the middle of aisles |
| `2` | soft: a chair, a stool, a bench strip, or within 0.12 m of a wall | +2.5 (people squeeze past chairs, but prefer aisles) |
| `3` | hard: inside a table, sofa, pod, divider, column, counter, station, tray cart, straight stair or lift (grown by the 0.12 m clearance) | +40 (only used to get up from or sit down at a table) |

Spiral stairs (`capacity_ppm` set) don't block: their opening lies outside the room outline, and the landing is where people step on and off. **Cashier lanes** where people queue *inside* (a booth design) stay free; a lane with the queue beside it (BHT, TU) is hard. Decorative floor zones, power outlets and windows don't block anything.

A test (`test_no_furniture_is_walkable_floor`) samples 15 × 15 points inside every item of the BHT and TU layouts: none falls on a free cell.

### 5.3 How routes are found

Two implementations share the same rules (one for the engine's heatmap, one for the animation):

- **Graph:** every cell inside the room, 8 neighbours. A diagonal step is only allowed if both cells beside it are walkable (free or soft), so no route cuts the corner of a wall or a piece of furniture. A step costs 1 (straight) or √2 (diagonal), times 1 + the mean cost of the two cells (table above). The cost is the same both ways.
- **Interior walls** (`type: "wall"`, a line of points with a thickness `width_m`) block like the outer wall (code `0`) and take `acoustic_loss_db` (default 10 dB) off sound crossing them; gaps between walls are doorways, so a route into the store room goes through one of its doors. Doors with `role: "internal"` are only drawn (with their swing); nobody arrives or leaves there.
- **Curtains** (`type: "curtain"`, an open or closed line of points) are soft cells: people can push through them but the router prefers to go around. In the acoustics model a source–listener line that crosses a curtain loses `acoustic_loss_db` (default 10 dB, an acoustic curtain; the editor offers light 5, acoustic 10 and heavy 20 dB). Sound only travels the straight line in this model, so a curtain removes its full value; real curtains with gaps above or beside them do less.
- **Spiral stairs** standing on the floor (TU, outside the south-west door) are hard cells inside their radius; people step on and off at the landing.
- **Groups on loose chairs:** single chairs (one seat, at most 0.6 m) within 1.3 m of each other count as neighbours, so a party sits on neighbouring chairs the same way it pushes touching tables together.
- **Walls are absolute:** cells outside the room are not in the graph at all, so a route can never cross a wall. Older versions snapped a start or end point to the *nearest* free cell in a straight line, which could be on the other side of a wall (for example from the outside landing into the dining room); that is gone. A point outside the outline (a door on the wall line) is moved to the nearest cell *inside*, and a point inside furniture simply walks out of it the cheapest way.
- **No disconnected pockets:** because hard cells are expensive but not forbidden, every place inside the outline and its door gaps can be reached; if a layout really leaves no aisle, people squeeze past chairs or, as a last resort, around a table, but never through a wall. (In the Live Music plan the audience chairs by the west end of the counter narrow the way to the stairs door, so routes squeeze past them there.)
- **Smoothing (both implementations):** a route is a straight line when both ends are walkable and the line only crosses *clear* cells (free floor with free floor all round). Otherwise the grid path is string-pulled over its turning points: from each point the route goes to the farthest later turning point it can see over clear cells, or else follows the grid path to the next one. The ends are then joined straight to the route where that is clear.
- **Not everyone walks the shortest line** (`NavRouter.vary`, `route_variant`; mirrored by `varyPath`, `routeVariant` in `movement.ts`): each group gets one of 6 ways of walking from its id, so the heat map and the live view agree. 2 of 6 take the shortest route, 2 keep a lane 0.3 m to its left or right (the first and last metre keep the original line), 2 make a small detour to one side halfway (12 % of the length, at most 1 m). Only walks longer than 2.5 m vary. Each new turning point moves sideways as far as it can (all, half or none of the offset) while it stands on clear floor and the leg to it stays walkable, so a route squeezed between tables keeps its line there; if nothing fits, the shortest route is kept. In the shipped TU layouts about a third to two thirds of the lane walks and nearly all detour walks change, and they are 1–4 % longer on average. The heat map covers 7–14 % more floor and its busiest 5 % of cells carry slightly less of the traffic; key results move by about as much as between seeds. Python and TypeScript give identical routes (checked on 1,242 routes in three layouts).
- **Engine** (`NavRouter` in `engine/navigation.py`): shortest paths with SciPy's Dijkstra (`csgraph.dijkstra`), one tree per destination cell, up to 1,500 trees cached across replications, and smoothed paths cached per pair of cells.
- **Browser** (`PathFinder` in `movement.ts`): A* with a binary heap over the same codes and costs, the same smoothing, paths cached per pair of cells. Positions for people standing still (queues, waiting) use a breadth-first search *through the room*, so they also never jump across a wall.
- **Keeping them in step:** `python scripts/check_ts_parity.py` (needs Node and the frontend's `node_modules`) runs both on the shipped layouts. Seating styles and chair positions must match exactly (they do, for all 279 items). Routes agree on length to within a few per cent; they are not always identical because Dijkstra and A* can pick different paths among equally short ones.
- Tests: `test_walking_routes_stay_inside_the_walls` routes from every door and stair landing to every piece of furniture in the TU layouts and checks each segment stays inside the outline; `test_routes_do_not_cut_through_walls_or_furniture` checks random routes never cross a wall and only rarely (≤ 2 %) a piece of furniture; `test_stairs_main_door_and_every_seat_are_connected` checks every seat, the stair landing and the main door are in one connected area of free or soft floor.

### 5.4 What is checked before a run (guardrails)

Shown live in the editor and returned by `POST /api/validate`:

- **Collisions:** separating-axis test for rotated rectangles, circle tests for round tables and columns; items must lie fully inside the room polygon (works for concave rooms).
- **No escape-route check:** there is no fire-escape data for the rooms, so the layout check does not judge escape routes.
- **Power:** an item with `has_power` must be within 3 m of an outlet, or be marked `daisy_chain` and within 3 m of a powered item (chains propagate).
- **Step-free access:** a floor reachable only by stairs (no lift, no level door) raises `NO_STEP_FREE_ACCESS`.

## 6. Time: the one-minute tick

Minute 0 is 08:00; a day has 390 minutes (to 14:30) or 600 (to 18:00). Inside each minute the engine runs these steps **in this order**:

| # | Step | What happens |
|---|---|---|
| 1 | Arrivals | New groups enter. Each decides what to buy now (or brings its own lunch) and joins the first queue, or goes straight to a seat. |
| 2 | Service | Every open service point works off one minute of service time from the front of its queue; people who are done move on to their next stop (§9). |
| 3 | Seat search | Groups looking for a seat score all free tables and take the best (§12), or keep looking, or give up. |
| 4 | Regrouping | Friends who bought at other counters join their group at its table (§11.6). |
| 5 | Sound | Every source's emission is summed into the sound level at every table and grid cell (§13). |
| 6 | Activities | Seated groups advance their activity, accumulate noise stress, switch to the next activity, fetch food, or leave. |
| 7 | Bookkeeping | Counts per state and persona, positions of everyone, traffic footfall, playback frame. |

A finer time step would change little: service times are drawn in seconds and accumulated as fractional minutes, so short services still take their real share of a minute. What a minute tick can't show is sub-minute ordering, for example two people reaching a counter in the same minute.

---

# Part III – The simulation

## 7. Visitors: personas, groups and their plans

A **persona** is a type of visitor with numbers attached (`backend/app/data/personas.json`, editable in the app). The 10 seed personas cover Bachelor students (lunch, breakfast, team work), Master students (lunch, morning study), PhDs, staff, professors, external guests and coffee-break visitors.

Per replication and persona the engine generates visitor **groups**:

| Attribute | How it is drawn |
|---|---|
| Number of groups that day | Poisson(`daily_group_count_mean` × layout `demand_scale` × `persona_demand`) |
| Arrival minute | One of the persona's arrival windows (weighted), then uniform inside it, e.g. the lecture breaks at 11:30 / 12:15 / 13:15 |
| Group size | From `group_size_probs`, e.g. 1: 30 %, 2: 35 %, 3: 20 % … |
| Activity plan | One of the `activity_variants` (weighted); optional steps kept with their `probability` |
| Duration of each activity | Normal(`dwell_mean_min`, `dwell_std_min`), at least 5 minutes |
| Entrance and exit | Uniformly among the layout's entrances / exits |
| Seat preference for this visit | From the persona's `seat_preferences` weights (near exit, quiet back, by the wall, lounge …) |

An **activity plan** is a sequence of steps such as *eat 25 min → (40 %) chat 15 min*, each with a task (`eat`, `solo_study`, `co_create`, `call`, `socialize`) and optionally what to buy before it (`meal`, `snack`, `none`). Other persona fields set behaviour: noise limit and stress patience, needs power / a writable surface, queue patience, seat-search patience, plate size and counter speed, walking speed, card balance and cash habits, diet mix, budget, taste and price sensitivity.

The seed values are **plausible estimates, not measured data**. The tables in §21 list them.

**Survey-based persona sets.** A layout can bring its own visitors (`persona_set`); personas sent with the request still win. Two built-in sets are made from the student surveys in `data/`:

| Set | Used by | Built by | From |
|---|---|---|---|
| `tu_hub` | all TU Co-Creation Hub layouts | `scripts/build_samples.py` | `data/hackathon_survey.csv` (20 answers): 5 types (solo studier, project team, break between classes, lounge time, evening meetup) |
| `bht_mensa` | BHT Mensa layout | `scripts/build_bht_personas.py` | `data/bht_mensa_survey.csv` (22 answers): 4 types (students who stay to study or work in a group, Bachelor lunch, Master lunch, staff) |

For `bht_mensa`, each answer goes to one type (anyone who studies or does group work there → the first type, the rest by role). The split between types follows the number of answers per type; inside a type, answers are weighted by visit frequency (days per week / 5). From the answers: arrival windows (10:00–11:00 … after 13:30), group sizes, minutes per activity and how many do each, diet mix, what they buy (soup, salad, hot drink, yoghurt, cake, own food), the most they would pay, what they do when nothing suits them, card top-up habits and cash, queue and seat-search patience, seat preferences. **Assumptions:** the total number of visitors (kept equal to the old seed personas so results stay comparable), card balance, and the noise limit: the survey asks for noise sensitivity on a 1–5 scale, mapped to 79 … 71 dB (`NOISE_DB_BASE` in the script). Without a measurement, the survey's visitor mix (longer stays, more group work than the old seed personas) makes the hall louder at lunch and about half the visitors leave because of noise, far more than the 6 of 22 who name noise as a reason.

**Noise calibration from a real measurement.** `scripts/calibrate_bht_noise.py` reads `data/bht_noise_measurements.csv` (2-minute dB(A) averages at several times and spots, and one reading in the empty hall; how to measure: [NOISE_MEASUREMENT.md](NOISE_MEASUREMENT.md)). It sets the room's background level from the empty-hall reading, tunes `absorption_gamma` until the simulated hall level at the measured times matches the readings on average, then shifts all noise limits until 27 % of visitors leave because of noise (the survey share), and repeats the last two steps once because they affect each other. The values go to `app/data/calibration_bht_mensa.json`, which `build_samples.py` (room) and `build_bht_personas.py` (limits) read; the file also holds measured vs simulated level per time. Until there is a measurement, the defaults above apply.

## 8. The visitor journey and the state machine

```mermaid
stateDiagram-v2
  direction LR
  [*] --> AT_STATION: top-up / tray
  [*] --> SEARCHING: nothing to buy
  AT_STATION --> QUEUE_FOOD
  QUEUE_FOOD --> AT_STATION: extras (salad, dessert …)
  QUEUE_FOOD --> QUEUE_CASHIER
  AT_STATION --> QUEUE_CASHIER
  QUEUE_CASHIER --> AT_STATION: cutlery, water / sent to top up
  AT_STATION --> SEARCHING
  QUEUE_CASHIER --> SEARCHING
  SEARCHING --> Activity: found a seat
  state Activity {
    EATING --> SOCIALIZING
    WORKING --> EATING
    CO_CREATING
    CALL
  }
  Activity --> RETURNING_DISHES: had a tray
  Activity --> COMPLETED: nothing to return
  RETURNING_DISHES --> COMPLETED
  SEARCHING --> BALKED: no seat in time
  AT_STATION --> BALKED: queue too long / no cash / nothing to eat
  Activity --> LEFT_EARLY_NOISE: too loud for too long
  COMPLETED --> [*]
  BALKED --> [*]
  LEFT_EARLY_NOISE --> [*]
```

**The journey of a group buying lunch:**

1. **Card top-up** if someone's balance is too low (§10).
2. **Tray** at the cart with the shortest queue, weighted towards the food counter they're heading for.
3. **Food counter**: with a menu each person chooses their own dish and the group may split up (§11); without a menu the group picks a counter type (main, veg, special, pasta) by the persona's weights.
4. **Extras** (optional): self-service stations rolled from the persona's `station_probs`, soup at its counter.
5. **Cashier**: the shortest open lane.
6. **Cutlery & napkins**, then **water** if wanted.
7. **Find a seat**, then the activities.
8. **Return the tray** (and throw away rubbish) on the way out, then the exit.

**Before 11:00** the hot-food counters are closed; a lunch purchase becomes a **breakfast** at the croissant & pastry counter (with coffee more likely). **Snacks** (before a chat or coffee step) skip the tray. **Not everyone buys or returns something:** people who only study or read never bought anything, some bring their own lunch (`own_food_prob`), half of snack buyers have only a paper cup or bag. A group that is already seated (a studier going to lunch) keeps its table while fetching food.

## 9. Service points and queues

**Shared stairs (TU cafeteria).** A `stairs` feature with `capacity_ppm` is a two-way bottleneck shared by people arriving from the street and people leaving to it (`engine.stair_minute`, `stair_exits`). Each minute it lets through `capacity_ppm` people (18 for the narrow spiral stairs); while people wait in both directions the capacity drops to 45 % and climbing takes 1.7 × longer (0.11 min per metre of rise, 3 m here), because people have to squeeze past each other. Capacity is shared between directions in proportion to the people waiting, first come first served within a direction; a party that does not fit carries a debt into the next minute. Arrivals that use the stairs enter the room only when they are let through; leavers wait at the top of the stairs (state `ON_STAIRS`, drawn there in the replay). Doors with an explicit `role` are used together with stairs, so at TU half of the parties come up the stairs and half through the east vestibule (chosen at random per party). KPIs: `stairs_peak_waiting`, `stairs_mean_delay_min` (waiting plus climbing), `stairs_people_per_h`.

**Loud and calm areas.** A `zone` feature with `zone_kind` changes the furniture whose centre lies inside it (`engine.item_zones`): in a calm area calls, socialising and group work are not allowed, solo study is allowed wherever eating is, and seated speech is 4 dB quieter; seat choice adds +1.2 utility for solo study in calm areas, +0.8 for group work, talking and calls in loud areas and −1.0 for solo study in loud areas. Layouts without zones get exactly the same random stream as before.

Every tray cart, food counter, station, top-up machine, cashier lane and the dish return is a **server**: a FIFO queue that works off **one minute of service time per tick**. The service time of a party is drawn when it joins:

`service = Σ over people of max(5 % · μ, Normal(μ, 0.25 · μ))`

| Service point | μ per person (default) | Scaled by |
|---|---|---|
| Food counter (self-service) | 21–24 s | plate size ÷ counter speed (persona), portion of the dish (half portions 0.5) |
| Cashier | 20 s | cashier's `time_factor` (fast 0.75, average 1.0, slow 1.3, trainee 1.6) |
| Tray cart | 4 s | ÷ counter speed |
| Cutlery & napkins | 5 s | ÷ counter speed |
| Top-up machine | 30 s | ÷ counter speed |
| Other stations | 10–12 s | plate size ÷ speed for self-scooped ones |
| Dish return | 3–4 s | – |

All values are editable per feature in the editor. **Cashier staff:** each replication draws one cashier profile per lane by weight from a separate random stream (or uses the one pinned to the lane).

- **Choosing a server:** the shortest open queue among the suitable ones (ties broken randomly).
- **Queue patience:** on arrival a group estimates its wait (food counter + shortest cashier queue). If that exceeds `queue_patience_min`, it leaves (*queue balking*). With a menu, dishes behind too long a queue are simply not considered.
- **Overflow:** a queue longer than the feature's `queue_capacity` counts as people standing in walkways (KPI *peak queue overflow*). Queues don't physically block aisles in the engine.
- **Opening hours:** food counters 11:00–14:30, bakery 08:00–11:00, coffee / water / cake / cutlery / top-up all day, per-feature overrides possible.
- **Queue geometry** (for positions and the animation): people stand in **one straight line**, 0.6 m apart, from the counter front along the queue direction (`queue_dir_deg`, or automatic: away from the wall / out of the lane). `queue_side_deg` puts the line *along* one side of a long counter (the dish return); after `queue_row_people` the line turns once (towards `queue_turn_deg`) but never doubles back. The editor draws the same spots as a dotted line.

## 10. Payment: card balance and top-up machines

If the layout has top-up machines, every person in a buying group gets a card balance ~ Exponential(`balance_mean_eur`). If it is lower than the price of what they're buying, they need to top up:

- The machines take **banknotes only**: each such person has notes with probability `has_cash_prob`. Alone without notes → leaves (`turned_away_no_cash`). In a group → a friend pays.
- With probability `forget_topup_prob` the group only notices at the cashier, goes to the shortest top-up queue and then queues at a cashier again (`sent_back_to_top_up`).
- Otherwise they top up first, before taking a tray (`card_topups`).

Prices: with a menu, each person's own dish (+ soup) at their price group's price (students / staff / guests, from the menu). Without a menu: meal 2.50 / 4.60 / 5.30 €, breakfast 1.60 / 2.00 / 2.30 €, snack 1.30 / 1.60 / 1.80 €.

## 11. Food: real menus, dish choice, groups that split up

### 11.1 Where the menus come from

The studierendenWERK BERLIN Mensa pages embed the next two weeks as schema.org JSON-LD (`Menu → hasMenuSection → hasMenuItem → offers, suitableForDiet`). `menu.parse_stw_html` reads that block; no browser, PDF parsing or HTML scraping library is needed. `POST /api/menus/import {"mensa": "bht" | "tu"}` fetches the page from the machine running the backend. Two weeks (BHT and TU Hardenbergstraße, 07.–11.12.2026) ship with the app, so it works offline. The TU cafeteria is not on the website: its menu (`tu_cafeteria_board`) was typed in from the chalkboards in the photos, with every dish pinned to its counter (`counters`). A layout can name its menu in `default_menu`; the app opens that one first. If the website changes its format, the import fails with a clear message and the built-in weeks keep working.

### 11.2 What is derived per dish

| Field | Rule |
|---|---|
| `category` | *Essen* → `main`, *Aktionen* → `special`, *Suppen* → `soup`; items under 1 € in those sections (grated cheese) → `extra`, ignored. Salads, sides and desserts stay at the self-service stations. |
| `diet` | `vegan` / `vegetarian` from the website's labels; otherwise `fish` if the name contains a fish word (Seelachs, Fischstäbchen …), else `meat` |
| `pork` | a meat dish whose name contains Schwein, Speck, Currywurst, Schinken … |
| `tags` | keyword lists: `junk` (pizza, burger, pommes, schnitzel …), `pasta`, `asian`, `hearty`, `healthy`, `sweet` |
| `half_of`, `portion` | "1/2 …", "Halbe Portion …" → linked to the full dish, portion 0.5, same diet and tags |
| `popularity` | 1.0, +0.6 junk, +0.3 pasta, −0.35 sweet, +0.2 vegan/vegetarian; soup 0.15; half portions × 0.35; cheap specials under 2 € (plain fries) × 0.35 |
| `prices` | the website's three prices: students, staff, guests |

Everything is editable in the **Menu** tab. Keyword detection can be wrong; that is why diet and pork can be corrected per dish.

### 11.3 Which counter serves which dish

Each food line has a `counter_slot`; lines with the same slot serve the same dishes. At BHT the six counters form four slots: **A** (top pair), **B** (bottom pair), **C** and **D** (middle). Dishes not fixed by the user are placed by `assign_counters`, deterministically:

1. Expected demand per dish = popularity × e^(−0.35 · student price) × share of a default diet mix that may eat it.
2. Slot names are hints: "Pasta" gets a pasta dish, "Aktion" a special, "Wok" an asian dish, "Pizza" a junk-food dish.
3. Remaining dishes in order of demand: one per empty slot (pairs first, they have two lines), then each extra dish to the slot with the lowest demand per line; leftover slots repeat the top dishes.
4. Soup goes to the slot with the lowest demand; half portions go with their full dish.

### 11.4 How each person picks a dish

For every person in a group that starts a lunch purchase while food is served:

1. **Diet** drawn from the persona's `diet_mix`: anything, no pork, halal / kosher (vegan, vegetarian or fish, because the menus have no halal or kosher label), vegetarian, vegan.
2. **Budget** = `max_spend_eur` × e^(N(0, 0.25)): individual limits spread about ±25 %.
3. **Allowed dishes:** fit the diet, cost (at their price group) no more than the budget, counter open, expected wait within `queue_patience_min`.
4. **Utility** of each allowed dish:
   `U = ln(popularity) + Σ taste[tag] + taste[meat]·(meat or fish, only for meat eaters) − price_sensitivity · price − 0.12 · wait_minutes + ε`,
   and of taking nothing: `U₀ = −1.5 + pickiness + ε₀`, with ε, ε₀ ~ Gumbel(0, 1).
5. The person takes the option with the highest utility: a **multinomial logit choice**, the standard discrete-choice model. Its probabilities are softmax(U) over the options.
6. If they take nothing, the reason is recorded: **diet** (nothing allowed at all), **budget** (allowed dishes too expensive), **queue** (affordable ones behind too long a queue) or **taste** (nothing beat taking nothing).

With probability `soup_prob` a buyer adds the soup if the budget allows; if soup is served at another counter, their party queues there too.

### 11.5 What happens when nothing fits

- **Nobody in the group found a dish:** mostly because of queues → queue balking; otherwise the group leaves the Mensa with probability `no_match_leave_prob` (`left_nothing_suitable`) or buys a snack instead (`snack_instead_of_meal`).
- **Some members found nothing:** they come along without food (`came_along_without_food`).

### 11.6 Groups that split up and meet again

```mermaid
flowchart LR
  G[Group of 4 arrives] --> C{dishes from<br/>how many counters?}
  C -- one --> T[queue together]
  C -- several --> S[split into one party<br/>per counter]
  S --> P1[party 1: tray → counter A → cashier → cutlery]
  S --> P2[party 2: tray → counter C → cashier → cutlery]
  P1 --> F[first party done:<br/>finds a table for all 4]
  P2 --> W[walks over, sometimes<br/>looks around first]
  F --> M[group together at the table]
  W --> M
```

- Each party is its own agent with its own tray, queue, soup stop, cashier (balance per person, a friend covers missing banknotes) and cutlery.
- The **first party to finish** searches a table **big enough for the whole group** (or returns to the table the group already holds) and sits down; the group counts as present with that party's size.
- **Later parties** walk to the table and join one minute later; with probability 0.35 a party first wanders past another table for 1–2 extra minutes, looking for its friends.
- When a party joins, the group's remaining eating time is extended to at least 80 % of a full meal.
- If the group has given up or left, remaining parties leave on their own after buying.
- Only the people actually present count for noise, state counts and the drawing; seats are reserved for everyone from the start.

KPIs: `groups_split_up`, `regroup_delay_min`.

## 12. Seats: choosing a table, chairs, borrowing chairs, pushing tables together

**Candidates** for a group are tables whose current mode allows the group's task and has enough free seats for all members (strangers may share a table). Tables louder than the persona's noise limit + 8 dB are not considered.

**Utility** of a candidate table (weights in `engine.UTILITY_WEIGHTS`):

`U = 1.0·fit ± 1.5·power (if needed) ± 1.5·writable surface (if needed) + 3.0·call pod (call seekers) + surface (by task) − 0.15·max(0, L_local − noise_limit) − 0.6·sharing + 1.6·location preference + 0.3·uniform(0, 1)`

- `fit` = 1 − unused seats ÷ capacity (a group of 2 prefers a 2-seater over a 6-seater).
- **Location preference** (drawn once per visit): `near_exit`, `near_entrance`, `near_food` = 1 − distance to the stairs / food ÷ half the room diagonal; `quiet_back` = distance from the serving area ÷ its maximum; `by_the_wall` = 1 − wall distance ÷ 4 m; `lounge` = 1 for sofas and armchairs; `anywhere` = closeness to one random table drawn for the group. This spreads groups over the hall instead of everyone taking the same "best" table.
- **Surface within reach** (`layout_prep.surface_within_reach`, weights `SURFACE_BONUS`): studying and group work want something to put a laptop or papers on. A seat counts as having one (1.0) if it is at a table (chairs, benches or stools around it) or a table, desk, side table or modular chair laid down as a table is within 0.5 m of it; a low coffee table (under 50 cm) counts half. Group work gets +1.0 · surface, solo study +0.6 · surface. Eating, talking and calls don't need one: the TU hub has no food service, snacks and coffee are fine on the lap.
- **Not always the single best seat** (`SeatingMixin.pick_seat`): the group picks among the 3 best candidates with weights exp((U − U_best) / 0.2) (`SEAT_TOP_K`, `SEAT_CHOICE_TEMP`). A seat 0.5 worse than the best is taken about 1 time in 12, so people sometimes sit in a less obvious place (they don't know the room, a friend picked it) without the results turning into noise.
- The group takes the chosen table and **specific seats** (a bitmask per table), so everyone has their own chair in the replay.
- No acceptable seat within `balk_patience_min` → **balked**. The map attributes the balk to the table the group would have preferred.
- **Mode switches** (e.g. study → dining at 11:00): occupants keep their seats; newcomers see the new capacity. A group whose next activity isn't allowed at its table searches again.

**Borrowing chairs:** a group of 3+ that finds no table large enough tries (probability 0.8) to pull up chairs. It picks a table that allows its task, has at least one free seat and is at most 2 seats short, and takes the missing chairs from free seats at tables with movable chairs within 6 m (nearest first). Capacities change accordingly until the group leaves. The replay draws moved chairs in orange.

**Pushing tables together:** items with `properties.joinable` are small tables that a party can combine. Two joinable rectangles count as touching (`engine.join_neighbours`, computed once per run) when their bounding boxes are at most 0.3 m apart and share at least 0.4 m of edge. A group of 2+ that finds no single table with enough free seats first tries this, before borrowing chairs:

1. Start tables: joinable, empty, not already pushed together, allowing the task and quiet enough; tried in order of utility.
2. Grow the cluster over touching tables that meet the same conditions, always adding the neighbour with the highest utility, until the seats cover the group (at most 6 tables).
3. The group sits across the cluster: members fill the first table's chairs, then the next table's. All tables in the cluster are blocked for others until the group leaves (nobody sits down at a stranger's pushed-together table), even if a chair stays empty; occupancy and seat utilisation count only the people.

No random number is drawn, so layouts without joinable tables get exactly the same random stream as before. The replay lists every join in `table_joins` (`[start, end, group, tables…]`) and draws a dashed outline around the cluster. KPIs: *groups pushing tables together* and *tables per joined group*.

`chairs_one_side` on an item puts all its chairs on the item's "top" long side (local −y); rotate by 180° for the other side. The TU cafeteria's 1.2 × 0.6 m tables use it: two face to face form a 4-seat block, as in the photos.

## 13. Acoustics: how loud it is and who leaves because of it

Every minute, for every table *j*:

$$L_{i\to j} = L_{src,i} - 10\,\gamma\,\log_{10}\max(1, d_{ij}) - \sum \Delta L_{barrier} - \Delta L_{wall}$$

$$L_{total,j} = 10\log_{10}\Big(10^{L_{amb}/10} + \sum_{i\ne j} 10^{L_{i\to j}/10}\Big)$$

- **Emission** by state: working 40 dB (+10·log₁₀ n for study groups), eating 45 dB alone / 62 dB in a group, co-creating 68, call 65, socializing 70 (72 for 5+). Food counters 60 dB and the dish return 66 dB while active, queueing groups 60 dB. A persona can override its emission.
- **Distance decay γ:** 1.5 for a reflective glass-and-tile hall (6 dB less per doubling of distance would be γ = 2, free field); ceiling panels add 0.5.
- **Barriers:** objects ≥ 1.4 m tall whose footprint the direct path crosses subtract their `acoustic_loss_db` (divider 10 dB, whiteboard 8–12 dB). Phone pods also act as enclosures. Tables don't shield.
- **Walls:** 10 dB extra when the direct path leaves the room polygon (around the corner of an L-shape).
- **Lombard effect:** co-creating and socializing groups talk louder when it is loud: +0.5 dB per dB above 65 dB in the previous minute, capped at +10 dB.
- **Stress:** every minute above the persona's `noise_limit_db` adds 1 to the group's stress; above `stress_patience_min` (default 10) the group leaves (`LEFT_EARLY_NOISE`).

**Implementation:** the attenuation between every source position and every listener position does not change during a run, so it is precomputed once as a coefficient matrix. The field each minute is one matrix–vector product in linear energy (`E_src @ coef`), which is why acoustics adds little run time.

## 14. Movement, positions and the live view

**Important distinction:** the **engine** decides *where* everybody is each minute and *when* things happen. The **walking animation** between those positions happens only in the browser; walking time does not delay anyone in the engine (§22).

**Positions in the engine** (per minute): the table when seated, the spot in a queue (by queue geometry), the cashier exit after paying, the last position while searching, the group's table for a party walking over to join.

**Playback recording** (first replication only), returned as `result.playback`:

| Field | Content |
|---|---|
| `groups` | `[persona, size, entrance, exit, walking speed cm/s, parent]` per group; `parent` ≥ 0 marks a party that split off |
| `frames[t]` | 6 integers per group present at minute *t*: `group, state, x·10, y·10, item, extra`; seated groups have `item ≥ 0` and `extra` = bitmask of the seats occupied by members present |
| `nav` | the walkable grid (§5.2) |
| `servers`, `entrances`, `exits` | queue fronts and directions, stair landings |
| `item_db`, `noise_grid` | sound level per table every minute, sound field on the 1 m grid every 2 minutes |
| `staff`, `chair_moves`, `table_joins`, `menu` | cashier on each lane, borrowed chairs, tables pushed together, today's dishes per counter |

**Animation** (`LiveView.tsx`, `movement.ts`):

- Every person gets a target spot per minute: their own chair (from the seat bitmask), a cushion on a sofa or bench, or a standing spot. Standing spots are snapped to free walkable cells; a used cell blocks its 4 neighbours, so standing people never overlap.
- Between two minutes each person walks the routed path (§5.3) at their persona's walking speed. Start times within the minute are staggered deterministically, group members walk in single file, and a separation step keeps walkers ≥ 0.38 m apart.
- Arrivals walk in from their stair landing, departures out to the exit landing; a party joining its group walks to the group's table.
- The **traffic heatmap (last 15 min)** routes every move with the same path finder into a 0.5 m grid; the **noise heatmap** shows the recorded sound field.
- **Work per frame is kept small:** routes, positions and colours are worked out once per simulated minute; each frame only moves the dots along their routes. The dots are drawn in their own layer (`LiveDotsSource` in `Floorplan.tsx`), so the rest of the plan is not redrawn every frame, and each minute's traffic grid is kept, so the 15-minute heatmap adds up stored grids instead of routing everyone again.
- Replay speed goes from real time to 15 simulated minutes per second; you can jump to any minute.

---

# Part IV – Randomness, results and trust

## 15. What is random and what is not

### 15.1 Random (drawn per replication)

| What | Distribution / rule | Parameters from |
|---|---|---|
| Number of groups per persona | Poisson | `daily_group_count_mean` × demand factors |
| Arrival minute | window by weight, then uniform | persona `arrival_windows` |
| Group size | categorical | `group_size_probs` |
| Activity plan variant, optional steps | categorical, Bernoulli | `activity_variants`, step `probability` |
| Duration of each activity | Normal, ≥ 5 min | `dwell_mean_min`, `dwell_std_min` |
| Entrance and exit | uniform | layout's stairs / doors |
| Seat-location preference | categorical | `seat_preferences` |
| "Anywhere" reference table | uniform among tables | – |
| Seat choice tie-breaking | + 0.3 · uniform(0, 1) in the utility | `UTILITY_WEIGHTS["jitter"]` |
| Seat among the 3 best | weights exp((U − U_best) / 0.2) | `SEAT_TOP_K`, `SEAT_CHOICE_TEMP` |
| Way of walking | 1 of 6 from the group id (shortest, lane left/right, detour left/right) | `ROUTE_*` in `constants.py` |
| Service time per person | Normal(μ, 0.25 μ), ≥ 5 % μ | feature `service_s_per_person`, persona speed |
| Cashier on each lane | categorical by weight | staff profiles |
| Card balance | Exponential | `balance_mean_eur` |
| Has banknotes / forgets to top up | Binomial / Bernoulli | `has_cash_prob`, `forget_topup_prob` |
| Brings own lunch | Bernoulli | `own_food_prob` |
| Self-service extras, side station, cutlery for snacks | Bernoulli | `station_probs`, `side_station_prob`, 0.3 |
| Diet of each person | categorical | `diet_mix` |
| Budget of each person | lognormal around `max_spend_eur` (σ = 0.25) | persona |
| Dish choice | multinomial logit (Gumbel noise) | menu + persona taste, price sensitivity, pickiness |
| Takes soup | Bernoulli | `soup_prob` |
| Leaves vs snack when nothing fits | Bernoulli | `no_match_leave_prob` |
| Counter type without a menu | categorical | `menu_weights` |
| Party looks around before joining | Bernoulli 0.35, 1–2 min | engine constant |
| Snack buyer has nothing to return | Bernoulli 0.5 | engine constant |
| Big group tries to borrow chairs | Bernoulli 0.8 | engine constant |
| Ties between equally short queues | uniform | – |

### 15.2 Deterministic (the same in every replication)

- The layout geometry and everything derived from it: seat capacities per minute, seating styles, chair positions, the walkable grid, routes, the acoustic coefficient matrices, seat-location scores, queue geometry.
- The placement of dishes on counters (unless fixed by hand).
- The per-dish menu fields (popularity, tags, diet) once imported.
- All model rules: the state machine, tick order, utility weights, the acoustic equations, stress, the Lombard effect, thresholds.
- The walking animation in the browser (paths, staggered start times use a golden-ratio sequence, no random numbers), so the same run always replays the same way.

### 15.3 Random number streams and reproducibility

- Each replication *k* uses seed `base_seed + k` (default base 42). The **same inputs and base seed always give exactly the same results**; a test checks this.
- The replication uses **four independent streams**: behaviour (`seed`), cashier rota (`seed + 104729`), entrances (`seed + 7919`), seat preferences (`seed + 31337`). Changing the cashier profiles therefore doesn't reshuffle who arrives when.
- **Common random numbers across layouts:** the visitor list (who arrives when, in which group, with which plan) is generated first from the behaviour stream, so two layouts run with the same personas, demand and base seed get **the same visitors**. Differences in results come from the layout, not from luck in the arrivals. Draws later in the day (service times, choices) diverge once the layouts make visitors do different things.

## 16. Outputs: KPIs, statistics, heatmaps, telemetry

### 16.1 Statistics

Every KPI is computed per simulated day, then summarised over the *n* replications: mean, sample standard deviation (ddof = 1), min, max and the 95 % confidence half-width **1.96 · sd / √n**. With the default 20 replications, typical half-widths are ±0.1–1.6 percentage points for balking, ±0.1–0.3 dB for room level and ±10–25 % of the value for peak queue overflow (see §21). More replications narrow the intervals by √n; the UI allows up to 500.

### 16.2 Day summary (under the live view)

`runner._dashboard` turns the KPIs into plain-language numbers with a status (good / ok / poor):

| Shown as | Definition | Good | OK |
|---|---|---|---|
| How full does it get? | peak seated people ÷ seats | ≤ 80 % | ≤ 95 % |
| Can people find a seat? | share of minutes with people inside in which ≥ 10 % of seats are free | ≥ 90 % | ≥ 70 % |
| How calm does it feel? | comfort = (75 − mean lunch dB) ÷ 20 × 100, clipped to 0–100 | ≥ 70 | ≥ 40 |
| Is the space well used? | seated person-minutes ÷ seat-minutes over the day | 40–85 % | 25–95 % |
| Wait for food | mean minutes from joining a food queue to paying | ≤ 3 | ≤ 6 |
| Gave up and left | balking rate | ≤ 3 % | ≤ 10 % |
| Staircase bottleneck | peak people waiting at the stairs | ≤ 3 | ≤ 8 |

It also returns the busiest hour, an hour-by-hour series (peak share of seats taken, comfort), people inside and free seats per minute (for the "right now" bar in the replay) and up to three rule-based suggestions.

### 16.3 KPIs

| KPI | Definition |
|---|---|
| Balking rate % | people who left without a seat or because the queue was too long ÷ people arrived |
| Noise early-exit rate % | people who left because of noise ÷ people arrived |
| Mean / P90 meal wait | from joining the first queue to leaving the cashier, weighted by people |
| Peak queue overflow | most people queueing beyond the queue capacities at once |
| Seat utilisation (morning / lunch) | occupied seat-minutes ÷ available seat-minutes |
| Study & co-creation hours | person-minutes working or co-creating ÷ 60 |
| Peak lunch throughput | most diners seated within any 60 minutes between 11:00 and 14:30 |
| Mean lunch room level, mean experienced level | average sound level over tables, and as experienced by seated people |
| Meals, breakfasts, snacks sold; turnover | counts; € from dishes, soups, snacks and breakfasts |
| Card top-ups, turned away (no cash), sent back to top up | counts of people |
| Left: nothing on the menu for them; no dish for diet / in budget / appealing; snack instead; came along without food | counts (menu runs) |
| Groups split up; time until together again | counts; minutes |
| Chairs borrowed, groups pulling up chairs; groups pushing tables together, tables per joined group | counts; mean |
| Circularity | % of furniture marked as reused |
| Per persona | served %, balked %, left for noise %, mean wait, mean spend, left because nothing fit |
| Per service point | people served, peak and mean queue, utilisation |
| Per dish / counter / diet | sold, share, counter load, found a meal, nothing for them, left, wait |

### 16.4 Heatmaps

- **Where do people walk:** every move routed over the walkable floor into the 0.5 m grid, averaged over replications, as people per hour per metre of floor, per period (morning / lunch / extended).
- **Noise:** the time-averaged sound level on the 1 m grid.
- **Combined:** noise underneath, footfall on top in a single hue.

### 16.5 Telemetry

Optionally (first replication by default) one row per group per minute (searching or seated) plus terminal events, written as Parquet (or `csv.gz`): `layout_id, seed, minute, group_id, persona_id, group_size, state, item_id, local_db, db_excess, utility_score`. Use it for your own analysis in pandas.

## 17. Verification, validation and calibration status

**Verification (does the code do what the model says?)** – 34 automated tests (`backend/tests/test_core.py`, run with `python -m pytest -q`):

| Area | What is tested |
|---|---|
| Geometry & guardrails | rotated-rectangle overlap, L-shapes, collisions, power and daisy chains, round-table collisions, sample layouts valid |
| Engine invariants | **determinism** (same seed → same result) and **conservation of people** (everyone who arrives ends in exactly one final state) |
| Behaviour | zoning protects quiet studiers, more cashiers shorten waits, croissants before 11:00 / hot food after, flow order tray → food → cashier → cutlery, own seat per person, seat preferences spread people, big groups borrow and return chairs, parties push touching small tables together and no table is in two clusters at once, cashier speed and portion size change service times, card top-ups |
| Menus | parser on real JSON-LD structure, diet / pork / fish / half portions, counter placement, groups split and regroup, vegans without a vegan dish find nothing, budgets limit purchases, menu API |
| Output | playback frames consistent, heatmap grids, seating style rules, no furniture on walkable floor, API round-trip |

**Validation (does the model match reality?)** – partly:
- Layouts are traced from floor plans and photos, with a student's description of the BHT service flow.
- Prices and dishes are real (studierendenWERK menus).
- Plausibility checks of outputs: the BHT cashiers emerge as the bottleneck at the 12:15 lecture break, the dish-return area and the cutlery spots are the busiest floor, morning studiers are the group most often driven out by noise. These match what students describe.

**Calibration (are the numbers right?)** – **partly.** From the two student surveys (§7): arrival times, group sizes, time per activity, diet mix, budgets, patience and seat preferences. Still not measured: arrival counts, service times, emission levels and noise tolerance in dB. Next steps:
1. a door or turnstile count per 15 minutes (arrival curve),
2. the Mensa's till data (meals per dish and per hour; service rate per cashier),
3. a few sound-level measurements at lunch (to calibrate emission and γ).

Until then, **relative comparisons** (layout A vs B with the same assumptions and the same visitors, §15.3) are much more trustworthy than absolute numbers.

## 18. Performance and scaling

| Layout | Visitors / day | Time per simulated day | 20 replications |
|---|---|---|---|
| Concept layouts (30 × 10 m) | ~300 | ~0.06 s | ~1.5 s |
| BHT (36 × 25 m) with menu | ~1,100 | ~0.5 s | ~10 s |
| TU cafeteria (12.9 × 8.1 m) with menu | ~300 | ~0.1 s | ~2 s |

- **Cost drivers:** the number of groups present (seat search scores all tables: O(groups × tables) per minute), the acoustic matrix product (O(sources × listeners) per minute), dish choice (O(people × dishes)). Preparation (acoustic matrices, walkable grid, router) is done once per run.
- **Memory:** the playback is 1–1.5 MB of JSON; router caches up to 1,500 shortest-path trees (≈ 40 kB each for BHT).
- **Scaling up:** replications are independent and could run in parallel processes (not implemented; sequential is fast enough here). A Mensa with 5,000 visitors and 1,000 seats would take roughly 3–5 s per day.

---

# Part V – Reference

## 19. Technology choices

### 19.1 Why a custom engine and not a simulation framework

| Option | What it is | Why not here |
|---|---|---|
| **SimPy** | discrete-event simulation | The acoustic model needs the whole room's state every minute; with events at arbitrary times the sound field would have to be recomputed at every event. A fixed minute grid makes noise, stress and the Lombard effect one vectorised step, and minutes are what the KPIs and replay need. |
| **Mesa** | agent-based framework | Its scheduler and space abstractions add overhead we don't need; agents interact only through shared resources (seats, queues, sound), which NumPy arrays and deques handle faster. |
| **AnyLogic / Vadere / JuPedSim** | pedestrian simulators | Heavy installs or licences, no simple JSON API, social-force physics far beyond what layout comparison needs, and no noise or seat-choice models. |

### 19.2 Libraries

| Library | Used for | Why |
|---|---|---|
| **NumPy** | random generators (independent streams), per-minute arrays, acoustic matrices, grids | vectorised arithmetic: the sound field is one matrix–vector product per minute |
| **SciPy** | `ndimage` (connected areas, nearest walkable cell), `sparse.csgraph` (shortest paths for the traffic heatmap) | well-tested C implementations |
| **Pydantic v2** | all data models, validation at the API boundary, defaults, migration of old files | one source of truth for the data format |
| **FastAPI + uvicorn** | REST API, automatic docs at `/docs`, serving the built frontend | typed endpoints from the Pydantic models, one process for API and UI |
| **pyarrow** (optional) | Parquet telemetry | compact; falls back to `csv.gz` |
| **pytest + httpx** | tests, API test client | standard |
| Python standard library | `dataclasses` (agents), `deque` (queues), `re` / `json` / `urllib` (menu import) | no extra dependencies |
| **React 18 + TypeScript** | the whole UI; `types.ts` mirrors the Pydantic schemas | type safety for a data-heavy UI |
| **Vite** | dev server, production build | ~1 s builds |
| **SVG** | floor plan, people, heatmaps, charts; the `viewBox` is in metres | no coordinate conversions, crisp at any zoom |
| own `movement.ts` | A*, smoothing, separation | works directly on the grid the backend records |

## 20. Data, persistence and API

### 20.1 Where things are stored

| What | Where | In git |
|---|---|---|
| Seed personas, staff, presets, templates, sample layouts, sample menus | `backend/app/data/` | yes |
| Active personas, cashier profiles | `backend/storage/personas.json`, `staff.json` (fall back to the seed files) | no |
| Saved layouts (override a sample with the same id) | `backend/storage/layouts/` | no |
| Imported or edited menus | `backend/storage/menus/` | no |
| Named persona sets | `backend/storage/persona_sets/` | no |
| Runs: result, playback, snapshots of layout / personas / staff / menu, telemetry | `backend/storage/runs/<run_id>/` | no |
| Custom furniture presets | browser `localStorage` | – |

Everything is plain JSON; back up `backend/storage/` to keep your work. Start with `-Fresh` / `--fresh` to set your saved files aside and use the shipped samples.

### 20.2 Schemas

Defined in `backend/app/schemas.py` and mirrored in `frontend/src/types.ts`. Unknown keys are preserved (`extra="allow"`), so survey pipelines can add metadata. Main models: `Layout` (room, features, items), `Item` (footprint, properties, seating, modes), `Feature` (type-specific fields: service time, queue geometry, counter slot, station kind, landing …), `Persona`, `StaffProfile`, `Menu → MenuDay → Dish`, `SimulationParams`, `SimulationRequest`.

### 20.3 API

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/presets` | furniture presets and room templates |
| GET | `/api/layouts`, `/api/layouts/{id}` | list / fetch layouts |
| PUT · DELETE | `/api/layouts/{id}` | save / delete a saved layout |
| POST | `/api/validate` | guardrails (collisions, power, step-free access) |
| GET · PUT | `/api/personas` · POST `/api/personas/reset` | active personas |
| GET · PUT · DELETE | `/api/persona-sets/{name}` | named persona sets |
| GET · PUT | `/api/staff` · POST `/api/staff/reset` | cashier profiles |
| GET | `/api/menus`, `/api/menus/{id}` | list / fetch menus |
| PUT · DELETE | `/api/menus/{id}` | save / delete a menu |
| POST | `/api/menus/import` | `{mensa: "bht" \| "tu"}` or `{url}`: fetch the current two weeks |
| POST | `/api/menus/preview` | `{layout, menu, day}` → dishes per counter |
| POST | `/api/simulate` | `{layout, params, personas?, staff?, menu?}` → result |
| GET · DELETE | `/api/runs`, `/api/runs/{id}` (+ `/layout`, `/personas`, `/telemetry`) | saved runs |

Interactive documentation: http://127.0.0.1:8000/docs.

## 21. Sample layouts, sources and reference results

### 21.1 The four layouts

| Layout | What it is |
|---|---|
| **BHT Mensa** (`bht_mensa`) | Traced from the floor plan of the BHT Mensa level (36 × 25.4 m, 6 m column grid, two staircases), furniture from photos, service flow from a student's description |
| **TU Mensa Cafeteria** (`tu_empty`, `tu_hackathon`, `tu_mensa`, `tu_quiet_active`, `tu_live_music`, `tu_collab_work`, `tu_games`, `tu_talks`) | Room 070 (the hub) on its raised platform, measured from the architect's plans (1 grid cell = 0.625 m; chairs 0.45 m and the 1.525 × 2.74 m table tennis table confirm the scale): glass façade with rounded corners (outline with corner radii, editable in Architect mode), the column at the north glass, the counter, the east vestibule, the area behind the counter, the store room with its two doors, the glass vestibule with inner and outer double doors, interior walls, and the spiral stairs outside the south-west door. Mensa: one counter, one cashier, 24 joinable 2-seat tables = 48 seats. The five architect's scenarios are generated from `backend/scripts/tu_hub_plans.py`, which holds the furniture, stages and curtains measured from the drawings. Sources in `docs/architect_visuals/`: `Mensa_Architect_Room_plan.pdf` (room plan), `3D Model Mensa_01.pdf`, one drawing per scenario, `Sustain-HUB-Layout-Variations.gif` and two renders of the modular chair (`web/` holds small copies for the docs). |
| **Baseline grid**, **Zoned hub** | Concept halls from the start of the project. No longer offered in the app (only TU and BHT layouts are); kept in `backend/tests/fixtures/` because the engine tests use them |

### 21.2 What is traced and what is estimated

| | BHT | TU |
|---|---|---|
| **From the floor plan** | hall size, columns, two internal staircases (scale from the 30 cm treads) | from the architect's plans: room outline with the rounded glass corners, the column at the north glass, the counter and the area behind it, the store room and its two doors, the glass vestibule with its two sets of double doors, interior walls, the spiral stairs outside the south-west door; the five scenarios' furniture, stages and curtains |
| **From photos** | wooden tables with chairs and benches, Chesterfield sofas, long white tall table with bar stools, grey wall banquette | counter order (trays, warm counter, cold display, coffee machine, cashier), tray trolleys, 1.2 × 0.6 m tables with two chairs on one side set face to face and pushed into rows, chalkboard dishes and prices |
| **From a student's description** | entrance and exit stairs (no doors), tray stacks by the arrival landing, croissants & coffee under the entrance stairs, lifts on the top wall, 6 food counters (two pairs + two middle), 3 cashier lanes with tray carts, yoghurt / cake / crème / water before the bottom lane, two cutlery spots and two top-up machines after the cashiers, the tall table in the centre, the dish return with Restmüll before the exit stairs | – |
| **Estimated** | which staircase is entrance / exit, number of lifts, exact positions of counters, lanes, stations and furniture, service times | kitchen depth (from the 3D model), exact table positions, where the fence and gate are, the height of the platform (about 3 m), the stair capacity (18 people/min) and the 50/50 split between stairs and east door, whether the meat dishes contain pork, service times |

### 21.3 Reference results

Default personas and settings, 20 replications, base seed 42; BHT with the built-in menu (Monday 07.12.2026), TU with the chalkboard menu. Values are means; ± is the 95 % CI half-width.

| KPI | Baseline grid | Zoned hub | BHT | TU |
|---|---|---|---|---|
| Seats | 124 | 102 | 274 | 74 |
| Visitors / day | 305 | 305 | ~1,100 | ~305 |
| Balking rate | 0.1 % ± 0.1 | 3.9 % ± 1.6 | 3.3 % ± 0.7 | 4.1 % ± 1.4 |
| Noise early-exit rate | 7.6 % | 7.7 % | 19.9 % | 10.4 % |
| Morning studiers (Master) leaving for noise | 85 % | 33 % | 97 % | 88 % |
| Mean lunch room level | 63.4 dB ± 0.3 | 58.9 dB ± 0.2 | 67.0 dB ± 0.2 | 63.9 dB ± 0.3 |
| Mean / P90 meal wait | – | – | 4.9 / 9.1 min | 2.9 / 5.2 min |
| Longest queues | – | – | the 3 cashiers (~18–22 people) | warm counter (~12), cashier (~10) |
| Peak queue overflow | – | – | 36 ± 8 people | 4 ± 2 people |
| Meals / breakfasts sold | – | – | ~705 / ~93 | ~72 / 0 (+ ~95 snacks) |
| Groups that split up to buy food | – | – | ~190 | ~6 |
| Turnover | – | – | ~2,350 € | ~465 € |
| Circularity | 0 % | 93 % | 8 % | 0 % |

**Reading the results:**
- The zoned hub's dividers and quiet zone keep most morning studiers in when lunch starts and make the hall ~4.5 dB quieter, at the cost of fewer seats (more balking).
- At BHT the three cashiers are the bottleneck at the 12:15 lecture break.
- The TU cafeteria (Mensa setup) is small and full at lunch: about a fifth of visitors find no seat (48 places). Parties a day push small tables together. About 46 people an hour use the spiral stairs; on a normal day hardly anyone has to wait there. The architect's event scenarios have 21–33 seats, so on a normal lunch day 43–57 % of visitors find no seat: they are meant for events, not for lunch. Its menu is the bigger issue: many people find no dish within their budget (5–6 € against ~4.50 €) or nothing for their diet (no vegan or halal dish), so many buy a snack or nothing. The 4 € rib steak roll sells about half of all meals.
- In both real Mensas the morning studiers and professors are the groups most often driven out by noise: the main argument for acoustic zoning.

## 22. Assumptions and limitations

| Assumption | Consequence | How to relax it |
|---|---|---|
| Walking between service points takes no time in the engine; queues don't block aisles | waits slightly underestimated in large halls; crowding in aisles shows only as an overflow count | add walking time from route lengths (the router already computes them) |
| One-minute resolution | no sub-minute ordering effects | finer ticks are possible but slower |
| Only tables marked joinable and already touching are combined; furniture is never dragged across the room | parties at spread-out tables borrow chairs or balk | allow moving free tables within a radius |
| The spiral stairs are a shared queue with a fixed people-per-minute capacity, reduced while both directions are in use, plus a fixed climbing time; people on the stairs are not drawn step by step | jams at the stairs show as waiting counts and delays, not as individual movement on the steps | per-person movement on the stairs |
| Loud and calm areas change what is allowed and preferred, and speech in calm areas is 4 dB quieter; signage compliance is assumed | calm areas may be calmer in the model than in reality | measure compliance and calibrate the drop |
| Sound from item centres, 2D barrier test, no diffraction over barriers, no explicit reflections (folded into γ) | local levels near barriers approximate | image-source model or measured transfer functions |
| Lombard effect uses the previous minute's level | avoids an implicit equation; lags by one minute | fixed-point iteration per minute |
| Persona numbers, emission levels, service times are estimates | absolute KPIs uncertain | calibration plan in §17 |
| Dish popularity from keywords and defaults; halal / kosher = vegan, vegetarian or fish; no dish sells out | sales split approximate; no sold-out effects | till data per dish; sold-out rule |
| Menu import depends on the studierendenWERK page format | import breaks if they redesign | built-in weeks and manual editing keep working |
| Daylight, weather, temperature, lighting not modelled | no seasonal effects | out of scope |

## 23. Questions a reviewer would ask

**What decision does this tool support, and what does success look like?**
Choosing between layout and service options for a Mensa that should also work as a study and co-creation space: where to put quiet zones, how many cashiers, which counter serves what, how many seats of which type. Success means a layout that keeps balking and waits low at the lunch peak *and* keeps studiers from leaving because of noise, at similar seat counts and cost. The tool makes those trade-offs visible before anything is moved.

**How do you know the results are right?**
We separate three questions. *Verification:* 34 tests check that the code implements the model (determinism, conservation of people, flow order, menu logic, geometry). *Face validity:* the emergent bottlenecks and noise problems match what students report. *Calibration:* not done yet; the inputs are estimates (§17). So: trust comparisons more than absolute numbers.

**What exactly is random, and could a lucky draw make layout A look better than B?**
§15 lists every random draw. Each replication uses its own seed, and two layouts run with the same base seed get **identical visitors** (common random numbers), so arrival luck cancels out. Remaining randomness (service times, choices) is averaged over 20+ replications and shown as 95 % confidence intervals. If two intervals overlap heavily, the difference isn't meaningful; run more replications.

**How many replications are enough?**
Enough that the CI of the KPI you care about is smaller than the difference you want to detect. With 20, balking and room level are tight (±0.1–1.6 pp, ±0.1–0.3 dB); peak overflow is noisier (±10–25 % of its value). The CI shrinks with √n.

**Why minute ticks instead of discrete events?**
Sound depends on everyone at once, and the KPIs, heatmaps and replay are per minute anyway. Service times are still drawn in seconds and accumulated, so short services aren't rounded up to a minute.

**How does the app know what is a table, a seat and walkable floor?**
By type and explicit rules, not by drawing: items vs features (§4), the seating style rule with a manual override (§5.1), and a walkable grid where any cell touched by furniture, chairs, counters, stairs or lifts is blocked, keeping only the main connected floor (§5.2). A test confirms no furniture point lies on walkable floor.

**Is walking time part of the waits?**
No. The engine moves people between positions minute by minute; walking only exists in the animation and in the traffic heatmap. In a 36 × 25 m hall a trip is 10–30 seconds, small against queue waits of several minutes, but listed as a limitation (§22) with a clear fix.

**How sensitive are the results to the assumptions?**
There is no automated sensitivity analysis yet. You can test the main levers directly: the demand slider (± visitors), ceiling panels (γ), persona edits (noise limits, patience, budgets), cashier profiles, menu prices. A one-at-a-time sweep over these with fixed seeds would be the next step.

**What if the personas are wrong?**
Then absolute numbers shift, but rankings between layouts are often robust, because both layouts see the same visitors. The survey and a door count would replace the estimates; the persona editor and JSON import make that a data task, not a code change.

**Where are the biggest risks in the model?**
(1) Arrival curves and visitor counts (they drive everything); (2) emission levels and noise tolerances (they drive early exits, the largest effect in the real layouts); (3) cashier service rates. These are exactly what §17 proposes to measure first.

**Can results be reproduced?**
Yes. Every run stores its inputs (layout, personas, staff, menu snapshots) and seeds; the same inputs give the same numbers to the last digit.

**What happens if the studierendenWERK website changes?**
The import returns a clear error; the built-in menu weeks, saved menus and manual editing keep working. The parser reads a structured data block (schema.org JSON-LD), which is more stable than scraping visible HTML.

**How does it scale to a bigger Mensa or a whole campus?**
Run time grows roughly with visitors × tables per minute; 5,000 visitors would take a few seconds per day. Replications are independent and could run in parallel. Multi-floor or multi-building flows would need connections between layouts (not implemented).

**Why build it yourself instead of using AnyLogic or a pedestrian simulator?**
None of them combines queues, seat choice, a room-acoustics model and menu-driven food choice, and they are heavy or licensed. The custom engine is small, fast, fully inspectable and tailored to the questions asked (§19).

**How is personal data handled?**
The app stores no personal data: personas are aggregated types. The survey asks about diet, which can indicate religion (special-category data under GDPR); it should stay anonymous, with that question optional.

**What would you do next with more time?**
Calibrate with door counts, till data and a few sound measurements; add walking time to the engine; one-at-a-time sensitivity sweeps; table joining for large groups; sold-out dishes; parallel replications; compare more than two layouts side by side.


## Speed

- **Parallel days:** the simulated days (seeds) of a run are independent, so they run in a pool of worker processes
  (`backend/app/parallel.py`), one per CPU core minus one, at most 8. The pool starts with the server and stays alive.
  `SIM_WORKERS=0` runs everything in the web process; `SIM_WORKERS=4` sets the number of workers.
- **Warm layouts:** each process prepares a layout once (navigation grid, sound field) and keeps the last six, so a
  second run of the same layout skips that step.
- **Route and walk memory:** finished routes and the traffic-map cells of each walk are kept by exact start and end
  point; seats, machines and doors don't move, so most walks repeat.
- **Result memory:** the simulation is deterministic (fixed seeds); the same layout, visitors and settings return the
  stored result of the last twelve requests straight away (marked `from_cache`).
- All of this gives exactly the same numbers as running the days one after another (checked against stored hashes).

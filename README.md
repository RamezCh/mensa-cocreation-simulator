# Mensa Co-Creation Simulator

**Test a new Mensa layout before moving a single table.**

Draw a university Mensa (the room, the counters, the tables) and the simulator plays a full opening day in it, many times over. Hundreds of virtual students, PhDs, staff, professors and guests arrive, queue, pay, look for a seat, eat, study or talk, and leave. You watch one of those days live on the floor plan and get the numbers behind it: **how long people queue, whether they find a seat, how loud it is where they sit, and who leaves because of it.**

It ships with the **BHT Mensa** and the **TU Co-Creation Hub (the former TU Mensa Cafeteria, room 070)**, traced from their floor plans, photos and the architect's drawings, and uses **real menus** from the studierendenWERK BERLIN website for BHT. The TU hub has no food service; it tests co-working set-ups, including **modular high-back chairs** that visitors turn into desks or extra seats, and a **furniture plan by time of day** with a storage room.

![backend](https://img.shields.io/badge/backend-FastAPI%20·%20NumPy%20·%20SciPy-0f6fde) ![frontend](https://img.shields.io/badge/frontend-React%20·%20TypeScript%20·%20three.js-0f6fde) ![tests](https://img.shields.io/badge/tests-71%20passing-2e7d32) *Built in a 3-day hackathon, extended since.*

![Live view of the TU Co-Creation Hub (Quiet and active, modular chairs) at 12:30](docs/screenshots/live_view.png)

---

## Contents

- [Why](#why)
- [What it does](#what-it-does)
- [The space and the furniture](#the-space-and-the-furniture)
- [Screenshots](#screenshots)
- [Quick start](#quick-start)
- [How it works in 60 seconds](#how-it-works-in-60-seconds)
- [Documentation](#documentation)
- [Project structure](#project-structure)
- [Development](#development)
- [Status and limitations](#status-and-limitations)

---

## Why

University Mensas are full for two hours and half-empty the rest of the day. Turning them into places where people can also **study and work together** sounds simple, but every change has side effects: a quiet corner takes seats away from the lunch peak, a co-creation zone makes the hall louder, a different counter layout moves the queues. The simulator makes those trade-offs visible and comparable, so a co-creation workshop can argue with numbers instead of guesses.

## What it does

| | |
|---|---|
| **Architect mode** | Sketch the space like in a design tool: drag doors, stairs, counters, furniture, acoustic elements and planting in from an organised library; draw rectangles, ellipses or free polygons as calm, loud, floor or solid areas (or as the room outline itself), then add, move or remove points and round any corner. Live checks for collisions, a 1.2 m fire-escape aisle and power outlets. |
| **Realistic visitors** | Visitor types (personas) built from two student surveys (BHT Mensa, TU hub), plus 10 editable seed personas, with arrival times (lecture breaks), group sizes, activities, noise tolerance, patience, walking speed, card balance, diet, budget and taste. |
| **The real journey** | Card top-up → tray → food counter → extras → cashier → cutlery → seat → eat / study / talk → tray return → exit. Croissants before 11:00, hot food after. |
| **Real menus** | Imports the current studierendenWERK menus. Everyone picks a dish that fits their diet (vegan, vegetarian, halal / kosher, no pork, anything) and budget; friends split up at different counters and meet again at their table; people who find nothing leave or buy a snack. |
| **Acoustics** | A room-acoustics model recomputed every minute: distance decay, barriers, phone pods, ceiling panels, people talking louder when it is loud. Groups for whom it stays too loud first look for a quieter seat, then leave. |
| **Live replay** | Watch one simulated day on the floor plan, from real time to 15 minutes per second: one dot per person, real walking paths through the aisles (not everyone takes the exact shortest line), traffic and noise heatmaps. |
| **3D room** | The same day in 3D: people walk in, sit down, read, write, draw, work together around a big sheet, eat, talk, play cards, queue and carry trays; they fetch chairs and tip modular chairs into desks, and staff rearrange the furniture. Turn, zoom, stand in the room at eye level, or click a person to follow them. |
| **Modular furniture** | Modular high-back chairs as single seats, sofas, crosses, desks or joined tables. In every layout visitors stand a laid-down chair up when seats are short and lay a free one down as a desk where it fits, and put it back when they leave. |
| **Furniture plan by time of day** | Staff rearrange the furniture at set times (for example study desks in the morning, event rows in the evening), with a storage room that keeps an aisle free. Edit the plan in the Architect view; watch staff carry the furniture in the live view. |
| **Results** | Who finds a seat, who gives up, who leaves because it is too loud, how much of the seated time is quiet enough, hours of use, waits, sales per dish and counter, outcomes per persona and diet, heatmaps, with 95 % confidence intervals. Every run also shows how much it rests on visitors' noise tolerance (±5 dB) and flags visitor types who can never find a seat. |
| **Compare** | Layouts side by side, compared day by day with the same visitors: a trade-off chart (seats against quiet) and a table in which only differences larger than chance are coloured. Select and delete old runs in one go. |

## The space and the furniture

The TU Co-Creation Hub setups come from the architect's drawings: one empty room and five scenarios built on top of it (quiet and active, live music, group and focused work, games and recreation, talks and presentations).

![The five layout variations of the hub](<docs/architect_visuals/Sustain-HUB-Layout-Variations.gif>)

The **modular high-back chair** (60 × 60 cm, 1.8 m high L-shaped back, seat height 40 cm) can stand alone, in pairs across a small table, back to back as a cross of four, side by side as a sofa, or laid down as a table (alone, as a desk with two chairs at it, or joined into bigger tables):

| Pairs across a side table | Cross of four single seats |
|---|---|
| ![Modular chairs in pairs](docs/architect_visuals/web/modular_chairs_pairs.jpg) | ![Modular chairs as a cross](docs/architect_visuals/web/modular_chairs_cross.jpg) |

The original drawings, the room plan and the 3D model are in [`docs/architect_visuals/`](docs/architect_visuals/).

## Screenshots

All screenshots show the TU Co-Creation Hub, *Quiet and active (modular chairs)*; *Compare* sets it against three other versions.

| | |
|---|---|
| ![Layout editor](docs/screenshots/design.png) | ![Traffic and noise heatmap](docs/screenshots/live_heatmap.png) |
| **Architect:** event seating, curtained study nooks and the lounge | **Live heatmap:** walking routes and noise at 12:30 |
| ![The hub in 3D](docs/screenshots/live_3d.png) | ![In the room at eye level](docs/screenshots/live_3d_eye_level.png) |
| **3D room:** the same minute as in the plan, one figure per person | **3D at eye level:** standing in the room |
| ![Where people walk](docs/screenshots/results_traffic.png) | ![Personas](docs/screenshots/personas.png) |
| **Results:** where people walk, averaged over the simulated days | **Personas:** the hub's visitor types, their arrival times, tasks and seat preferences |
| ![Compare layouts](docs/screenshots/compare.png) | ![Summary of the day](docs/screenshots/day_summary.png) |
| **Compare:** seats against quiet, then every number with real differences marked | **Summary under the live view:** the main questions answered, hour by hour |

## Quick start

**You need:** Python ≥ 3.10 and Node.js ≥ 18. Detailed steps per operating system: [docs/INSTALL.md](docs/INSTALL.md).

```powershell
# Windows (PowerShell)
powershell -ExecutionPolicy Bypass -File .\start.ps1
```

```bash
# macOS / Linux
bash start.sh
```

Then open **http://127.0.0.1:8000**.

The first start sets everything up (Python environment, packages, frontend build) and takes a few minutes; later starts take seconds. **After `git pull`, run the script again**: it rebuilds only what changed.

| Start option | PowerShell | bash |
|---|---|---|
| Force a frontend rebuild | `-Rebuild` | `--rebuild` |
| Use the shipped samples instead of your saved layouts / personas (yours are moved to a backup folder, nothing is deleted) | `-Fresh` | `--fresh` |
| Another port | `-Port 8080` | `8080` |

**First steps in the app:** pick a setup in the list at the top of **Architect** → press **Simulate** → watch the day in **Live** → read **Results**. Change something (a quiet zone, the furniture, a cashier at BHT), run again, and open **Compare**. The [user guide](docs/USER_GUIDE.md) walks through every screen.

## How it works in 60 seconds

```mermaid
flowchart LR
  A[Layout<br/>room · furniture · counters] --> S
  B[Personas<br/>who · when · what · how picky] --> S
  C[Menu of the day<br/>dishes · prices · diets] --> S
  S[Simulate one day<br/>minute by minute] -->|repeat 20×| K[KPIs with<br/>95 % confidence]
  S --> R[Replay of one day<br/>+ heatmaps]
```

- **Time** runs in one-minute steps from 08:00 until closing (14:30, 18:00 or 20:00 for the TU hub).
- **Visitors** are generated at random from the personas: how many come, when, in which group, doing what.
- **Counters and cashiers** are queues; service times depend on the counter, the person and the cashier on duty.
- **Seats** are chosen by a score: right size, power or whiteboard if needed, a surface for study and group work, quiet enough, preferred area; a group usually, but not always, takes the best one. Parties too big for one table push touching small tables together, pull up chairs, or combine modular chairs.
- **Furniture** can change during the day: visitors change modular chairs between chair and table, and in layouts with a plan staff rearrange at set times.
- **Sound** spreads through the room every minute; if it stays above their limit for too long, people move to a quieter free seat if there is one, and leave if there is not.
- **The same day is simulated 20 times** with different random numbers; results are averages with confidence intervals. Two layouts compared with the same settings get the same visitors, so most of the luck cancels out, and Compare marks which differences are larger than chance.

Everything is explained in detail, including what is random and what is not, in the [technical documentation](docs/TECHNICAL.md).

## Documentation

| Document | For whom | What's inside |
|---|---|---|
| [User guide](docs/USER_GUIDE.md) | everyone, no programming needed | the setups, the TU hub, modular chairs, the furniture plan by time of day, drawing a layout, running and replaying a day, reading the results, personas, menus |
| [Installation guide](docs/INSTALL.md) | anyone setting it up | prerequisites per OS, start options, developer setup, troubleshooting, updating screenshots |
| [Noise measurement](docs/NOISE_MEASUREMENT.md) | whoever measures in the Mensa | measuring the hall with a phone at lunch and calibrating the noise model with it |
| [Technical documentation](docs/TECHNICAL.md) | developers, data scientists, reviewers | architecture, every mechanic and formula, what is random, walkable floor, routes and seating rules, modular chairs and the furniture plan, validation status, performance, API, limitations, reviewer Q&A |

## Project structure

```
backend/
  app/            FastAPI app and the simulation (engine, acoustics, menus, validation, runner)
  app/engine/     the day simulation: seating, modular chairs (modules.py), queues, payment, movement, recording
  app/data/       personas (seed, BHT, TU hub), cashier profiles, furniture presets, 14 sample layouts, menus
  scripts/        build_samples.py (regenerate samples), build_bht_personas.py (BHT Mensa visitors from the survey),
                  calibrate_bht_noise.py (noise calibration), check_ts_parity.py (backend vs frontend geometry),
                  tu_hub_plans.py (furniture measured from the architect's plans), take_screenshots.py (README images)
  tests/          automated tests (pytest)
frontend/
  src/            React app: editor (with the furniture plan by time of day), live view, results, menu and persona
                  editors, path finding
data/             the two anonymous surveys (BHT Mensa, TU hub) the visitor types are built from
docs/             user guide, installation guide, technical documentation, noise measurement, screenshots,
                  architect visuals
start.ps1 · start.sh   one-command setup and start
LICENSE         PolyForm Noncommercial 1.0.0 (credit required, no commercial use)
```

## Development

```bash
# terminal 1: API with hot reload on :8000
cd backend
python -m venv .venv && source .venv/bin/activate      # Windows: .venv\Scripts\activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000

# terminal 2: UI with hot reload on :5173 (calls the API on :8000)
cd frontend
npm install
npm run dev
```

- **Tests:** `cd backend && python -m pytest -q`
- **API documentation:** http://127.0.0.1:8000/docs
- **Regenerate sample layouts:** `cd backend && python scripts/build_samples.py`
- **Update the README screenshots:** start the app, then `python backend/scripts/take_screenshots.py` (needs `pip install playwright` and `python -m playwright install chromium` once)

> **OneDrive:** `frontend/node_modules` and `backend/.venv` are large and slow down syncing. Exclude them from sync or keep the project outside OneDrive.

## Status and limitations

- The model is **verified** by automated tests but **not yet calibrated** against counts from the real Mensas. Persona numbers, service times and noise levels are informed estimates. Use it to **compare options under the same assumptions**; absolute numbers will improve with door-count and till data. The visitor types now come from two student surveys (22 BHT Mensa and 20 TU hub answers); visitor numbers and noise tolerance are still assumptions. For the BHT Mensa the noise limits are set so that as many people leave because of noise as the survey suggests ([TECHNICAL.md §17](docs/TECHNICAL.md#17-verification-validation-and-calibration-status)); they are not measured.
- Walking time between counters doesn't delay anyone in the simulation (it is shown in the replay only), and queues don't physically block aisles.
- Results saved before 22 December 2026 use older noise measures. Run a layout again before comparing it with new runs.
- The 3D view stages what the simulation decided minute by minute: who of a group fetches a chair, gestures and the seconds in between are illustration, not results.
- A modular chair laid down as a table is placed only where it fits and leaves a way past, but walking routes are not recalculated around it.
- The furniture plan by time of day is a test feature, used in one setup (*Quiet and active (furniture plan by time of day)*).
- Layout details marked as estimated (exact counter positions, number of lifts, service times) can be corrected in the editor.

The full list, with consequences and how to relax each assumption, is in [TECHNICAL.md §22](docs/TECHNICAL.md#22-assumptions-and-limitations).

## Authors

- **Ramez Chreide** ([@RamezCh](https://github.com/RamezCh)), author
- **Muhammad Korkot** ([@SamuskaAksumas](https://github.com/SamuskaAksumas)), contributor

## License

Licensed under the [PolyForm Noncommercial License 1.0.0](LICENSE).

- **Allowed:** personal use, study, research, teaching, and use by universities, schools, charities and public bodies. You may change the code and share it.
- **Required:** keep the `Required Notice` lines from [LICENSE](LICENSE) in every copy and in anything built on it, and credit the authors with a link to this repository.
- **Not allowed:** any commercial use, for example selling it, offering it as a paid service, or using it in paid consulting or for a company. For a commercial licence, contact Ramez Chreide.

© 2026 Ramez Chreide, with contributions by Muhammad Korkot

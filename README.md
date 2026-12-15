# Mensa Co-Creation Simulator

**Test a new Mensa layout before moving a single table.**

Draw a university Mensa (the room, the counters, the tables) and the simulator plays a full opening day in it, many times over. Hundreds of virtual students, PhDs, staff, professors and guests arrive, queue, pay, look for a seat, eat, study or talk, and leave. You watch one of those days live on the floor plan and get the numbers behind it: **how long people queue, whether they find a seat, how loud it is where they sit, and who leaves because of it.**

It ships with the **BHT Mensa** and the **TU Mensa Cafeteria (room 070)**, traced from their floor plans and photos, and uses **real menus**: the studierendenWERK BERLIN website for BHT, the chalkboard dishes for the TU cafeteria.

![backend](https://img.shields.io/badge/backend-FastAPI%20·%20NumPy%20·%20SciPy-0f6fde) ![frontend](https://img.shields.io/badge/frontend-React%20·%20TypeScript%20·%20Vite-0f6fde) ![tests](https://img.shields.io/badge/tests-33%20passing-2e7d32) *Built in a 2-day hackathon, extended since.*

![Live view of the BHT Mensa at the 12:25 lunch peak](docs/screenshots/live_view.png)

---

## Contents

- [Why](#why)
- [What it does](#what-it-does)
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
| **Acoustics** | A room-acoustics model recomputed every minute: distance decay, barriers, phone pods, ceiling panels, people talking louder when it is loud. Groups whose tolerance is exceeded for too long leave. |
| **Live replay** | Watch one simulated day on the floor plan, from real time to 15 minutes per second: one dot per person, real walking paths through the aisles, traffic and noise heatmaps. |
| **Results** | Waits, balking, seat use, noise, early exits, sales per dish and counter, outcomes per persona and diet, heatmaps, with 95 % confidence intervals. Compare layouts side by side. |

## The space and the furniture

The TU Co-Creation Hub setups come from the architect's drawings: one empty room and five scenarios built on top of it (quiet and active, live music, group and focused work, games and recreation, talks and presentations).

![The five layout variations of the hub](<docs/architect_visuals/Sustain-HUB-Layout-Variations.gif>)

The **modular high-back chair** (60 × 60 cm, 2 m high L-shaped back, seat height 40 cm) can stand alone, in pairs across a small table, back to back as a cross of four, side by side as a sofa, or laid down as a table:

| Pairs across a side table | Cross of four single seats |
|---|---|
| ![Modular chairs in pairs](docs/architect_visuals/web/modular_chairs_pairs.jpg) | ![Modular chairs as a cross](docs/architect_visuals/web/modular_chairs_cross.jpg) |

The original drawings, the room plan and the 3D model are in [`docs/architect_visuals/`](docs/architect_visuals/).

## Screenshots

| | |
|---|---|
| ![Layout editor](docs/screenshots/design.png) | ![Traffic and noise heatmap](docs/screenshots/live_heatmap.png) |
| **Design:** the BHT Mensa in the layout editor | **Live heatmap:** walking routes and noise at the lunch peak |
| ![Where people walk](docs/screenshots/results_traffic.png) | ![What people ate](docs/screenshots/food_results.png) |
| **Results:** where people walk, averaged over 20 simulated days | **Food results:** sales per dish and counter, outcomes per diet |
| ![Menu tab](docs/screenshots/menu.png) | ![TU Mensa live view](docs/screenshots/tu_live_view.png) |
| **Menu:** the real menu of the day placed on the counters | **TU Mensa Cafeteria**: Mensa / Hackathon / Empty setups and the architect's five hub scenarios, loud and calm areas, curtains, shared spiral stairs, plain-language dashboard |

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

**First steps in the app:** the BHT Mensa opens with this week's menu → press **▶ Run simulation** → watch **2 · Live view** → read **3 · Results**. Change something (a cashier, a quiet zone, the menu), run again, and open **Compare layouts**.

## How it works in 60 seconds

```mermaid
flowchart LR
  A[Layout<br/>room · furniture · counters] --> S
  B[Personas<br/>who · when · what · how picky] --> S
  C[Menu of the day<br/>dishes · prices · diets] --> S
  S[Simulate one day<br/>minute by minute] -->|repeat 20×| K[KPIs with<br/>95 % confidence]
  S --> R[Replay of one day<br/>+ heatmaps]
```

- **Time** runs in one-minute steps from 08:00 to 14:30 (or 18:00).
- **Visitors** are generated at random from the personas: how many come, when, in which group, doing what.
- **Counters and cashiers** are queues; service times depend on the counter, the person and the cashier on duty.
- **Seats** are chosen by a score: right size, power or whiteboard if needed, quiet enough, preferred area. Parties too big for one table push touching small tables together or pull up chairs.
- **Sound** spreads through the room every minute; people leave if it stays above their limit for too long.
- **The same day is simulated 20 times** with different random numbers; results are averages with confidence intervals. Two layouts compared with the same settings get the same visitors, so differences come from the layout, not from luck.

Everything is explained in detail, including what is random and what is not, in the [technical documentation](docs/TECHNICAL.md).

## Documentation

| Document | For whom | What's inside |
|---|---|---|
| [User guide](docs/USER_GUIDE.md) | everyone, no programming needed | what the app does, drawing a layout, running and replaying a day, reading the results, personas, menus |
| [Installation guide](docs/INSTALL.md) | anyone setting it up | prerequisites per OS, start options, developer setup, troubleshooting, updating screenshots |
| [Noise measurement](docs/NOISE_MEASUREMENT.md) | whoever measures in the Mensa | measuring the hall with a phone at lunch and calibrating the noise model with it |
| [Technical documentation](docs/TECHNICAL.md) | developers, data scientists, reviewers | architecture, every mechanic and formula, what is random, walkable floor and seating rules, validation status, performance, API, limitations, reviewer Q&A |

## Project structure

```
backend/
  app/            FastAPI app and the simulation (engine, acoustics, menus, validation, runner)
  app/data/       seed personas, cashier profiles, furniture presets, 4 sample layouts, 2 menu weeks
  scripts/        build_samples.py (regenerate samples), build_bht_personas.py (BHT Mensa visitors from the survey),
                  take_screenshots.py (README images)
  tests/          automated tests (pytest)
frontend/
  src/            React app: editor, live view, results, menu and persona editors, path finding
data/             the two anonymous surveys (BHT Mensa, TU hub) the visitor types are built from
analysis/         survey clustering helper (PCA + k-means), separate from the simulation; output/ holds the pictures
docs/             user guide, installation guide, technical documentation, screenshots
start.ps1 · start.sh   one-command setup and start
LICENSE         PolyForm Noncommercial 1.0.0 (credit required, no commercial use)
```

## Survey analysis

`analysis/survey_clusters.py` is a small helper, separate from the simulation, that looks for groups of similar respondents: in each survey on its own (all questions) and in both surveys together (only the questions both ask: group size, time per activity, arrival time, seat search, where people like to sit). Answers become numbers, PCA draws them in two dimensions and k-means finds the groups (the number of groups with the best silhouette score). The report explains each picture: variance per component, the loadings that make up PC1 and PC2, the elbow curve with silhouette scores, and what sets each group apart.

```bash
pip install -r analysis/requirements.txt
python analysis/survey_clusters.py      # pictures and report.md in analysis/output/
```

With about 20 answers per survey, the groups are a way to look at the answers, not proof.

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

- The model is **verified** by automated tests but **not yet calibrated** against counts from the real Mensas. Persona numbers, service times and noise levels are informed estimates. Use it to **compare options under the same assumptions**; absolute numbers will improve with door-count and till data. The visitor types now come from two student surveys (22 BHT Mensa and 20 TU hub answers); visitor numbers and noise tolerance are still assumptions.
- Walking time between counters doesn't delay anyone in the simulation (it is shown in the replay only), and queues don't physically block aisles.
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

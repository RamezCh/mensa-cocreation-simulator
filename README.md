# TU Berlin / BHT Mensa Co-Creation Space & Acoustic Layout Simulator

An interactive 2D floor-plan editor with a Monte Carlo simulation of visitors, queues and noise, and a **live view** that shows the simulated people moving through the Mensa minute by minute. Use it to test how a university Mensa could work as a multi-purpose co-creation space. It ships with **layouts of the BHT Mensa and the TU Mensa traced from their floor plans** (counters and furniture estimated) plus two concept layouts.

Every visitor follows the real journey: **tray → food queue → cashier → cutlery & napkins → find a seat → eat / study / talk → return the tray → exit**. Hot food starts at 11:00; before that, the Mensa sells croissants, pastries and coffee. Visitors are Bachelor and Master students, PhDs, staff, professors and external guests.

*Built in a 2-day hackathon.*

- **Installing it?** Follow the **[Installation & setup guide](docs/INSTALL.md)**: prerequisites per OS, one-command start, developer setup and troubleshooting.
- **Not technical?** Start with the **[User guide](docs/USER_GUIDE.md)**: what the app does, how to build a layout, run a simulation and read the results.
- **Developer / data scientist?** See the **[Technical documentation](docs/TECHNICAL.md)** for the architecture, the model equations, schemas, API, data sources and assumptions.

![stack](https://img.shields.io/badge/backend-FastAPI%20%2B%20NumPy%2FSciPy-0f6fde) ![stack](https://img.shields.io/badge/frontend-React%20%2B%20Vite%20%2B%20TypeScript-0f6fde)

## Screenshots

| | |
|---|---|
| ![Live view: one dot per person, borrowed chairs in orange, cashiers on duty](docs/screenshots/live_view.png) | ![Live view with the traffic + noise heatmap](docs/screenshots/live_heatmap.png) |
| **Live view** at the 12:30 lunch peak (BHT Mensa) | **Traffic + noise** heatmap during the replay |
| ![Results: where people walk](docs/screenshots/results_traffic.png) | ![Design: the BHT Mensa layout in the editor](docs/screenshots/design.png) |
| **Results**: where people walk, averaged over all simulated days | **Design**: the layout editor |

## Quick start

> Full step-by-step instructions and troubleshooting are in [docs/INSTALL.md](docs/INSTALL.md).

**Requirements:** Python ≥ 3.10 and Node.js ≥ 18 (Node is only needed to build the frontend once).

### Windows (PowerShell)

```powershell
cd tu-mensa-traffic-simulation
powershell -ExecutionPolicy Bypass -File .\start.ps1
```

### macOS / Linux

```bash
cd tu-mensa-traffic-simulation
bash start.sh
```

Then open **http://127.0.0.1:8000**. The first start creates `backend/.venv`, installs the Python packages, builds the frontend into `frontend/dist`, and starts one server that hosts both the API and the UI.

**After `git pull`, just run the script again.** It notices on its own when the frontend code or `requirements.txt` changed since your last start and rebuilds / reinstalls only then (`frontend/dist` is not in git, so an old build would otherwise keep showing the old version). `-Rebuild` / `--rebuild` forces a rebuild anyway.

**Still looks different from someone else's copy?** Layouts, personas and cashier profiles you saved in the app live in `backend/storage/` (not in git) and are used instead of the shipped samples with the same name. The script prints a note when that's the case. Start with `-Fresh` (PowerShell) or `--fresh` (bash) to move your saved files into a `backend/storage-backup-<date>` folder and use the shipped versions; nothing is deleted. In the app, **Reset to seed** in the Personas tab does the same for personas only.

Four sample layouts load on first launch: the approximate **BHT Mensa** and **TU Mensa** layouts, plus the two concept layouts (baseline grid vs zoned hub). To compare the concept pair, go to **Design**, press **Run simulation**, switch to the other sample and run again, then open **Compare**.

### Development mode (hot reload)

Use two terminals:

```bash
# terminal 1 – API on :8000
cd backend
python -m venv .venv && source .venv/bin/activate      # Windows: .venv\Scripts\activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000

# terminal 2 – UI on :5173 (proxies /api to :8000)
cd frontend
npm install
npm run dev
```

Interactive API docs (Swagger) are at http://127.0.0.1:8000/docs.

### Tests

```bash
cd backend && python -m pytest -q
```

The tests cover geometry, collision, daisy-chain power, egress blocking, distance decay and barrier attenuation, determinism and people conservation in the engine, the zoning effect, the visitor journey order, croissants before / hot food after 11:00, the live-view recording, and an API round-trip.

> **OneDrive note:** this folder sits inside OneDrive. `frontend/node_modules` (~70 MB) and `backend/.venv` can make syncing slow. Consider excluding them from sync, or keep the project in a folder OneDrive doesn't sync.

---

## What you can model

- **The room**: any shape, entry doors, stairs (entrance / exit), elevators, columns, power outlets, windows and decorative floor zones (drawing only).
- **The service**: tray carts, food lines (interchangeable lines share an offering), cashier lanes (with salad / dessert side stations), cutlery & napkins, a croissant & pastry counter for the morning, self-service stations (coffee, cake, dessert, yoghurt, fruit, salad, soup, water refill), the tray / dish return.
- **The furniture**: tables of every shape (square 6-seaters, round, 2-seaters, long tables), sofas, armchairs, acoustic dividers, phone pods, custom furniture with time-based modes.
- **Chairs**: every table shows its chairs; bigger groups pull chairs over from nearby tables when no table is big enough.
- **Staff & speeds**: cashier profiles that differ in speed, drawn per day; self-service food counters where plate size and speed set the pace; personas with their own walking speed.
- **Real menus**: the current studierendenWERK menus for BHT and TU (imported from the Mensa website, built-in sample week included) decide what each counter serves. Every visitor picks a dish by diet (vegan, vegetarian, halal / kosher, no pork, anything), budget and taste; friends split up to buy at different counters and meet again at their table; people who find nothing leave, buy a snack or just come along. Results per dish, counter and diet.
- **Card payment**: every visitor has a card balance; two top-up machines (banknotes only) after the cashiers where people queue before buying, or after being sent back from the cashier.
- **Not everyone buys or returns something**: people who only study or read leave directly, some bring their own lunch, and half of the snack buyers have nothing to return.
- **Realistic movement**: people walk along paths around furniture, queue in single straight lines (beside the cashier lanes, along the tray return), never overlap, and spread over the hall according to where they like to sit.
- **The people**: 10 editable personas (Bachelor, Master, PhD, staff, professor, external, coffee break) with arrival times, group sizes, activities, noise tolerance, food choices and queue patience, saved on the server and as named sets.
- **Conditions**: sound-absorbing ceiling panels, opening hours (to 14:30 or 18:00), visitor volume.
- **Live view / replay**: play one simulated day on the floor plan, from real time up to 15 minutes per second, or jump to any time: one dot per person coloured by journey step or persona, a traffic heatmap (last 15 minutes), a live noise map, or both combined, tables coloured by how loud it is, a live headcount per step.
- **Results**: occupancy, traffic heatmap (where people walk and queue), noise map, traffic + noise combined, early exits, queues and waits, balking, time-series charts, and a side-by-side scorecard of saved runs.

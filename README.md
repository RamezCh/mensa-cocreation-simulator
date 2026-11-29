# TU Berlin / BHT Mensa Co-Creation Space & Acoustic Layout Simulator

An interactive 2D floor-plan editor with a Monte Carlo simulation of visitors, queues, noise and daylight. Use it to test how a university Mensa could work as a multi-purpose co-creation space. It ships with **approximate layouts of the BHT Mensa and the TU Mensa Hardenbergstraße** (based on first-hand descriptions and public photos; dimensions estimated) plus two concept layouts.

*Built in a 2-day hackathon.*

- **Installing it?** Follow the **[Installation & setup guide](docs/INSTALL.md)**: prerequisites per OS, one-command start, developer setup and troubleshooting.
- **Not technical?** Start with the **[User guide](docs/USER_GUIDE.md)**: what the app does, how to build a layout, run a simulation and read the results.
- **Developer / data scientist?** See the **[Technical documentation](docs/TECHNICAL.md)** for the architecture, the model equations, schemas, API, data sources and assumptions.

![stack](https://img.shields.io/badge/backend-FastAPI%20%2B%20NumPy%2FSciPy-0f6fde) ![stack](https://img.shields.io/badge/frontend-React%20%2B%20Vite%20%2B%20TypeScript-0f6fde)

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

Then open **http://127.0.0.1:8000**. The first start creates `backend/.venv`, installs the Python packages, builds the frontend into `frontend/dist`, and starts one server that hosts both the API and the UI. Later starts skip the build. Add `-Rebuild` (PowerShell) or `--rebuild` (bash) after you change frontend code.

Four sample layouts load on first launch: the approximate **BHT Mensa** and **TU Mensa** layouts, plus the two concept layouts (baseline grid vs zoned hub). To compare the concept pair, go to **Design**, press **Run 20 seeds**, switch to the other sample and run again, then open **Compare**.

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

The tests cover geometry, collision, daisy-chain power, egress blocking, distance decay and barrier attenuation, determinism and people conservation in the engine, the zoning effect, and an API round-trip.

> **OneDrive note:** this folder sits inside OneDrive. `frontend/node_modules` (~70 MB) and `backend/.venv` can make syncing slow. Consider excluding them from sync, or keep the project in a folder OneDrive doesn't sync.

---

## What you can model

- **The room**: any shape, windows (glass transmittance), entry doors, stairs (entrance / exit), elevators, columns, power outlets, ceiling lights, decorative floor zones, compass orientation.
- **The service**: food lines (interchangeable lines share an offering), cashier lanes (with salad / dessert side stations), self-service stations (yoghurt, cake, dessert, coffee, fruit, salad, soup, water refill), tray & cutlery carts, the tray / dish return.
- **The furniture**: tables of every shape (square 6-seaters, round, 2-seaters, long tables), sofas, armchairs, acoustic dividers, phone pods, custom furniture with time-based modes.
- **The people**: editable personas (arrival times, group sizes, activities, noise tolerance, light needs, food choices, queue patience), saved on the server and as named sets.
- **Conditions**: weather (sunny / partly cloudy / overcast / rainy), month (sun angle), ceiling baffles, opening hours (to 14:30 or 18:00), visitor volume.
- **Results**: occupancy, noise and early exits, light & glare, queues and waits, balking, time-series charts, and a side-by-side scorecard of saved runs.

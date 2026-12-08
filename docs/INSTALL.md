# Installation & setup guide

This guide gets the Mensa Co-Creation Simulator running on Windows, macOS or Linux. It takes about 10 minutes the first time, most of it downloads.

- Using the app: see [USER_GUIDE.md](USER_GUIDE.md)
- How it works inside: see [TECHNICAL.md](TECHNICAL.md)

---

## 1. What you need

| Software | Version | Why | Check with |
|---|---|---|---|
| **Python** | 3.10 or newer | runs the simulation server | `python --version` (Windows) / `python3 --version` |
| **Node.js** (includes npm) | 18 or newer | builds the web interface **once** | `node --version` and `npm --version` |
| **Git** (optional) | any | to clone the repository | `git --version` |
| A modern browser | Chrome, Edge, Firefox, Safari | to use the app | – |

About 400 MB of free disk space is needed for the Python packages and `node_modules`.

### Installing the prerequisites

**Windows**
1. Python: download from <https://www.python.org/downloads/>. In the installer, **tick "Add python.exe to PATH"**. Alternatively, in a terminal: `winget install Python.Python.3.12`.
2. Node.js: download the LTS version from <https://nodejs.org/>, or run `winget install OpenJS.NodeJS.LTS`.
3. Close and reopen PowerShell so the new commands are found.

**macOS**
```bash
brew install python@3.12 node      # with Homebrew (https://brew.sh)
```

**Linux (Debian/Ubuntu)**
```bash
sudo apt update
sudo apt install python3 python3-venv python3-pip nodejs npm
# if your distro's Node is older than 18, install it from https://nodejs.org or via nvm
```

---

## 2. Get the code

Either clone the repository:
```bash
git clone https://github.com/<your-user>/mensa-cocreation-simulator.git
cd mensa-cocreation-simulator
```
or download the ZIP from GitHub (green **Code** button, then **Download ZIP**), unzip it, and open a terminal in that folder.

---

## 3. Start it (the easy way)

### Windows (PowerShell)
```powershell
powershell -ExecutionPolicy Bypass -File .\start.ps1
```

### macOS / Linux
```bash
bash start.sh
```

On the **first** start the script:
1. creates a private Python environment in `backend/.venv`,
2. installs the Python packages from `backend/requirements.txt`,
3. installs the web packages and builds the interface into `frontend/dist`,
4. starts the server.

When you see `Open http://127.0.0.1:8000`, open that address in your browser. Press **Ctrl + C** in the terminal to stop the server.

Later starts take a few seconds: steps 1–3 run again only when they are needed. The script remembers a fingerprint of `backend/requirements.txt` and of the frontend code, so after a `git pull` it reinstalls the Python packages or rebuilds the interface automatically when those changed.

**Options**

| Situation | Windows | macOS / Linux |
|---|---|---|
| Force a frontend rebuild (normally automatic) | `.\start.ps1 -Rebuild` | `bash start.sh --rebuild` |
| Use the shipped sample layouts / personas / cashiers instead of your saved copies (yours are moved to `backend/storage-backup-<date>`, not deleted) | `.\start.ps1 -Fresh` | `bash start.sh --fresh` |
| Port 8000 is taken | `.\start.ps1 -Port 8080` | `bash start.sh 8080` |

---

## 4. Manual setup (for developers)

Use two terminals; the interface reloads instantly when you edit code.

```bash
# Terminal 1 – simulation API on http://127.0.0.1:8000
cd backend
python -m venv .venv
# Windows:  .venv\Scripts\activate      macOS/Linux:  source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

```bash
# Terminal 2 – web interface with hot reload on http://localhost:5173
cd frontend
npm install
npm run dev
```

Open **http://localhost:5173**. The dev server forwards all `/api` calls to port 8000. The interactive API documentation (Swagger) is at **http://127.0.0.1:8000/docs**.

**Run the tests**
```bash
cd backend
python -m pytest -q          # (with the venv activated)
```

**Regenerate the sample layouts, presets and room templates** after editing `backend/scripts/build_samples.py`:
```bash
cd backend
python scripts/build_samples.py
```

**Production build of the interface only:** `cd frontend && npm run build`. The output goes to `frontend/dist`, which the Python server serves automatically.

---

## 5. Where your data is stored

Everything you create lives in **`backend/storage/`**:

```
backend/storage/
  layouts/        your saved layouts (JSON)
  personas.json   the active personas
  persona_sets/   named persona sets
  runs/           every simulation run: results, layout + persona snapshot, telemetry
```

- **Back up** your work by copying that folder.
- **Start fresh** by stopping the server and deleting or renaming that folder. The samples and seed personas come back.
- The folder is listed in `.gitignore`, so your local runs are never pushed to GitHub by accident.
- Custom furniture presets are kept in your browser (localStorage).

---

## 6. Troubleshooting

| Problem | Fix |
|---|---|
| `python` / `node` is "not recognized" | Reinstall and tick "Add to PATH" (Python), then **reopen** the terminal. On macOS/Linux use `python3`. |
| PowerShell: "running scripts is disabled on this system" | Use the exact command above (`-ExecutionPolicy Bypass`), or run once: `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`. |
| "Backend not reachable" banner in the browser | The server isn't running, or it runs on a different port. Start it and use the address printed in the terminal. |
| `address already in use` / port 8000 busy | Start on another port: `.\start.ps1 -Port 8080` or `bash start.sh 8080`. |
| The page looks old after an update | Start the script again (it rebuilds when the code changed) and hard-refresh the browser (Ctrl + F5). Still old: `-Rebuild` / `--rebuild`. |
| Your copy looks different from a teammate's on the same commit | Saved layouts, personas and cashier profiles in `backend/storage/` replace the shipped samples with the same name; the script prints a note about this. Start once with `-Fresh` / `--fresh`. Also check `git log -1` shows the same commit on both machines. |
| `git pull` says "refusing to merge unrelated histories" or shows odd conflicts | The repository history was rewritten once. Keep any local changes elsewhere, then run `git fetch origin` and `git reset --hard origin/main`. |
| `pip install` fails on **pyarrow** | It is optional. Remove the `pyarrow` line from `backend/requirements.txt`; telemetry is then saved as `.csv.gz` instead of Parquet. |
| `npm install` is very slow or fails inside OneDrive / Dropbox | Sync tools struggle with `node_modules`. Exclude the folder from syncing, or move the project to a folder like `C:\dev\`. |
| Behind a university/company proxy | Set `HTTPS_PROXY` (and `npm config set proxy …`) before installing, or install on a network without a proxy. |
| Linux: `ensurepip is not available` | `sudo apt install python3-venv`. |
| The simulation takes long | 20 seeds normally take 1–3 s. Lower the seed count, or choose "telemetry: none". |

---

## 7. Updating & uninstalling

- **Update:** `git pull` (or download the new ZIP), then start the script as usual; it rebuilds what changed. Your `backend/storage/` data is kept.
- **Uninstall:** delete the project folder. Nothing is installed system-wide apart from Python and Node themselves.

## 8. Updating the screenshots

The images in the README live in `docs/screenshots/`. A script recreates all of them from a fresh simulation, so they always match the current version:

1. Install the screenshot tool once (inside the backend's virtual environment, or any Python ≥ 3.10):

   ```bash
   pip install playwright
   python -m playwright install chromium
   ```

2. Start the app as usual (`start.ps1` / `start.sh`) and leave it running.
3. In a second terminal, from the project folder:

   ```bash
   python backend/scripts/take_screenshots.py
   ```

It runs a simulation of the BHT Mensa and the TU Mensa Cafeteria (about 30 seconds each) and saves `design.png`, `live_view.png`, `live_heatmap.png`, `results_traffic.png`, `food_results.png`, `menu.png`, `personas.png` and `tu_live_view.png`. Options: `--url` if the app runs on another address, `--out` for another folder. Then commit the images.

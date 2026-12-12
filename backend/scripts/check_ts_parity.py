"""Check that the shared geometry in the frontend matches the backend.

Some logic exists twice, so the editor can draw without asking the backend:
- seating styles and chair positions: app/engine/furniture.py and frontend/src/util.ts
- walking routes: NavRouter (app/engine/navigation.py) and PathFinder (frontend/src/movement.ts)

This script runs both on every shipped layout and compares them. Seating must match exactly.
Routes use the same grid, costs and smoothing, but scipy's Dijkstra and the frontend's A* can pick
different paths among equally short ones, so routes are compared by length.

Needs Node and the frontend's node_modules (npm install in frontend/). Run from backend/:
    python scripts/check_ts_parity.py
"""
import json
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np

BACKEND = Path(__file__).resolve().parents[1]
FRONTEND = BACKEND.parent / "frontend"
sys.path.insert(0, str(BACKEND))

from app.engine import NavRouter, chair_spots, nav_codes, nav_grid, seating_style  # noqa: E402
from app.schemas import Layout  # noqa: E402

ROUTE_LAYOUTS = ("tu_mensa", "tu_live_music", "bht_mensa")
ROUTE_TOLERANCE = 0.10      # largest allowed difference in route length (10 %)

NODE_CHECK = r"""
import { seatingStyle, chairSpots } from "./util.mjs";
import { makeNav, PathFinder, pathLength } from "./movement.mjs";
import fs from "fs";
const data = JSON.parse(fs.readFileSync("./cases.json"));
let styleBad = 0, spotBad = 0;
const examples = [];
for (const c of data.seats) {
  if (seatingStyle(c.item) !== c.style) { styleBad++; examples.push(`style of ${c.item.label}`); }
  if (c.n > 0) {
    const sp = chairSpots(c.item, c.n);
    const same = sp.length === c.spots.length && sp.every((p, i) => Math.hypot(p[0] - c.spots[i][0], p[1] - c.spots[i][1]) < 1e-6);
    if (!same) { spotBad++; examples.push(`chairs of ${c.item.label}`); }
  }
}
const routes = [];
for (const c of data.routes) {
  const f = new PathFinder(makeNav(c.nav));
  let worst = 0, identical = 0;
  for (const p of c.pairs) {
    const ts = f.path(p.a, p.b);
    worst = Math.max(worst, Math.abs(pathLength(ts) - p.len) / Math.max(0.5, p.len));
    if (ts.length === p.py.length && ts.every((q, i) => Math.hypot(q[0] - p.py[i][0], q[1] - p.py[i][1]) < 1e-6)) identical++;
  }
  routes.push({ lid: c.lid, n: c.pairs.length, identical, worst });
}
console.log(JSON.stringify({ items: data.seats.length, styleBad, spotBad, examples: examples.slice(0, 5), routes }));
"""


def main() -> int:
    seats = []
    for p in sorted((BACKEND / "app/data/layouts").glob("*.json")):
        lay = Layout(**json.loads(p.read_text(encoding="utf-8")))
        for it in lay.items:
            n = max([m.seat_capacity for m in it.modes] or [0])
            seats.append({"item": it.model_dump(mode="json"), "n": n, "style": seating_style(it),
                          "spots": [list(map(float, s)) for s in chair_spots(it, n)] if n > 0 else []})
    routes = []
    for lid in ROUTE_LAYOUTS:
        lay = Layout(**json.loads((BACKEND / f"app/data/layouts/{lid}.json").read_text(encoding="utf-8")))
        nav = nav_grid(lay)
        router, code = NavRouter(nav), nav_codes(nav)
        rng = np.random.default_rng(1)
        free = np.argwhere(code == 1)
        pairs = []
        for _ in range(150):
            a, b = free[rng.integers(len(free))], free[rng.integers(len(free))]
            A = [nav["x0"] + (a[1] + 0.3) * nav["cell"], nav["y0"] + (a[0] + 0.6) * nav["cell"]]
            B = [nav["x0"] + (b[1] + 0.7) * nav["cell"], nav["y0"] + (b[0] + 0.4) * nav["cell"]]
            pts = router.route(tuple(A), tuple(B))
            length = sum(float(np.hypot(q[0] - p[0], q[1] - p[1])) for p, q in zip(pts, pts[1:]))
            pairs.append({"a": A, "b": B, "py": [[float(v) for v in p] for p in pts], "len": length})
        routes.append({"lid": lid, "nav": nav, "pairs": pairs})

    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        for name in ("util", "movement"):
            subprocess.run(["npx", "esbuild", f"src/{name}.ts", "--format=esm", f"--outfile={tmp / (name + '.mjs')}",
                            "--log-level=warning"], cwd=FRONTEND, check=True, shell=sys.platform == "win32")
        (tmp / "cases.json").write_text(json.dumps({"seats": seats, "routes": routes}), encoding="utf-8")
        (tmp / "check.mjs").write_text(NODE_CHECK, encoding="utf-8")
        out = subprocess.run(["node", "check.mjs"], cwd=tmp, check=True, capture_output=True, text=True).stdout
    res = json.loads(out)

    ok = res["styleBad"] == 0 and res["spotBad"] == 0
    print(f"Seating: {res['items']} items, styles differ {res['styleBad']}, chair positions differ {res['spotBad']}")
    for e in res["examples"]:
        print("   ", e)
    for r in res["routes"]:
        good = r["worst"] <= ROUTE_TOLERANCE
        ok &= good
        print(f"Routes {r['lid']}: {r['identical']}/{r['n']} identical, largest length difference "
              f"{100 * r['worst']:.1f} %{'' if good else '  <-- too large'}")
    print("OK" if ok else "MISMATCH")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())

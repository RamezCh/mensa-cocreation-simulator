// Checks in every sample layout that nobody sits facing a wall: npm run check:seats
// A seat fails when a wall is less than 0.8 m in front of the person and there is no table or desk between.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "seats-")), "furniture.mjs");
await build({ entryPoints: [path.join(root, "frontend/src/live3d/furniture.ts")], bundle: true, format: "esm", outfile: out, logLevel: "error" });
const { seatAt, seatsOf, clearAhead } = await import(pathToFileURL(out).href);
const dir = path.join(root, "backend/app/data/layouts");
let bad = 0;
for (const file of fs.readdirSync(dir).filter((f) => f.endsWith(".json"))) {
  const { items, room } = JSON.parse(fs.readFileSync(path.join(dir, file), "utf8"));
  let n = 0;
  items.forEach((it, i) => {
    for (let b = 0; b < seatsOf(it); b++) {
      const s = seatAt(items, i, b, room);
      n++;
      if (s.play || s.surface != null) continue;
      const d = clearAhead(room, s.x, s.y, s.face);
      if (d < 0.8) { bad++; console.log(`  ${file}: ${it.label} at ${it.x_m}, ${it.y_m} faces a wall ${d.toFixed(2)} m away`); }
    }
  });
  if (n) console.log(`${file}: ${n} seats checked`);
}
console.log(bad ? `${bad} seats face a wall` : "OK: no seat faces a wall");
process.exit(bad ? 1 : 0);

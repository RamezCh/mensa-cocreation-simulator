import type { HeatLayer } from "../types";

/** A heat map layer drawn into a small canvas, one pixel per cell. */
export function heatCanvas(layer: HeatLayer): HTMLCanvasElement | null {
  const canvas = document.createElement("canvas");
  canvas.width = layer.nx;
  canvas.height = layer.ny;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const img = ctx.createImageData(layer.nx, layer.ny);
  const a = Math.round(255 * (layer.opacity ?? 0.72));
  for (let j = 0; j < layer.ny; j++)
    for (let i = 0; i < layer.nx; i++) {
      const v = layer.values[j]?.[i];
      if (v == null) continue;
      const c = layer.color(v);
      img.data.set([c[0], c[1], c[2], c.length > 3 ? Math.round(255 * (c as number[])[3]) : a], (j * layer.nx + i) * 4);
    }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

import { bandRange, NOISE_BANDS, rgbCss } from "../util";

/** The four noise bands, used by every noise map and table colouring. */
export function NoiseLegend({ title = "Noise", note }: { title?: string; note?: string }) {
  return (
    <div className="legend-block">
      <span className="legend-title">{title}</span>
      <div className="legend-bands">
        {NOISE_BANDS.map((b, i) => (
          <span key={b.label} className="legend-band" title={b.hint}>
            <i style={{ background: rgbCss(b.rgb) }} />
            <span><b>{b.label}</b> {bandRange(i)}</span>
          </span>
        ))}
      </div>
      {note && <span className="legend-note">{note}</span>}
    </div>
  );
}

/** A continuous colour ramp with words at both ends. */
export function RampLegend({ title, low, high, colors, note }: { title: string; low: string; high: string; colors: string[]; note?: string }) {
  return (
    <div className="legend-block">
      <span className="legend-title">{title}</span>
      <span className="legend-ramp">
        <span>{low}</span>
        <span className="legend-ramp-bar" style={{ background: `linear-gradient(90deg, ${colors.join(", ")})` }} />
        <span>{high}</span>
      </span>
      {note && <span className="legend-note">{note}</span>}
    </div>
  );
}

/** A single symbol with its meaning. */
export function SymbolLegend({ swatch, children }: { swatch: React.ReactNode; children: React.ReactNode }) {
  return <span className="legend-symbol">{swatch}<span>{children}</span></span>;
}

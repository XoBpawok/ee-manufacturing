// Shared bits of the market card charts (hand-drawn SVG, like ProfitCurve.tsx).
// Palette checked with the dataviz validator (light surface, all checks pass):
// ask line blue, deals green, deal VWAP magenta (also dashed — identity is never color alone).

export const W = 600;
export const BLUE = "#1677ff";
export const GREEN = "#389e0d";
export const GREEN_LIGHT = "#95de64";
export const MAGENTA = "#c41d7f";
export const GREY = "rgba(0,0,0,0.45)";
export const GRID = "rgba(0,0,0,0.08)";
export const INK = "rgba(0,0,0,0.88)";

/** Short local date ("7 груд."). */
export function shortDate(t: number, locale: string): string {
  return new Date(t).toLocaleDateString(locale, { day: "numeric", month: "short" });
}

/** Local date and time for tooltips. */
export function dateTime(t: number, locale: string): string {
  return new Date(t).toLocaleString(locale, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

/** A label box that stays inside [left, right] of the chart; flips below the point near the top. */
export function TipBox({
  x,
  y,
  lines,
  left,
  right,
}: {
  x: number;
  y: number;
  lines: string[];
  left: number;
  right: number;
}) {
  const boxW = Math.max(...lines.map((l) => l.length)) * 6 + 16;
  const boxH = 8 + lines.length * 13;
  const bx = Math.min(Math.max(x - boxW / 2, left), right - boxW);
  const by = y - boxH - 10 < 2 ? y + 10 : y - boxH - 10;
  return (
    <g pointerEvents="none">
      <rect x={bx} y={by} width={boxW} height={boxH} rx={4} fill="#fff" stroke="rgba(0,0,0,0.15)" />
      {lines.map((l, i) => (
        <text
          key={i}
          x={bx + 8}
          y={by + 15 + i * 13}
          fontSize={i === 0 ? 11 : 10}
          fill={INK}
          fontWeight={i === 0 ? 600 : 400}
        >
          {l}
        </text>
      ))}
    </g>
  );
}

/** One legend entry: a mark swatch + text. */
export function LegendItem({ swatch, label }: { swatch: React.ReactNode; label: string }) {
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 12, color: GREY }}>
      <svg width={18} height={10} aria-hidden>
        {swatch}
      </svg>
      {label}
    </span>
  );
}

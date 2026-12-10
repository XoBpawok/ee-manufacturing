import { useState } from "react";
import { formatQuantity } from "../../domain/format";
import { GREY, TipBox, W } from "./chartKit";

const CELL_H = 22;
const M = { l: 44, r: 12, t: 18, b: 4 };
const H = M.t + 7 * CELL_H + M.b;
const SLOTS = ["00–06", "06–12", "12–18", "18–24"];

interface Props {
  /** 7 rows (Monday..Sunday) × 4 local 6-hour slots: average units sold. */
  slots: number[][];
  /** Localized short weekday names, Monday first. */
  weekdays: string[];
  labels: { units: string };
}

/** When the item sells: one green hue, light → dark by average units per slot. */
export function WeekSlotsHeatmap({ slots, weekdays, labels }: Props) {
  const [hover, setHover] = useState<[number, number] | null>(null);
  const max = Math.max(0, ...slots.flat());
  const cellW = (W - M.l - M.r) / 4;
  // Sequential single hue: green at rising opacity over the light surface.
  const fill = (v: number) =>
    v <= 0 || max <= 0
      ? "var(--ec-cell-empty)"
      : `color-mix(in srgb, var(--ec-green) ${Math.round((0.12 + 0.88 * (v / max)) * 100)}%, transparent)`;

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      width="100%"
      role="img"
      aria-label={labels.units}
      style={{ maxWidth: W, userSelect: "none" }}
    >
      {SLOTS.map((s, j) => (
        <text key={s} x={M.l + cellW * j + cellW / 2} y={12} fontSize={10} fill={GREY} textAnchor="middle">
          {s}
        </text>
      ))}
      {slots.map((row, d) => (
        <g key={d}>
          <text x={M.l - 6} y={M.t + CELL_H * d + CELL_H / 2 + 4} fontSize={10} fill={GREY} textAnchor="end">
            {weekdays[d]}
          </text>
          {row.map((v, j) => (
            <rect
              key={j}
              x={M.l + cellW * j + 1}
              y={M.t + CELL_H * d + 1}
              width={cellW - 2}
              height={CELL_H - 2}
              rx={3}
              fill={fill(v)}
              onMouseEnter={() => setHover([d, j])}
              onMouseLeave={() => setHover(null)}
            />
          ))}
        </g>
      ))}
      {hover && (
        <TipBox
          x={M.l + cellW * hover[1] + cellW / 2}
          y={M.t + CELL_H * hover[0]}
          left={M.l}
          right={W - M.r}
          lines={[
            `${weekdays[hover[0]]} ${SLOTS[hover[1]]}`,
            `≈ ${formatQuantity(slots[hover[0]][hover[1]])} ${labels.units}`,
          ]}
        />
      )}
    </svg>
  );
}

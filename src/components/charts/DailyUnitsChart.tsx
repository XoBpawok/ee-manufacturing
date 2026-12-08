import { useState } from "react";
import type { DayUnits } from "../../domain/marketHistory";
import { formatQuantity } from "../../domain/format";
import { GREEN, GREEN_LIGHT, GREY, GRID, TipBox, W, shortDate } from "./chartKit";

const H = 140;
const M = { l: 40, r: 12, t: 10, b: 22 };

interface Props {
  days: DayUnits[];
  locale: string;
  labels: { confirmed: string; probable: string; units: string };
}

/** Units sold per day: confirmed (solid) stacked under probable (light), 2px gap between. */
export function DailyUnitsChart({ days, locale, labels }: Props) {
  const [hover, setHover] = useState<number | null>(null);
  if (days.length === 0) return null;
  const max = Math.max(1, ...days.map((d) => d.confirmed + d.probable));
  const slot = (W - M.l - M.r) / days.length;
  const barW = Math.max(2, Math.min(28, slot - 2));
  const h = (v: number) => (v / max) * (H - M.t - M.b);
  const base = H - M.b;
  const step = Math.ceil(days.length / 6);
  const hd = hover != null ? days[hover] : null;

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      width="100%"
      role="img"
      aria-label={labels.units}
      style={{ maxWidth: W, userSelect: "none" }}
    >
      <line x1={M.l} x2={W - M.r} y1={base} y2={base} stroke={GRID} />
      <line x1={M.l} x2={W - M.r} y1={M.t} y2={M.t} stroke={GRID} />
      <text x={M.l - 6} y={M.t + 4} fontSize={10} fill={GREY} textAnchor="end">
        {formatQuantity(max)}
      </text>
      <text x={M.l - 6} y={base + 4} fontSize={10} fill={GREY} textAnchor="end">
        0
      </text>
      {days.map((d, i) => {
        const cx = M.l + slot * i + slot / 2;
        const hc = h(d.confirmed);
        const hp = h(d.probable);
        return (
          <g key={d.day} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
            {/* hit target: the whole column */}
            <rect x={M.l + slot * i} y={M.t} width={slot} height={base - M.t} fill="transparent" />
            {hc > 0 && (
              <rect x={cx - barW / 2} y={base - hc} width={barW} height={hc} rx={Math.min(2, barW / 4)} fill={GREEN} />
            )}
            {hp > 0 && (
              <rect
                x={cx - barW / 2}
                y={base - hc - (hc > 0 ? 2 : 0) - hp}
                width={barW}
                height={hp}
                rx={Math.min(2, barW / 4)}
                fill={GREEN_LIGHT}
              />
            )}
            {i % step === 0 && (
              <text x={cx} y={H - 6} fontSize={10} fill={GREY} textAnchor="middle">
                {shortDate(d.day, locale)}
              </text>
            )}
          </g>
        );
      })}
      {hd && (
        <TipBox
          x={M.l + slot * hover! + slot / 2}
          y={base - h(hd.confirmed + hd.probable)}
          left={M.l}
          right={W - M.r}
          lines={[
            shortDate(hd.day, locale),
            `${labels.confirmed}: ${formatQuantity(hd.confirmed)} ${labels.units}`,
            `${labels.probable}: ${formatQuantity(hd.probable)} ${labels.units}`,
          ]}
        />
      )}
    </svg>
  );
}

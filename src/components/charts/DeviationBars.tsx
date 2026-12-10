import { useState } from "react";
import type { Bucket } from "../../domain/plexSeasonality";
import { BLUE, GREY, GRID, TipBox } from "./chartKit";
import { ORANGE } from "./PlexTrendChart";

const H = 150;
const M = { l: 40, r: 8, t: 10, b: 22 };

interface Props {
  buckets: Bucket[];
  /** Axis label of a bucket. */
  label: (key: number) => string;
  /** Tooltip sample line ("3 роки", "5 днів"). */
  samples: (n: number) => string;
  noData: string;
  /** Show every k-th axis label (day of month: 31 bars). */
  labelEvery?: number;
  /** viewBox width: about the width it is shown at, so text keeps its size. */
  width?: number;
}

const pct = (v: number) => `${v > 0 ? "+" : ""}${(v * 100).toFixed(1)}%`;

/**
 * Mean deviation from the trailing mean per bucket, around a zero line: below = cheaper (blue), above = dearer
 * (orange). A bucket without enough data is an empty dashed outline.
 */
export function DeviationBars({ buckets, label, samples, noData, labelEvery = 1, width: W = 600 }: Props) {
  const [hover, setHover] = useState<number | null>(null);
  const vals = buckets.map((b) => b.meanDev).filter((v): v is number => v != null);
  const m = Math.max(0.01, ...vals.map(Math.abs)) * 1.15;
  const y = (v: number) => M.t + ((m - v) / (2 * m)) * (H - M.t - M.b);
  const slot = (W - M.l - M.r) / buckets.length;
  const bw = Math.max(2, slot - 2);
  const x0 = (i: number) => M.l + i * slot + (slot - bw) / 2;
  const zero = y(0);
  const h = hover != null ? buckets[hover] : null;
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      width="100%"
      role="img"
      style={{ maxWidth: W, display: "block", userSelect: "none" }}
    >
      {[m / 1.15, 0, -m / 1.15].map((v) => (
        <g key={v}>
          <line x1={M.l} x2={W - M.r} y1={y(v)} y2={y(v)} stroke={v === 0 ? GREY : GRID} />
          <text x={M.l - 6} y={y(v) + 4} fontSize={10} fill={GREY} textAnchor="end">
            {v === 0 ? "0" : pct(v)}
          </text>
        </g>
      ))}
      {buckets.map((b, i) => {
        const v = b.meanDev;
        const top = v == null ? y(m / 2.3) : Math.min(y(v), zero);
        const height = v == null ? zero - y(m / 2.3) : Math.max(1, Math.abs(y(v) - zero));
        return (
          <g key={b.key} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
            <rect x={M.l + i * slot} y={M.t} width={slot} height={H - M.t - M.b} fill="transparent" />
            {v == null ? (
              <rect
                x={x0(i)}
                y={top}
                width={bw}
                height={height}
                fill="none"
                stroke={GREY}
                strokeDasharray="3 2"
                rx={2}
              />
            ) : (
              <rect x={x0(i)} y={top} width={bw} height={height} fill={v < 0 ? BLUE : ORANGE} rx={2} />
            )}
            {i % labelEvery === 0 && (
              <text x={x0(i) + bw / 2} y={H - 6} fontSize={10} fill={GREY} textAnchor="middle">
                {label(b.key)}
              </text>
            )}
          </g>
        );
      })}
      {h && hover != null && (
        <TipBox
          x={x0(hover) + bw / 2}
          y={h.meanDev == null ? zero : y(h.meanDev)}
          lines={[label(h.key), h.meanDev == null ? noData : pct(h.meanDev), samples(h.n)]}
          left={M.l}
          right={W - M.r}
        />
      )}
    </svg>
  );
}

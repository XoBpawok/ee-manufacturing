import { useRef, useState, type MouseEvent } from "react";
import type { PricePoint } from "../../domain/plexTypes";
import { formatISK } from "../../domain/format";
import { formatISKShort } from "../../domain/shortNumber";
import { BLUE, GREY, GRID, INK, LegendItem, TipBox, shortDate } from "./chartKit";

const H_PER_W = 0.34;
const M = { l: 48, r: 12, t: 12, b: 24 };
/** Fourth series hue (validated with chartKit's blue / magenta / green, light surface). */
export const ORANGE = "#d46b08";

export interface TrendLine {
  key: string;
  label: string;
  /** Aligned with `series`. */
  values: (number | null)[];
  color: string;
  dash?: string;
}

interface Props {
  /** Daily series (weekly history spread to days, then our daily asks). */
  series: PricePoint[];
  /** First point of our own ticks: drawn bolder, with a vertical line. null = none. */
  seam: number | null;
  lines: TrendLine[];
  band: { upper: (number | null)[]; lower: (number | null)[] } | null;
  trendLine: PricePoint[] | null;
  from: number;
  log: boolean;
  locale: string;
  labels: { price: string; ours: string; band: string; trend: string };
  /** viewBox width: about the width it is shown at, so text keeps its size (1000 on desktop, ~600 on a phone). */
  width?: number;
}

type Hover = { x: number; y: number; lines: string[] };

/** Price, moving averages, Bollinger band, log-linear trend; one y-axis (linear or log). */
export function PlexTrendChart({
  series,
  seam,
  lines,
  band,
  trendLine,
  from,
  log,
  locale,
  labels,
  width: W = 1000,
}: Props) {
  const H = Math.round(Math.max(260, W * H_PER_W));
  const svgRef = useRef<SVGSVGElement>(null);
  const [hover, setHover] = useState<Hover | null>(null);
  const start = series.findIndex((p) => p.t >= from);
  if (start < 0 || series.length - start < 2) return null;
  const idx = Array.from({ length: series.length - start }, (_, i) => start + i);
  const to = series[series.length - 1].t;

  const vals: number[] = [];
  for (const i of idx) {
    vals.push(series[i].price);
    for (const l of lines) if (l.values[i] != null) vals.push(l.values[i]!);
    if (band?.upper[i] != null) vals.push(band.upper[i]!);
    if (band?.lower[i] != null && band.lower[i]! > 0) vals.push(band.lower[i]!);
  }
  for (const p of trendLine ?? []) if (p.t >= from) vals.push(p.price);
  const f = (v: number) => (log ? Math.log(Math.max(v, 1)) : v);
  let yMin = Math.min(...vals.map(f));
  let yMax = Math.max(...vals.map(f));
  const pad = (yMax - yMin) * 0.06 || Math.abs(yMax) * 0.05 || 1;
  yMin = log ? yMin - pad : Math.max(0, yMin - pad);
  yMax += pad;

  const x = (t: number) => M.l + ((t - from) / (to - from || 1)) * (W - M.l - M.r);
  const y = (v: number) => H - M.b - ((f(v) - yMin) / (yMax - yMin || 1)) * (H - M.t - M.b);
  const clampY = (v: number) => Math.min(H - M.b, Math.max(M.t, y(v)));

  const path = (get: (i: number) => number | null, only?: (i: number) => boolean) => {
    let d = "";
    let open = false;
    for (const i of idx) {
      const v = get(i);
      if (v == null || v <= 0 || (only && !only(i))) {
        open = false;
        continue;
      }
      d += `${open ? "L" : "M"}${x(series[i].t).toFixed(1)},${clampY(v).toFixed(1)} `;
      open = true;
    }
    return d;
  };

  let bandPath = "";
  if (band) {
    const top = idx.filter((i) => band.upper[i] != null && band.lower[i] != null);
    if (top.length > 1) {
      bandPath =
        top
          .map((i, k) => `${k ? "L" : "M"}${x(series[i].t).toFixed(1)},${clampY(band.upper[i]!).toFixed(1)}`)
          .join(" ") +
        " " +
        [...top]
          .reverse()
          .map((i) => `L${x(series[i].t).toFixed(1)},${clampY(Math.max(band.lower[i]!, 1)).toFixed(1)}`)
          .join(" ") +
        " Z";
    }
  }

  const trendD = (trendLine ?? [])
    .filter((p) => p.t >= from)
    .map((p, k) => `${k ? "L" : "M"}${x(p.t).toFixed(1)},${clampY(p.price).toFixed(1)}`)
    .join(" ");

  const onMove = (e: MouseEvent<SVGSVGElement>) => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return;
    const vx = ((e.clientX - rect.left) / rect.width) * W;
    if (vx < M.l || vx > W - M.r) return setHover(null);
    const t = from + ((vx - M.l) / (W - M.l - M.r)) * (to - from);
    let best = idx[0];
    for (const i of idx) if (Math.abs(series[i].t - t) < Math.abs(series[best].t - t)) best = i;
    const p = series[best];
    setHover({
      x: x(p.t),
      y: y(p.price),
      lines: [
        `${shortDate(p.t, locale)} ${new Date(p.t).getUTCFullYear()}`,
        `${seam != null && p.t >= seam ? labels.ours : labels.price}: ${formatISK(p.price)}`,
        ...lines.filter((l) => l.values[best] != null).map((l) => `${l.label}: ${formatISK(l.values[best]!)}`),
      ],
    });
  };

  const ticks = [0, 0.5, 1].map((k) => {
    const fv = yMin + k * (yMax - yMin);
    return log ? Math.exp(fv) : fv;
  });
  const ours = seam != null && seam >= from ? seam : null;
  return (
    <div>
      <svg
        ref={svgRef}
        viewBox={`0 0 ${W} ${H}`}
        width="100%"
        role="img"
        aria-label={labels.price}
        style={{ maxWidth: W, userSelect: "none", cursor: "crosshair", display: "block" }}
        onMouseMove={onMove}
        onMouseLeave={() => setHover(null)}
      >
        <rect x={M.l} y={M.t} width={W - M.l - M.r} height={H - M.t - M.b} fill="transparent" />
        {ticks.map((v) => (
          <g key={v}>
            <line x1={M.l} x2={W - M.r} y1={y(v)} y2={y(v)} stroke={GRID} />
            <text x={M.l - 6} y={y(v) + 4} fontSize={10} fill={GREY} textAnchor="end">
              {formatISKShort(v)}
            </text>
          </g>
        ))}
        {bandPath && <path d={bandPath} fill={BLUE} fillOpacity={0.08} stroke="none" />}
        {trendD && (
          <path d={trendD} fill="none" stroke={INK} strokeOpacity={0.55} strokeWidth={1.5} strokeDasharray="2 4" />
        )}
        <path
          d={path(
            (i) => series[i].price,
            (i) => ours == null || series[i].t <= ours,
          )}
          fill="none"
          stroke={BLUE}
          strokeWidth={2}
        />
        {ours != null && (
          <>
            <path
              d={path(
                (i) => series[i].price,
                (i) => series[i].t >= ours,
              )}
              fill="none"
              stroke={BLUE}
              strokeWidth={3}
            />
            <line x1={x(ours)} x2={x(ours)} y1={M.t} y2={H - M.b} stroke={GREY} strokeDasharray="4 3" />
            <text x={x(ours) + 4} y={M.t + 10} fontSize={10} fill={GREY}>
              {labels.ours}
            </text>
          </>
        )}
        {lines.map((l) => (
          <path
            key={l.key}
            d={path((i) => l.values[i])}
            fill="none"
            stroke={l.color}
            strokeWidth={1.5}
            strokeDasharray={l.dash}
          />
        ))}
        {hover && (
          <>
            <line
              x1={hover.x}
              x2={hover.x}
              y1={M.t}
              y2={H - M.b}
              stroke={GREY}
              strokeOpacity={0.4}
              pointerEvents="none"
            />
            <circle cx={hover.x} cy={hover.y} r={4} fill={BLUE} stroke="#fff" strokeWidth={2} pointerEvents="none" />
            <TipBox x={hover.x} y={hover.y} lines={hover.lines} left={M.l} right={W - M.r} />
          </>
        )}
        <text x={M.l} y={H - 6} fontSize={10} fill={GREY}>
          {shortDate(from, locale)} {new Date(from).getUTCFullYear()}
        </text>
        <text x={W - M.r} y={H - 6} fontSize={10} fill={GREY} textAnchor="end">
          {shortDate(to, locale)} {new Date(to).getUTCFullYear()}
        </text>
      </svg>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 12, marginTop: 4 }}>
        <LegendItem swatch={<line x1={0} x2={18} y1={5} y2={5} stroke={BLUE} strokeWidth={2} />} label={labels.price} />
        {lines.map((l) => (
          <LegendItem
            key={l.key}
            swatch={<line x1={0} x2={18} y1={5} y2={5} stroke={l.color} strokeWidth={1.5} strokeDasharray={l.dash} />}
            label={l.label}
          />
        ))}
        {band && (
          <LegendItem swatch={<rect width={18} height={10} fill={BLUE} fillOpacity={0.15} />} label={labels.band} />
        )}
        {trendLine && (
          <LegendItem
            swatch={
              <line
                x1={0}
                x2={18}
                y1={5}
                y2={5}
                stroke={INK}
                strokeOpacity={0.55}
                strokeWidth={1.5}
                strokeDasharray="2 4"
              />
            }
            label={labels.trend}
          />
        )}
      </div>
    </div>
  );
}

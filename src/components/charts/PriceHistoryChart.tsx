import { useRef, useState, type MouseEvent } from "react";
import type { AskPoint } from "../../domain/marketHistory";
import type { SaleDeal } from "../../domain/sales";
import { formatISK, formatQuantity } from "../../domain/format";
import { formatISKShort } from "../../domain/shortNumber";
import { BLUE, GREEN, GREY, GRID, MAGENTA, TipBox, W, dateTime, shortDate } from "./chartKit";

const H = 220;
const M = { l: 44, r: 12, t: 12, b: 24 };

interface Props {
  /** Cheapest-ask steps over [from, to] (askSteps); price 0 = nothing on the market. */
  asks: AskPoint[];
  deals: SaleDeal[];
  /** Rolling 7-day VWAP sampled at `vwapAt`. */
  vwap: (number | null)[];
  vwapAt: number[];
  from: number;
  to: number;
  locale: string;
  labels: { ask: string; deal: string; probable: string; units: string; vwap: string; noMarket: string };
}

type Hover = { x: number; y: number; lines: string[] };

/** Cheapest order (step line), deals (dots sized by units; hollow = probable) and the deal VWAP. */
export function PriceHistoryChart({ asks, deals, vwap, vwapAt, from, to, locale, labels }: Props) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [hover, setHover] = useState<Hover | null>(null);

  const prices = [
    ...asks.filter((a) => a.price > 0).map((a) => a.price),
    ...deals.map((d) => d.price),
    ...vwap.filter((v): v is number => v != null),
  ];
  if (prices.length === 0) return null;
  let yMin = Math.min(...prices);
  let yMax = Math.max(...prices);
  const pad = (yMax - yMin) * 0.08 || yMax * 0.05 || 1;
  yMin = Math.max(0, yMin - pad);
  yMax += pad;

  const x = (t: number) => M.l + ((t - from) / (to - from || 1)) * (W - M.l - M.r);
  const y = (v: number) => H - M.b - ((v - yMin) / (yMax - yMin || 1)) * (H - M.t - M.b);

  // Step line, broken where nothing was on the market.
  const segments: string[] = [];
  let cur = "";
  asks.forEach((a, i) => {
    const xEnd = x(i + 1 < asks.length ? asks[i + 1].at : to);
    if (a.price <= 0) {
      if (cur) segments.push(cur);
      cur = "";
      return;
    }
    const yy = y(a.price).toFixed(1);
    cur += `${cur ? "L" : "M"}${x(a.at).toFixed(1)},${yy} L${xEnd.toFixed(1)},${yy} `;
  });
  if (cur) segments.push(cur);

  let vwapPath = "";
  vwap.forEach((v, i) => {
    if (v == null) return;
    const prevNull = i === 0 || vwap[i - 1] == null;
    vwapPath += `${prevNull ? "M" : "L"}${x(vwapAt[i]).toFixed(1)},${y(v).toFixed(1)} `;
  });

  const maxUnits = Math.max(1, ...deals.map((d) => d.units));
  const radius = (u: number) => 4 + 6 * Math.sqrt(u / maxUnits);

  // Hover: the nearest deal within reach, else the ask step under the mouse.
  const onMove = (e: MouseEvent<SVGSVGElement>) => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return;
    const vx = ((e.clientX - rect.left) / rect.width) * W;
    const vy = ((e.clientY - rect.top) / rect.height) * H;
    let best: SaleDeal | null = null;
    let bestD = 14 * 14;
    for (const d of deals) {
      const dd = (x(d.at) - vx) ** 2 + (y(d.price) - vy) ** 2;
      if (dd < bestD) {
        best = d;
        bestD = dd;
      }
    }
    if (best) {
      setHover({
        x: x(best.at),
        y: y(best.price),
        lines: [
          `${formatISK(best.price)} × ${formatQuantity(best.units)} ${labels.units}`,
          `${best.probable ? labels.probable : labels.deal} · ${dateTime(best.at, locale)}`,
        ],
      });
      return;
    }
    const step = [...asks].reverse().find((a) => x(a.at) <= vx);
    if (!step || vx < M.l || vx > W - M.r) return setHover(null);
    const t = from + ((vx - M.l) / (W - M.l - M.r)) * (to - from);
    const vi = vwapAt.findIndex((at) => at >= t);
    const v = vi >= 0 ? vwap[vi] : null;
    setHover({
      x: vx,
      y: step.price > 0 ? y(step.price) : H - M.b,
      lines: [
        dateTime(t, locale),
        step.price > 0
          ? `${labels.ask}: ${formatISK(step.price)} (${formatQuantity(step.volume)} ${labels.units})`
          : labels.noMarket,
        ...(v != null ? [`${labels.vwap}: ${formatISK(v)}`] : []),
      ],
    });
  };

  const ticks = [yMin, (yMin + yMax) / 2, yMax];
  return (
    <svg
      ref={svgRef}
      viewBox={`0 0 ${W} ${H}`}
      width="100%"
      role="img"
      aria-label={labels.ask}
      style={{ maxWidth: W, userSelect: "none", cursor: "crosshair" }}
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
      {segments.map((d, i) => (
        <path key={i} d={d} fill="none" stroke={BLUE} strokeWidth={2} />
      ))}
      {vwapPath && <path d={vwapPath} fill="none" stroke={MAGENTA} strokeWidth={2} strokeDasharray="5 4" />}
      {deals.map((d, i) => (
        <circle
          key={i}
          cx={x(d.at)}
          cy={y(d.price)}
          r={radius(d.units)}
          fill={d.probable ? "var(--ec-surface)" : GREEN}
          fillOpacity={d.probable ? 1 : 0.85}
          stroke={d.probable ? GREEN : "var(--ec-surface)"}
          strokeWidth={2}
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
          <TipBox x={hover.x} y={hover.y} lines={hover.lines} left={M.l} right={W - M.r} />
        </>
      )}
      <text x={M.l} y={H - 6} fontSize={10} fill={GREY}>
        {shortDate(from, locale)}
      </text>
      <text x={(M.l + W - M.r) / 2} y={H - 6} fontSize={10} fill={GREY} textAnchor="middle">
        {shortDate((from + to) / 2, locale)}
      </text>
      <text x={W - M.r} y={H - 6} fontSize={10} fill={GREY} textAnchor="end">
        {shortDate(to, locale)}
      </text>
    </svg>
  );
}

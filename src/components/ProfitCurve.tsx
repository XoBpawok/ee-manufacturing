import { useRef, useState, type MouseEvent } from "react";
import type { CurvePoint } from "../domain/limit";
import { formatISK, formatQuantity } from "../domain/format";

interface Props {
  curve: CurvePoint[];
  /** Quantity of the best point (the limit); marked with a dot. */
  limitQty: number;
  /** Quantity currently in the calculator; marked with a dashed line when on the chart. */
  currentQty?: number;
  /** Click on a point: calculate for that quantity. */
  onSelect?: (qty: number) => void;
  xLabel: string;
  yLabel: string;
  /** Hover caption: "{qty} · {profit}" plus the per-unit profit. */
  tip: (p: CurvePoint) => [string, string];
  currentLabel: string;
}

const W = 600;
const H = 180;
const M = { l: 110, r: 16, t: 26, b: 30 };
const GREEN = "var(--ec-pos)";
const RED = "var(--ec-neg)";
const BLUE = "var(--ec-blue)";
const GREY = "var(--ec-grey)";

/** Line chart of total profit (y) by quantity crafted (x); hover to read, click to pick. */
export function ProfitCurve({ curve, limitQty, currentQty, onSelect, xLabel, yLabel, tip, currentLabel }: Props) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  if (curve.length < 2) return null;

  const xs = curve.map((c) => c.qty);
  const ys = curve.map((c) => c.profit);
  const xMin = Math.min(...xs);
  const xMax = Math.max(...xs);
  const yMin = Math.min(0, ...ys);
  const yMax = Math.max(0, ...ys);
  const x = (v: number) => M.l + ((v - xMin) / (xMax - xMin || 1)) * (W - M.l - M.r);
  const y = (v: number) => H - M.b - ((v - yMin) / (yMax - yMin || 1)) * (H - M.t - M.b);
  const path = curve.map((c, i) => `${i ? "L" : "M"}${x(c.qty).toFixed(1)},${y(c.profit).toFixed(1)}`).join(" ");
  const best = curve.find((c) => c.qty === limitQty);

  // Nearest point to the mouse, in viewBox x.
  const onMove = (e: MouseEvent<SVGSVGElement>) => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return;
    const vx = ((e.clientX - rect.left) / rect.width) * W;
    let bestI = 0;
    for (let i = 1; i < curve.length; i++) {
      if (Math.abs(x(curve[i].qty) - vx) < Math.abs(x(curve[bestI].qty) - vx)) bestI = i;
    }
    setHover(bestI);
  };

  const h = hover != null ? curve[hover] : null;
  const showCurrent = currentQty != null && currentQty >= xMin && currentQty <= xMax;

  return (
    <svg
      ref={svgRef}
      viewBox={`0 0 ${W} ${H}`}
      width="100%"
      role="img"
      aria-label={`${yLabel} / ${xLabel}`}
      style={{ maxWidth: W, cursor: onSelect ? "pointer" : "crosshair", userSelect: "none" }}
      onMouseMove={onMove}
      onMouseLeave={() => setHover(null)}
      onClick={() => h && onSelect?.(h.qty)}
    >
      {/* plot area catches the mouse between points */}
      <rect x={M.l} y={M.t} width={W - M.l - M.r} height={H - M.t - M.b} fill="transparent" />
      <line x1={M.l} x2={W - M.r} y1={y(0)} y2={y(0)} stroke={GREY} strokeDasharray="4 3" />
      <line x1={M.l} x2={M.l} y1={M.t} y2={H - M.b} stroke="var(--ec-border)" />
      {showCurrent && (
        <>
          <line x1={x(currentQty!)} x2={x(currentQty!)} y1={M.t} y2={H - M.b} stroke={GREY} strokeDasharray="2 3" />
          <text x={x(currentQty!) + 4} y={H - M.b - 4} fontSize={10} fill={GREY}>
            {currentLabel}
          </text>
        </>
      )}
      <path d={path} fill="none" stroke={BLUE} strokeWidth={2} />
      {curve.map((c) => (
        <circle key={c.runs} cx={x(c.qty)} cy={y(c.profit)} r={2} fill={c.profit >= 0 ? BLUE : RED} />
      ))}
      {best && (
        <>
          <circle cx={x(best.qty)} cy={y(best.profit)} r={5} fill={GREEN} />
          {!h && (
            <text
              x={x(best.qty)}
              y={y(best.profit) - 9}
              fontSize={11}
              fill={GREEN}
              textAnchor={x(best.qty) > W - 90 ? "end" : x(best.qty) < M.l + 90 ? "start" : "middle"}
            >
              {formatQuantity(best.qty)} · {formatISK(best.profit)}
            </text>
          )}
        </>
      )}
      {h && <HoverTip x={x(h.qty)} y={y(h.profit)} lines={tip(h)} color={h.profit >= 0 ? GREEN : RED} />}
      <text x={M.l - 6} y={y(yMax) + 4} fontSize={10} fill={GREY} textAnchor="end">
        {formatISK(yMax)}
      </text>
      <text x={M.l - 6} y={y(0) + 4} fontSize={10} fill={GREY} textAnchor="end">
        0
      </text>
      {yMin < 0 && (
        <text x={M.l - 6} y={y(yMin) + 4} fontSize={10} fill={GREY} textAnchor="end">
          {formatISK(yMin)}
        </text>
      )}
      <text x={M.l} y={H - 14} fontSize={10} fill={GREY} textAnchor="start">
        {formatQuantity(xMin)}
      </text>
      <text x={W - M.r} y={H - 14} fontSize={10} fill={GREY} textAnchor="end">
        {formatQuantity(xMax)}
      </text>
      <text x={(M.l + W - M.r) / 2} y={H - 3} fontSize={10} fill={GREY} textAnchor="middle">
        {xLabel}
      </text>
    </svg>
  );
}

/** Guide line, highlighted point and a two-line label box that stays inside the chart. */
function HoverTip({ x, y, lines, color }: { x: number; y: number; lines: [string, string]; color: string }) {
  const boxW = Math.max(...lines.map((l) => l.length)) * 6 + 16;
  const boxH = 34;
  const bx = Math.min(Math.max(x - boxW / 2, M.l), W - M.r - boxW);
  const by = y - boxH - 10 < 2 ? y + 10 : y - boxH - 10;
  return (
    <g pointerEvents="none">
      <line x1={x} x2={x} y1={M.t} y2={H - M.b} stroke={color} strokeOpacity={0.4} />
      <circle cx={x} cy={y} r={5} fill="var(--ec-surface)" stroke={color} strokeWidth={2} />
      <rect x={bx} y={by} width={boxW} height={boxH} rx={4} fill="var(--ec-surface)" stroke="var(--ec-border)" />
      <text x={bx + 8} y={by + 14} fontSize={11} fill="var(--ec-ink)" fontWeight={600}>
        {lines[0]}
      </text>
      <text x={bx + 8} y={by + 27} fontSize={10} fill={color}>
        {lines[1]}
      </text>
    </g>
  );
}

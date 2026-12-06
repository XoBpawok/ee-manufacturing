import type { CurvePoint } from "../domain/limit";
import { formatISK, formatQuantity } from "../domain/format";

interface Props {
  curve: CurvePoint[];
  /** Quantity of the best point (the limit); marked with a dot. */
  limitQty: number;
  xLabel: string;
  yLabel: string;
}

const W = 600;
const H = 160;
const M = { l: 110, r: 16, t: 26, b: 30 };

/** Small inline SVG line chart: total profit (y) by quantity crafted (x). */
export function ProfitCurve({ curve, limitQty, xLabel, yLabel }: Props) {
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
  const grey = "rgba(0,0,0,0.45)";

  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={`${yLabel} / ${xLabel}`} style={{ maxWidth: W }}>
      <line x1={M.l} x2={W - M.r} y1={y(0)} y2={y(0)} stroke={grey} strokeDasharray="4 3" />
      <line x1={M.l} x2={M.l} y1={M.t} y2={H - M.b} stroke="rgba(0,0,0,0.15)" />
      <path d={path} fill="none" stroke="#1677ff" strokeWidth={2} />
      {curve.map((c) => (
        <circle key={c.runs} cx={x(c.qty)} cy={y(c.profit)} r={2} fill="#1677ff" />
      ))}
      {best && (
        <>
          <circle cx={x(best.qty)} cy={y(best.profit)} r={5} fill="#3f8600" />
          <text
            x={x(best.qty)}
            y={y(best.profit) - 9}
            fontSize={11}
            fill="#3f8600"
            textAnchor={x(best.qty) > W - 90 ? "end" : "middle"}
          >
            {formatQuantity(best.qty)} · {formatISK(best.profit)}
          </text>
        </>
      )}
      <text x={M.l - 6} y={y(yMax) + 4} fontSize={10} fill={grey} textAnchor="end">{formatISK(yMax)}</text>
      <text x={M.l - 6} y={y(0) + 4} fontSize={10} fill={grey} textAnchor="end">0</text>
      {yMin < 0 && (
        <text x={M.l - 6} y={y(yMin) + 4} fontSize={10} fill={grey} textAnchor="end">{formatISK(yMin)}</text>
      )}
      <text x={M.l} y={H - 14} fontSize={10} fill={grey} textAnchor="start">{formatQuantity(xMin)}</text>
      <text x={W - M.r} y={H - 14} fontSize={10} fill={grey} textAnchor="end">{formatQuantity(xMax)}</text>
      <text x={(M.l + W - M.r) / 2} y={H - 3} fontSize={10} fill={grey} textAnchor="middle">{xLabel}</text>
    </svg>
  );
}

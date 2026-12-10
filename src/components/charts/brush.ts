/** Minimum drag (viewBox px) that counts as a selection, not a click. */
export const MIN_BRUSH_PX = 8;

/** A horizontal drag over the plot [left, right] (showing [from, to] ms) → the selected time range; null if too short. */
export function brushRange(
  x0: number,
  x1: number,
  plot: { left: number; right: number; from: number; to: number },
): { from: number; to: number } | null {
  const clamp = (x: number) => Math.min(plot.right, Math.max(plot.left, x));
  const a = clamp(Math.min(x0, x1));
  const b = clamp(Math.max(x0, x1));
  if (b - a < MIN_BRUSH_PX) return null;
  const t = (x: number) => plot.from + ((x - plot.left) / (plot.right - plot.left || 1)) * (plot.to - plot.from);
  return { from: t(a), to: t(b) };
}

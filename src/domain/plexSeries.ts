// PLEX price series: daily aggregation of our hourly ticks, splice with the weekly history, moving averages,
// Bollinger bands, the "cheap / expensive vs the 13-week mean" signal, a log-linear trend and recent changes.
import type { PlexTick, PricePoint } from "./plexTypes";

const DAY = 86_400_000;
const HOUR = 3_600_000;

/** Per UTC day: mean of the non-null asks of non-stale ticks (stale ones only for a day that has nothing else). */
export function dailyFromTicks(ticks: PlexTick[]): PricePoint[] {
  const days = new Map<number, { fresh: number[]; stale: number[] }>();
  for (const k of ticks) {
    if (k.ask == null) continue;
    const day = Math.floor(k.at / DAY) * DAY;
    const d = days.get(day) ?? { fresh: [], stale: [] };
    (k.stale ? d.stale : d.fresh).push(k.ask);
    days.set(day, d);
  }
  return [...days.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([t, d]) => {
      const v = d.fresh.length ? d.fresh : d.stale;
      return { t, price: v.reduce((s, x) => s + x, 0) / v.length };
    });
}

/**
 * One daily series: every weekly point repeated for each day up to the next weekly point (the last weekly point
 * is one day), then the daily points after the last weekly date. `seam` = first daily point used.
 */
export function spliceDaily(weekly: PricePoint[], daily: PricePoint[]): { series: PricePoint[]; seam: number | null } {
  const series: PricePoint[] = [];
  for (let i = 0; i < weekly.length; i++) {
    const end = i + 1 < weekly.length ? weekly[i + 1].t : weekly[i].t + DAY;
    for (let t = weekly[i].t; t < end; t += DAY) series.push({ t, price: weekly[i].price });
  }
  const last = weekly.length ? weekly[weekly.length - 1].t : -Infinity;
  const tail = daily.filter((p) => p.t > last);
  series.push(...tail);
  return { series, seam: tail.length ? tail[0].t : null };
}

/** Simple moving average; null until the window is full. */
export function sma(values: number[], n: number): (number | null)[] {
  const out: (number | null)[] = [];
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= n) sum -= values[i - n];
    out.push(i >= n - 1 ? sum / n : null);
  }
  return out;
}

function meanStd(v: number[]): { mean: number; std: number } {
  const mean = v.reduce((s, x) => s + x, 0) / v.length;
  const std = Math.sqrt(v.reduce((s, x) => s + (x - mean) ** 2, 0) / v.length);
  return { mean, std };
}

/** Bollinger bands: SMA(n) ± k × population std of the same window. */
export function bands(
  values: number[],
  n: number,
  k = 2,
): { mid: (number | null)[]; upper: (number | null)[]; lower: (number | null)[] } {
  const mid: (number | null)[] = [];
  const upper: (number | null)[] = [];
  const lower: (number | null)[] = [];
  for (let i = 0; i < values.length; i++) {
    if (i < n - 1) {
      mid.push(null);
      upper.push(null);
      lower.push(null);
      continue;
    }
    const { mean, std } = meanStd(values.slice(i - n + 1, i + 1));
    mid.push(mean);
    upper.push(mean + k * std);
    lower.push(mean - k * std);
  }
  return { mid, upper, lower };
}

export type SignalLevel = "cheap" | "neutral" | "expensive";

/** Minimum daily points for a signal. */
export const SIGNAL_MIN_POINTS = 60;

/** z-score of the last price vs the last `n` days (13 weeks): ≤ −1 cheap, ≥ 1 expensive. */
export function signal(series: PricePoint[], n = 91): { z: number; level: SignalLevel; mean: number } | null {
  if (series.length < SIGNAL_MIN_POINTS) return null;
  const window = series.slice(-n).map((p) => p.price);
  const { mean, std } = meanStd(window);
  const last = window[window.length - 1];
  const z = std > 0 ? (last - mean) / std : 0;
  return { z, mean, level: z <= -1 ? "cheap" : z >= 1 ? "expensive" : "neutral" };
}

/** Least squares of ln(price) on days over points from `fromMs`; slope as a monthly relative change. */
export function trend(series: PricePoint[], fromMs: number): { slopePerMonth: number; line: PricePoint[] } | null {
  const pts = series.filter((p) => p.t >= fromMs && p.price > 0);
  if (pts.length < 2) return null;
  const xs = pts.map((p) => (p.t - pts[0].t) / DAY);
  const ys = pts.map((p) => Math.log(p.price));
  const mx = xs.reduce((s, x) => s + x, 0) / xs.length;
  const my = ys.reduce((s, y) => s + y, 0) / ys.length;
  let sxy = 0;
  let sxx = 0;
  for (let i = 0; i < xs.length; i++) {
    sxy += (xs[i] - mx) * (ys[i] - my);
    sxx += (xs[i] - mx) ** 2;
  }
  if (sxx === 0) return null;
  const b = sxy / sxx;
  const a = my - b * mx;
  return {
    slopePerMonth: Math.exp(b * 30.44) - 1,
    line: pts.map((p, i) => ({ t: p.t, price: Math.exp(a + b * xs[i]) })),
  };
}

/**
 * Relative change of the ask over 24 h / 7 d / 30 d: latest ask vs the nearest tick at or before `now − window`;
 * null when that tick is older than `now − 2 × window` (a hole in the hourly ticks).
 */
export function changes(ticks: PlexTick[], now: number): { h24: number | null; d7: number | null; d30: number | null } {
  const withAsk = ticks.filter((k) => k.ask != null && k.at <= now).sort((a, b) => a.at - b.at);
  const last = withAsk[withAsk.length - 1];
  const change = (w: number): number | null => {
    if (!last) return null;
    let base: PlexTick | undefined;
    for (const k of withAsk) {
      if (k.at > now - w) break;
      base = k;
    }
    if (!base || base.at < now - 2 * w) return null;
    return last.ask! / base.ask! - 1;
  };
  return { h24: change(24 * HOUR), d7: change(7 * DAY), d30: change(30 * DAY) };
}

export type PeriodPreset = "m3" | "m6" | "y1" | "y3" | "all";
export type Period = { preset: PeriodPreset } | { preset: "custom"; from: number; to: number };
const PRESET_DAYS: Record<Exclude<PeriodPreset, "all">, number> = { m3: 91, m6: 182, y1: 365, y3: 3 * 365 };

/** The analysed range [from, to] (ms) within the history [first, last]: a preset back from `last`, or custom dates. */
export function periodRange(p: Period, first: number, last: number): { from: number; to: number } {
  if (p.preset === "custom") {
    const a = Math.min(Math.max(Math.min(p.from, p.to), first), last);
    const b = Math.min(Math.max(Math.max(p.from, p.to), first), last);
    return { from: a, to: b };
  }
  if (p.preset === "all") return { from: first, to: last };
  return { from: Math.max(first, last - PRESET_DAYS[p.preset] * DAY), to: last };
}

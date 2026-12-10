// PLEX seasonality: mean deviation of the price from its centered mean, by month of year (weekly history), by day
// of month ("payday" hypothesis) and by weekday (our daily asks). Thin buckets → null ("мало даних").
import { dailyFromTicks } from "./plexSeries";
import type { PlexTick, PricePoint } from "./plexTypes";

const DAY = 86_400_000;

export interface Bucket {
  key: number;
  /** Mean of price / centered geometric mean − 1; null when too few samples. */
  meanDev: number | null;
  /** Samples: distinct years for months, days for day-of-month / weekday. */
  n: number;
}

export interface TickSeasonality {
  ready: boolean;
  /** When enough days will have been collected; null without ticks. */
  readyAt: number | null;
  buckets: Bucket[];
}

/**
 * Deviation of a point = price / geometric mean of its neighbours within ±half span (itself excluded) − 1.
 * Centered and geometric, so a steady exponential trend (PLEX follows ISK inflation) shows no deviation; a
 * trailing mean would make every month of a rising market look dear. A point needs neighbours on both sides.
 */
const HALF_WEEKS = 13;
const HALF_DAYS = 3;
const MIN_SIDE = { weeks: 4, days: 2 };
export const DAY_OF_MONTH_READY_DAYS = 60;
export const WEEKDAY_READY_DAYS = 28;

const mean = (v: number[]) => v.reduce((s, x) => s + x, 0) / v.length;

function deviations(points: PricePoint[], halfMs: number, minSide: number): { t: number; dev: number }[] {
  const out: { t: number; dev: number }[] = [];
  for (let i = 0; i < points.length; i++) {
    let before = 0;
    let after = 0;
    while (i - before - 1 >= 0 && points[i - before - 1].t >= points[i].t - halfMs) before++;
    while (i + after + 1 < points.length && points[i + after + 1].t <= points[i].t + halfMs) after++;
    const k = Math.min(before, after); // as many neighbours on each side: no tilt at the ends of the series
    if (k < minSide) continue;
    let sum = 0;
    for (let j = 1; j <= k; j++) sum += Math.log(points[i - j].price) + Math.log(points[i + j].price);
    out.push({ t: points[i].t, dev: points[i].price / Math.exp(sum / (2 * k)) - 1 });
  }
  return out;
}

/** 12 buckets (0 = January); each year's month weighs the same; null under 2 years. */
export function byMonth(weekly: PricePoint[]): Bucket[] {
  const devs = deviations(weekly, HALF_WEEKS * 7 * DAY, MIN_SIDE.weeks);
  const byYear = Array.from({ length: 12 }, () => new Map<number, number[]>());
  for (const { t, dev } of devs) {
    const d = new Date(t);
    const m = byYear[d.getUTCMonth()];
    m.set(d.getUTCFullYear(), [...(m.get(d.getUTCFullYear()) ?? []), dev]);
  }
  return byYear.map((years, key) => {
    const perYear = [...years.values()].map(mean);
    return { key, n: perYear.length, meanDev: perYear.length >= 2 ? mean(perYear) : null };
  });
}

function byDayKey(ticks: PlexTick[], keys: number, keyOf: (d: Date) => number, readyDays: number): TickSeasonality {
  const daily = dailyFromTicks(ticks);
  const buckets: number[][] = Array.from({ length: keys }, () => []);
  for (const { t, dev } of deviations(daily, HALF_DAYS * DAY, MIN_SIDE.days)) buckets[keyOf(new Date(t))].push(dev);
  const first = daily[0]?.t ?? null;
  const last = daily[daily.length - 1]?.t ?? null;
  return {
    ready: first != null && last! - first >= readyDays * DAY,
    readyAt: first == null ? null : first + readyDays * DAY,
    buckets: buckets.map((v, i) => ({ key: i, n: v.length, meanDev: v.length >= 2 ? mean(v) : null })),
  };
}

/** 31 buckets (key 0 = the 1st); ready after 60 days of ticks. */
export function byDayOfMonth(ticks: PlexTick[]): TickSeasonality {
  return byDayKey(ticks, 31, (d) => d.getUTCDate() - 1, DAY_OF_MONTH_READY_DAYS);
}

/** 7 buckets (0 = Monday); ready after 28 days of ticks. */
export function byWeekday(ticks: PlexTick[]): TickSeasonality {
  return byDayKey(ticks, 7, (d) => (d.getUTCDay() + 6) % 7, WEEKDAY_READY_DAYS);
}

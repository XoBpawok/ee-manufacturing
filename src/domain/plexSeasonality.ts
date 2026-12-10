// PLEX seasonality: mean deviation of the price from its trailing mean, by month of year (weekly history), by day
// of month ("payday" hypothesis) and by weekday (our daily asks). Thin buckets → null ("мало даних").
import { dailyFromTicks } from "./plexSeries";
import type { PlexTick, PricePoint } from "./plexTypes";

const DAY = 86_400_000;

export interface Bucket {
  key: number;
  /** Mean of price / trailing mean − 1; null when too few samples. */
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

/** Weekly points: deviation from the mean of the previous 13 weeks (needs ≥ 4 of them). */
const TRAIL_WEEKS = 13;
/** Daily points: deviation from the mean of the previous 7 days (needs ≥ 3 of them). */
const TRAIL_DAYS = 7;
const MIN_TRAIL = { weeks: 4, days: 3 };
export const DAY_OF_MONTH_READY_DAYS = 60;
export const WEEKDAY_READY_DAYS = 28;

const mean = (v: number[]) => v.reduce((s, x) => s + x, 0) / v.length;

function deviations(points: PricePoint[], spanMs: number, minTrail: number): { t: number; dev: number }[] {
  const out: { t: number; dev: number }[] = [];
  for (let i = 0; i < points.length; i++) {
    const prev: number[] = [];
    for (let j = i - 1; j >= 0 && points[j].t >= points[i].t - spanMs; j--) prev.push(points[j].price);
    if (prev.length >= minTrail) out.push({ t: points[i].t, dev: points[i].price / mean(prev) - 1 });
  }
  return out;
}

/** 12 buckets (0 = January); each year's month weighs the same; null under 2 years. */
export function byMonth(weekly: PricePoint[]): Bucket[] {
  const devs = deviations(weekly, TRAIL_WEEKS * 7 * DAY, MIN_TRAIL.weeks);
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
  for (const { t, dev } of deviations(daily, TRAIL_DAYS * DAY, MIN_TRAIL.days)) buckets[keyOf(new Date(t))].push(dev);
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

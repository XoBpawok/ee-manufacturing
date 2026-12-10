import { describe, expect, it } from "vitest";
import { byDayOfMonth, byMonth, byWeekday } from "./plexSeasonality";
import type { PlexTick, PricePoint } from "./plexTypes";

const DAY = 86_400_000;
const tick = (at: number, ask: number): PlexTick => ({
  at,
  ask,
  fill: null,
  units: null,
  orders: null,
  sold: null,
  probable: null,
  vwap: null,
  stale: false,
});

/** Weekly flat 100 from `start` for `weeks`, +10% in every December. */
function weeklyWithDecember(start: number, weeks: number): PricePoint[] {
  return Array.from({ length: weeks }, (_, i) => {
    const t = start + i * 7 * DAY;
    return { t, price: new Date(t).getUTCMonth() === 11 ? 110 : 100 };
  });
}

describe("byMonth", () => {
  it("+10% every December over 3 years → December ≈ +10%, n = 3", () => {
    const b = byMonth(weeklyWithDecember(Date.UTC(2022, 0, 3), 52 * 3 + 1));
    expect(b).toHaveLength(12);
    expect(b[11].n).toBe(3);
    expect(b[11].meanDev).toBeCloseTo(0.1, 1);
    expect(b[5].meanDev).toBeCloseTo(0, 2);
  });
  it("steady growth (+2%/week, no season) → no month looks dearer: deviation from a centered mean", () => {
    const start = Date.UTC(2022, 0, 3);
    const w = Array.from({ length: 52 * 3 }, (_, i) => ({ t: start + i * 7 * DAY, price: 100 * 1.02 ** i }));
    for (const b of byMonth(w)) expect(Math.abs(b.meanDev!)).toBeLessThan(0.01);
  });

  it("one year only → every month null", () => {
    const b = byMonth(weeklyWithDecember(Date.UTC(2022, 0, 3), 52));
    expect(b.every((x) => x.meanDev === null)).toBe(true);
  });
});

describe("byDayOfMonth / byWeekday", () => {
  const first = Date.UTC(2026, 10, 1);
  const days = (n: number, price: (d: Date) => number) =>
    Array.from({ length: n }, (_, i) => {
      const t = first + i * DAY + 3_600_000;
      return tick(t, price(new Date(t)));
    });

  it("30 days → not ready, readyAt = first day + 60 d", () => {
    const r = byDayOfMonth(days(30, () => 100));
    expect(r.ready).toBe(false);
    expect(r.readyAt).toBe(first + 60 * DAY);
    expect(r.buckets).toHaveLength(31);
  });
  it("weekday: Mondays −10% over 6 weeks → ready, Monday bucket negative", () => {
    const r = byWeekday(days(42, (d) => (d.getUTCDay() === 1 ? 90 : 100)));
    expect(r.ready).toBe(true);
    expect(r.buckets).toHaveLength(7);
    expect(r.buckets[0].key).toBe(0);
    expect(r.buckets[0].meanDev!).toBeLessThan(-0.05);
    expect(r.buckets[3].meanDev!).toBeGreaterThan(-0.01);
  });
  it("no ticks → not ready, readyAt null", () => {
    expect(byWeekday([])).toMatchObject({ ready: false, readyAt: null });
  });
});

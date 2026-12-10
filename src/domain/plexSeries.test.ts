import { describe, expect, it } from "vitest";
import { bands, changes, dailyFromTicks, periodRange, signal, sma, spliceDaily, trend } from "./plexSeries";
import type { PlexTick, PricePoint } from "./plexTypes";

const DAY = 86_400_000;
const H = 3_600_000;
const D0 = Date.UTC(2026, 0, 5);
const tick = (at: number, ask: number | null, stale = false): PlexTick => ({
  at,
  ask,
  fill: null,
  units: null,
  orders: null,
  sold: null,
  probable: null,
  vwap: null,
  stale,
});
const flat = (n: number, price = 100): PricePoint[] =>
  Array.from({ length: n }, (_, i) => ({ t: D0 + i * DAY, price }));

describe("dailyFromTicks", () => {
  it("averages asks per UTC day, stale only when a day has nothing else", () => {
    const d = dailyFromTicks([
      tick(D0 + 1 * H, 10),
      tick(D0 + 2 * H, 20),
      tick(D0 + 3 * H, 999, true),
      tick(D0 + 4 * H, null),
      tick(D0 + DAY + H, 7, true),
    ]);
    expect(d).toEqual([
      { t: D0, price: 15 },
      { t: D0 + DAY, price: 7 },
    ]);
  });
});

describe("spliceDaily", () => {
  it("expands weekly to days up to the last weekly date, then daily after it", () => {
    const weekly = [
      { t: D0, price: 10 },
      { t: D0 + 7 * DAY, price: 20 },
    ];
    const daily = [6, 8, 9, 10].map((d) => ({ t: D0 + d * DAY, price: d }));
    const { series, seam } = spliceDaily(weekly, daily);
    expect(series).toHaveLength(7 + 1 + 3);
    expect(series.slice(0, 7).every((p) => p.price === 10)).toBe(true);
    expect(series[7]).toEqual({ t: D0 + 7 * DAY, price: 20 });
    expect(series.slice(8).map((p) => p.price)).toEqual([8, 9, 10]);
    expect(seam).toBe(D0 + 8 * DAY);
  });

  it("either input empty → the other alone", () => {
    expect(spliceDaily([], [])).toEqual({ series: [], seam: null });
    const daily = flat(3);
    expect(spliceDaily([], daily)).toEqual({ series: daily, seam: daily[0].t });
    expect(spliceDaily([{ t: D0, price: 5 }], [])).toEqual({ series: [{ t: D0, price: 5 }], seam: null });
  });
});

describe("sma / bands", () => {
  it("sma is null until the window is full", () => {
    expect(sma([1, 2, 3, 4], 2)).toEqual([null, 1.5, 2.5, 3.5]);
  });
  it("bands = mid ± k population std", () => {
    const b = bands([1, 3, 1, 3], 2, 2);
    expect(b.mid).toEqual([null, 2, 2, 2]);
    expect(b.upper).toEqual([null, 4, 4, 4]);
    expect(b.lower).toEqual([null, 0, 0, 0]);
  });
});

describe("signal", () => {
  it("flat series with the last point −20% → cheap", () => {
    const s = flat(100);
    s[s.length - 1] = { ...s[s.length - 1], price: 80 };
    const r = signal(s);
    expect(r?.level).toBe("cheap");
    expect(r!.z).toBeLessThan(-1);
  });
  it("flat → neutral, +20% → expensive", () => {
    expect(signal(flat(100))?.level).toBe("neutral");
    const s = flat(100);
    s[99] = { ...s[99], price: 120 };
    expect(signal(s)?.level).toBe("expensive");
  });
  it("fewer than 60 points → null", () => {
    expect(signal(flat(59))).toBeNull();
  });
});

describe("trend", () => {
  it("exact 1%/day exponential → slopePerMonth = 1.01^30.44 − 1", () => {
    const s = Array.from({ length: 50 }, (_, i) => ({ t: D0 + i * DAY, price: 100 * 1.01 ** i }));
    const r = trend(s, D0 + 10 * DAY)!;
    expect(r.slopePerMonth).toBeCloseTo(1.01 ** 30.44 - 1, 6);
    expect(r.line).toHaveLength(40);
    expect(r.line[0].price).toBeCloseTo(100 * 1.01 ** 10, 6);
  });
  it("fewer than 2 points → null", () => {
    expect(trend(flat(1), 0)).toBeNull();
  });
});

describe("changes", () => {
  it("uses the nearest tick at or before the target; a hole longer than the window → null", () => {
    const now = D0 + 40 * DAY;
    const ticks: PlexTick[] = [];
    for (let t = now - 35 * DAY; t <= now; t += H) {
      if (t > now - 3.5 * DAY && t < now - 0.5 * DAY) continue; // 3-day hole
      ticks.push(tick(t, t < now - 20 * DAY ? 100 : t < now - 3 * DAY ? 90 : 81));
    }
    const c = changes(ticks, now);
    expect(c.h24).toBeNull();
    expect(c.d7).toBeCloseTo(81 / 90 - 1);
    expect(c.d30).toBeCloseTo(81 / 100 - 1);
  });
  it("no ticks → all null", () => {
    expect(changes([], 0)).toEqual({ h24: null, d7: null, d30: null });
  });
});

describe("periodRange", () => {
  const first = Date.UTC(2020, 7, 18);
  const last = Date.UTC(2026, 11, 10);
  it("presets count back from the last point", () => {
    expect(periodRange({ preset: "m3" }, first, last)).toEqual({ from: last - 91 * DAY, to: last });
    expect(periodRange({ preset: "y1" }, first, last)).toEqual({ from: last - 365 * DAY, to: last });
    expect(periodRange({ preset: "y3" }, first, last)).toEqual({ from: last - 3 * 365 * DAY, to: last });
  });
  it("all = the whole history; a preset longer than the history starts at the first point", () => {
    expect(periodRange({ preset: "all" }, first, last)).toEqual({ from: first, to: last });
    expect(periodRange({ preset: "y3" }, last - 100 * DAY, last)).toEqual({ from: last - 100 * DAY, to: last });
  });
  it("custom is clamped to the history and ordered", () => {
    const r = periodRange({ preset: "custom", from: first - 50 * DAY, to: Date.UTC(2023, 0, 1) }, first, last);
    expect(r).toEqual({ from: first, to: Date.UTC(2023, 0, 1) });
    const swapped = periodRange(
      { preset: "custom", from: Date.UTC(2024, 0, 1), to: Date.UTC(2023, 0, 1) },
      first,
      last,
    );
    expect(swapped).toEqual({ from: Date.UTC(2023, 0, 1), to: Date.UTC(2024, 0, 1) });
  });
});

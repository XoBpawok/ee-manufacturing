import { describe, expect, it } from "vitest";
import { askSteps, dailyUnits, rollingVwap, weekSlots } from "./marketHistory";
import type { SaleDeal } from "./sales";

const H = 3_600_000;
const D = 24 * H;
// Monday 2026-11-30 00:00 UTC
const MON = Date.UTC(2026, 10, 30);
const deal = (at: number, units: number, price: number, probable = false): SaleDeal => ({ at, units, price, probable });

describe("dailyUnits", () => {
  it("lists every day of the range, empty ones too", () => {
    expect(dailyUnits([], MON, MON + 3 * D, 0)).toEqual([
      { day: MON, confirmed: 0, probable: 0 },
      { day: MON + D, confirmed: 0, probable: 0 },
      { day: MON + 2 * D, confirmed: 0, probable: 0 },
    ]);
  });

  it("splits confirmed and probable units by local day", () => {
    const days = dailyUnits([deal(MON + 5 * H, 3, 10), deal(MON + 6 * H, 2, 10, true), deal(MON + D + H, 1, 10)], MON, MON + 2 * D, 0);
    expect(days).toEqual([
      { day: MON, confirmed: 3, probable: 2 },
      { day: MON + D, confirmed: 1, probable: 0 },
    ]);
  });

  it("uses the local time zone (offset east of UTC)", () => {
    // 23:00 UTC Monday = 01:00 Tuesday at UTC+2
    const days = dailyUnits([deal(MON + 23 * H, 1, 10)], MON - 2 * H, MON + 2 * D - 2 * H, -120);
    expect(days.map((d) => d.confirmed)).toEqual([0, 1]);
  });
});

describe("weekSlots", () => {
  it("is 7×4 zeros without deals", () => {
    expect(weekSlots([], MON, MON + 14 * D, 0)).toEqual(Array.from({ length: 7 }, () => [0, 0, 0, 0]));
  });

  it("averages units per slot occurrence (Monday 06–12 over two weeks)", () => {
    const slots = weekSlots([deal(MON + 7 * H, 6, 10)], MON, MON + 14 * D, 0);
    expect(slots[0][1]).toBe(3);
    expect(slots.flat().reduce((s, v) => s + v, 0)).toBe(3);
  });
});

describe("rollingVwap", () => {
  it("covers only the window after a deal", () => {
    const r = rollingVwap([deal(MON, 2, 100), deal(MON + H, 2, 80)], 7 * D, [MON - H, MON + 2 * H, MON + 8 * D]);
    expect(r).toEqual([null, 90, null]);
  });
});

describe("askSteps", () => {
  it("carries the last point before the range onto its start", () => {
    expect(askSteps([{ at: MON - D, price: 5, volume: 1 }], MON, MON + D)).toEqual([{ at: MON, price: 5, volume: 1 }]);
  });

  it("is empty without points", () => {
    expect(askSteps([], MON, MON + D)).toEqual([]);
  });
});

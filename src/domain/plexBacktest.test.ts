import { describe, expect, it } from "vitest";
import {
  backtest,
  backtestAll,
  breakEven,
  breakEvenDown,
  verdict,
  type BacktestResult,
  type Strategy,
} from "./plexBacktest";
import type { PricePoint } from "./plexTypes";

const WEEK = 7 * 86_400_000;
const series = (prices: number[]): PricePoint[] => prices.map((price, i) => ({ t: i * WEEK, price }));
const sine = (amp: number, weeks = 260, period = 26) =>
  series(Array.from({ length: weeks }, (_, i) => 100 * (1 + amp * Math.sin((2 * Math.PI * i) / period))));

describe("breakEven", () => {
  it("13% fees need ≈ +14.94% just to get even", () => {
    expect(breakEven(0.13)).toBeCloseTo(0.14943, 5);
  });
});

describe("backtest", () => {
  it("cash → 1, no trades", () => {
    const r = backtest(sine(0.3), 0.13, "cash");
    expect(r).toMatchObject({ finalMultiple: 1, trades: 0, winRate: null, maxDrawdown: 0, openAtEnd: false });
  });

  it("hold on +50% with 13% fees → 1.5 × 0.87, one trade open at the end", () => {
    const r = backtest(series([100, 120, 150]), 0.13, "hold");
    expect(r.finalMultiple).toBeCloseTo(1.5 * 0.87);
    expect(r.trades).toBe(1);
    expect(r.openAtEnd).toBe(true);
    expect(r.winRate).toBe(1);
  });

  // A pure sine never leaves ±2σ (σ = A/√2), hence k = 1; the cycle (13 weeks) fits the 13-week window.
  it("bollinger on a ±30% sine wins after fees; on ±5% the fee eats it (loses to cash)", () => {
    expect(backtest(sine(0.3, 260, 13), 0.13, "bollinger", { bandK: 1 }).finalMultiple).toBeGreaterThan(1);
    const small = backtest(sine(0.05, 260, 13), 0.13, "bollinger", { bandK: 1 });
    expect(small.trades).toBeGreaterThan(0);
    expect(small.finalMultiple).toBeLessThan(1);
  });

  it("maCross and dip trade on a big sine", () => {
    expect(backtest(sine(0.3), 0.13, "maCross").trades).toBeGreaterThan(0);
    const dip = backtest(sine(0.3), 0.13, "dip");
    expect(dip.trades).toBeGreaterThan(0);
  });

  it("position still open at the end is sold at the last net price and counted", () => {
    // dip buys at 80 (−20% from 100) and never reaches +20%
    const r = backtest(series([100, 100, 80, 85, 90]), 0.13, "dip", { dipLookback: 4 });
    expect(r.openAtEnd).toBe(true);
    expect(r.trades).toBe(1);
    expect(r.finalMultiple).toBeCloseTo((90 / 80) * 0.87);
    expect(r.winRate).toBe(0);
  });

  it("maxDrawdown of hold on 100 → 50 → 100 ≥ 0.5", () => {
    expect(backtest(series([100, 50, 100]), 0.13, "hold").maxDrawdown).toBeGreaterThanOrEqual(0.5);
  });
});

describe("backtestAll", () => {
  it("all five strategies in order", () => {
    expect(backtestAll(sine(0.3), 0.13).map((r) => r.strategy)).toEqual([
      "cash",
      "hold",
      "maCross",
      "bollinger",
      "dip",
    ]);
  });
});

describe("verdict", () => {
  const r = (strategy: Strategy, finalMultiple: number): BacktestResult => ({
    strategy,
    finalMultiple,
    trades: 1,
    winRate: null,
    maxDrawdown: 0,
    openAtEnd: false,
  });
  const set = (hold: number, ma: number, bb: number, dip: number) => [
    r("cash", 1),
    r("hold", hold),
    r("maCross", ma),
    r("bollinger", bb),
    r("dip", dip),
  ];
  it("an active strategy beats cash and hold → best", () => {
    expect(verdict(set(1.1, 1.3, 0.9, 1.2))).toMatchObject({ kind: "best", best: { strategy: "maCross" } });
  });
  it("hold beats every active strategy that made money → hold", () => {
    expect(verdict(set(1.5, 1.3, 0.9, 1.2)).kind).toBe("hold");
  });
  it("active strategies all lose but hold made money → holdOnly", () => {
    expect(verdict(set(1.03, 0.69, 0.4, 0.6))).toMatchObject({ kind: "holdOnly", best: { strategy: "maCross" } });
  });
  it("nothing beats cash → none", () => {
    expect(verdict(set(0.9, 0.7, 0.4, 0.6)).kind).toBe("none");
  });
});

describe("holding PLEX (betting on a fall)", () => {
  it("a fall of exactly the fee breaks even: sell at p × (1 − fee), buy back fee-free", () => {
    expect(breakEvenDown(0.13)).toBeCloseTo(0.13);
  });

  it("cash = keep the PLEX → 1 PLEX, no trades", () => {
    expect(backtest(series([100, 50, 80]), 0.13, "cash", {}, "plex")).toMatchObject({
      finalMultiple: 1,
      trades: 0,
      openAtEnd: false,
    });
  });

  it("hold = sell at the start, keep the ISK: 100 → 50 doubles the PLEX minus the fee", () => {
    const r = backtest(series([100, 70, 50]), 0.13, "hold", {}, "plex");
    expect(r.finalMultiple).toBeCloseTo((100 * 0.87) / 50);
    expect(r).toMatchObject({ trades: 1, openAtEnd: true, winRate: 1 });
  });

  it("shortDip sells after a 15% fall and buys back 20% lower", () => {
    // max 100 → 80 is −20% (sell at 80 → 69.6 ISK); buy back at ≤ 64 → 60
    const r = backtest(series([100, 100, 80, 70, 60, 65]), 0.13, "shortDip", { dipLookback: 4 }, "plex");
    expect(r.finalMultiple).toBeCloseTo((80 * 0.87) / 60);
    expect(r).toMatchObject({ trades: 1, openAtEnd: false, winRate: 1 });
  });

  it("equity is counted in PLEX: a rise while in ISK is a drawdown", () => {
    const r = backtest(series([100, 200, 100]), 0.13, "hold", {}, "plex");
    expect(r.maxDrawdown).toBeGreaterThanOrEqual(0.5);
  });

  it("backtestAll for a PLEX holder: cash, hold, maCross, bollinger, shortDip", () => {
    expect(backtestAll(sine(0.3), 0.13, "plex").map((r) => r.strategy)).toEqual([
      "cash",
      "hold",
      "maCross",
      "bollinger",
      "shortDip",
    ]);
  });
});

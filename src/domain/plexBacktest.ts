// Fee-aware backtest of simple PLEX strategies on the weekly history: all-in / all-out from 1 ISK, buy at the
// price, sell at price × (1 − fee); equity marked at the net sale price. A position still open at the end is sold
// at the last net price and counted as a trade (`openAtEnd`).
import { bands, sma } from "./plexSeries";
import type { PricePoint } from "./plexTypes";

/** Price move needed just to get even after selling with `fee` (0.13 → ≈ +14.9%). */
export function breakEven(fee: number): number {
  return 1 / (1 - fee) - 1;
}

export type Strategy = "cash" | "hold" | "maCross" | "bollinger" | "dip";
export const STRATEGIES: Strategy[] = ["cash", "hold", "maCross", "bollinger", "dip"];

export interface Params {
  /** maCross: fast / slow SMA, weeks. */
  fast: number;
  slow: number;
  /** bollinger: window, weeks, and width in σ. */
  bandN: number;
  bandK: number;
  /** dip: buy this far below the max of the last `dipLookback` weeks, sell `takePct` above the entry. */
  dipPct: number;
  dipLookback: number;
  takePct: number;
}
export const DEFAULT_PARAMS: Params = {
  fast: 4,
  slow: 13,
  bandN: 13,
  bandK: 2,
  dipPct: 0.15,
  dipLookback: 26,
  takePct: 0.2,
};

export interface BacktestResult {
  strategy: Strategy;
  /** Final ISK per 1 ISK at the start. */
  finalMultiple: number;
  trades: number;
  /** Share of trades sold above their cost; null without trades. */
  winRate: number | null;
  /** Largest fall of equity from its peak, 0..1. */
  maxDrawdown: number;
  openAtEnd: boolean;
}

type Decide = (i: number, holding: boolean, entry: number) => "buy" | "sell" | null;

function rules(prices: number[], s: Strategy, p: Params): Decide {
  switch (s) {
    case "cash":
      return () => null;
    case "hold":
      return (i, holding) => (!holding && i === 0 ? "buy" : null);
    case "maCross": {
      const f = sma(prices, p.fast);
      const sl = sma(prices, p.slow);
      return (i, holding) => {
        const [f0, s0, f1, s1] = [f[i - 1], sl[i - 1], f[i], sl[i]];
        if (i === 0 || f0 == null || s0 == null || f1 == null || s1 == null) return null;
        if (!holding && f0 <= s0 && f1 > s1) return "buy";
        if (holding && f0 >= s0 && f1 < s1) return "sell";
        return null;
      };
    }
    case "bollinger": {
      const b = bands(prices, p.bandN, p.bandK);
      return (i, holding) => {
        const lo = b.lower[i];
        const hi = b.upper[i];
        if (lo == null || hi == null) return null;
        if (!holding && prices[i] < lo) return "buy";
        if (holding && prices[i] > hi) return "sell";
        return null;
      };
    }
    case "dip":
      return (i, holding, entry) => {
        if (holding) return prices[i] >= entry * (1 + p.takePct) ? "sell" : null;
        if (i === 0) return null;
        const max = Math.max(...prices.slice(Math.max(0, i - p.dipLookback), i));
        return prices[i] <= (1 - p.dipPct) * max ? "buy" : null;
      };
  }
}

export function backtest(weekly: PricePoint[], fee: number, s: Strategy, over: Partial<Params> = {}): BacktestResult {
  const prices = weekly.map((w) => w.price);
  const decide = rules(prices, s, { ...DEFAULT_PARAMS, ...over });
  let cash = 1;
  let units = 0;
  let entry = 0;
  let cost = 0;
  let trades = 0;
  let wins = 0;
  let peak = 1;
  let maxDrawdown = 0;
  const sell = (price: number) => {
    cash = units * price * (1 - fee);
    units = 0;
    trades++;
    if (cash > cost) wins++;
  };
  for (let i = 0; i < prices.length; i++) {
    const price = prices[i];
    const d = decide(i, units > 0, entry);
    if (d === "buy" && units === 0) {
      units = cash / price;
      cost = cash;
      entry = price;
      cash = 0;
    } else if (d === "sell" && units > 0) sell(price);
    const equity = units > 0 ? units * price * (1 - fee) : cash;
    peak = Math.max(peak, equity);
    maxDrawdown = Math.max(maxDrawdown, 1 - equity / peak);
  }
  const openAtEnd = units > 0;
  if (openAtEnd) sell(prices[prices.length - 1]);
  return { strategy: s, finalMultiple: cash, trades, winRate: trades ? wins / trades : null, maxDrawdown, openAtEnd };
}

export function backtestAll(weekly: PricePoint[], fee: number): BacktestResult[] {
  return STRATEGIES.map((s) => backtest(weekly, fee, s));
}

export type VerdictKind = "best" | "hold" | "holdOnly" | "none";

/**
 * Plain-words answer: an active strategy (maCross / bollinger / dip) beat both cash and hold → "best"; one made
 * money but hold did at least as well → "hold"; all active ones lost but hold made money → "holdOnly"; else "none".
 * `best` = the best active strategy.
 */
export function verdict(results: BacktestResult[]): {
  kind: VerdictKind;
  best: BacktestResult | null;
  hold: BacktestResult | null;
} {
  const hold = results.find((r) => r.strategy === "hold") ?? null;
  const best = results
    .filter((r) => r.strategy !== "cash" && r.strategy !== "hold")
    .reduce<BacktestResult | null>((b, r) => (!b || r.finalMultiple > b.finalMultiple ? r : b), null);
  const holdGain = hold ? hold.finalMultiple : 0;
  const kind: VerdictKind =
    best && best.finalMultiple > 1
      ? holdGain >= best.finalMultiple
        ? "hold"
        : "best"
      : holdGain > 1
        ? "holdOnly"
        : "none";
  return { kind, best, hold };
}

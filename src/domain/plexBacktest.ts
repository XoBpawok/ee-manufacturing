// Fee-aware backtest of simple PLEX strategies on the weekly history, all-in / all-out. Buying from a sell order is
// fee-free (at the price); selling pays the fee (price × (1 − fee)). Two starting points:
//  - "isk": you hold ISK and bet on a rise (buy PLEX, sell it later); the result is in ISK per 1 ISK;
//  - "plex": you hold PLEX and bet on a fall (sell PLEX, buy more back later); the result is in PLEX per 1 PLEX.
// Equity is marked in the base currency (ISK: PLEX at the net sale price; PLEX: ISK at the fee-free buy-back price).
// A position still away from the base at the end is closed at the last price and counted as a trade (`openAtEnd`).
import { bands, sma } from "./plexSeries";
import type { PricePoint } from "./plexTypes";

/** Rise needed just to get even holding ISK: buy, then sell with `fee` (0.13 → ≈ +14.9%). */
export function breakEven(fee: number): number {
  return 1 / (1 - fee) - 1;
}

/** Fall needed just to get even holding PLEX: sell with `fee`, buy back fee-free (0.13 → 13%). */
export function breakEvenDown(fee: number): number {
  return fee;
}

export type Base = "isk" | "plex";
/**
 * cash = stay in the base currency; hold = switch at the start and stay (ISK base: buy and hold PLEX; PLEX base:
 * sell and hold ISK); dip = buy the dip (ISK base); shortDip = sell after a fall, buy back lower (PLEX base).
 */
export type Strategy = "cash" | "hold" | "maCross" | "bollinger" | "dip" | "shortDip";
export const STRATEGIES: Record<Base, Strategy[]> = {
  isk: ["cash", "hold", "maCross", "bollinger", "dip"],
  plex: ["cash", "hold", "maCross", "bollinger", "shortDip"],
};

export interface Params {
  /** maCross: fast / slow SMA, weeks. */
  fast: number;
  slow: number;
  /** bollinger: window, weeks, and width in σ. */
  bandN: number;
  bandK: number;
  /**
   * dip: buy `dipPct` below the max of the last `dipLookback` weeks, sell `takePct` above the entry.
   * shortDip: sell `dipPct` below that max (the fall has started), buy back `takePct` below the sale price.
   */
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
  /** Final amount of the base currency per 1 at the start. */
  finalMultiple: number;
  /** Round trips: away from the base currency and back. */
  trades: number;
  /** Share of round trips that returned more than they took; null without trades. */
  winRate: number | null;
  /** Largest fall of equity (in the base currency) from its peak, 0..1. */
  maxDrawdown: number;
  openAtEnd: boolean;
}

/**
 * `holding` = holding PLEX; `entry` / `exit` = price of the last buy / sale (0 = none yet); `since` = index of the last
 * trade (0 = none).
 */
type Decide = (i: number, holding: boolean, entry: number, exit: number, since: number) => "buy" | "sell" | null;

/** Highest price of the last `n` weeks before `i`, not looking back past the last trade (a new fall must start). */
const recentMax = (prices: number[], i: number, n: number, since: number) =>
  Math.max(...prices.slice(Math.max(0, i - n, since), i));

function rules(prices: number[], s: Strategy, p: Params): Decide {
  switch (s) {
    case "cash":
      return () => null;
    case "hold":
      return (i, holding) => (i === 0 ? (holding ? "sell" : "buy") : null);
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
      return (i, holding, entry, _exit, since) => {
        if (holding) return prices[i] >= entry * (1 + p.takePct) ? "sell" : null;
        if (i === 0 || i === since) return null;
        return prices[i] <= (1 - p.dipPct) * recentMax(prices, i, p.dipLookback, since) ? "buy" : null;
      };
    case "shortDip":
      return (i, holding, _entry, exit, since) => {
        if (!holding) return exit > 0 && prices[i] <= exit * (1 - p.takePct) ? "buy" : null;
        if (i === 0 || i === since) return null;
        return prices[i] <= (1 - p.dipPct) * recentMax(prices, i, p.dipLookback, since) ? "sell" : null;
      };
  }
}

export function backtest(
  weekly: PricePoint[],
  fee: number,
  s: Strategy,
  over: Partial<Params> = {},
  base: Base = "isk",
): BacktestResult {
  const prices = weekly.map((w) => w.price);
  const decide = rules(prices, s, { ...DEFAULT_PARAMS, ...over });
  let inPlex = base === "plex";
  let plex = inPlex ? 1 : 0;
  let isk = inPlex ? 0 : 1;
  let entry = inPlex && prices.length ? prices[0] : 0;
  let exit = 0;
  let since = 0;
  /** Base amount when the current round trip left the base currency. */
  let before = 1;
  let trades = 0;
  let wins = 0;
  let peak = 1;
  let maxDrawdown = 0;
  const amount = (price: number) =>
    base === "isk" ? (inPlex ? plex * price * (1 - fee) : isk) : inPlex ? plex : isk / price;
  const away = () => inPlex !== (base === "plex");
  const trade = (price: number, d: "buy" | "sell") => {
    const leaving = !away();
    if (leaving) before = amount(price);
    if (d === "buy") {
      plex = isk / price;
      isk = 0;
      inPlex = true;
      entry = price;
    } else {
      isk = plex * price * (1 - fee);
      plex = 0;
      inPlex = false;
      exit = price;
    }
    if (!leaving) {
      trades++;
      if (amount(price) > before) wins++;
    }
  };
  for (let i = 0; i < prices.length; i++) {
    const d = decide(i, inPlex, entry, exit, since);
    if ((d === "buy" && !inPlex) || (d === "sell" && inPlex)) {
      trade(prices[i], d);
      since = i;
    }
    const equity = amount(prices[i]);
    peak = Math.max(peak, equity);
    maxDrawdown = Math.max(maxDrawdown, 1 - equity / peak);
  }
  const openAtEnd = prices.length > 0 && away();
  if (openAtEnd) trade(prices[prices.length - 1], inPlex ? "sell" : "buy");
  const finalMultiple = prices.length ? (base === "isk" ? isk : plex) : 1;
  return { strategy: s, finalMultiple, trades, winRate: trades ? wins / trades : null, maxDrawdown, openAtEnd };
}

export function backtestAll(weekly: PricePoint[], fee: number, base: Base = "isk"): BacktestResult[] {
  return STRATEGIES[base].map((s) => backtest(weekly, fee, s, {}, base));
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

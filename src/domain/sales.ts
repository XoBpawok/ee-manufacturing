/**
 * Units sold, as tracked by CI between order snapshots (scripts/sales-tracker.mjs):
 * a lower bound — orders that sell out between runs or sit beyond the first page are missed.
 */
export interface SalesData {
  /** Last tracker run (ms). */
  updatedAt: number;
  /** First tracker run (ms) — windows longer than the history are incomplete. */
  startedAt: number;
  /** itemId → units sold over the last [24 h, 7 d, 30 d]; items without sales are absent. */
  items: Map<number, [number, number, number]>;
  /** itemId → sale prices over the same windows (null: no sale with a known price there). */
  prices: Map<number, (SalePrices | null)[]>;
  /**
   * itemId → probable sales over the same windows: orders that vanished before they could
   * expire (bought out or cancelled). Not in `items`; items without any are absent.
   */
  probable: Map<number, [number, number, number]>;
  /** itemId → VWAP and units of every deal (confirmed and probable) over the last 7 days. */
  real: Map<number, RealPrice>;
}

export interface RealPrice {
  vwap: number;
  units: number;
}

/**
 * Units one sell order sold between two tracker runs, at its price. Several buyers may hide in
 * one deal: the game shows no single trades. `at` = the run that saw it (the sale happened in
 * the ~6 h before).
 */
export interface SaleDeal {
  at: number;
  units: number;
  price: number;
  /** The order vanished before it could expire: bought out — or cancelled. */
  probable: boolean;
}

/** Prices tracked units sold at (each sell order fills at its own price). */
export interface SalePrices {
  avg: number;
  min: number;
  max: number;
}

const DAY = 86_400_000;
export const SALES_WINDOW_DAYS = [1, 7, 30] as const;

/** Days of tracked history (0 before the second run). */
export function historyDays(sales: SalesData): number {
  return Math.max(0, (sales.updatedAt - sales.startedAt) / DAY);
}

/** Units sold over the three windows; zeros when tracked but nothing sold, null without history. */
export function soldUnits(sales: SalesData | null | undefined, itemId: number): [number, number, number] | null {
  if (!sales || historyDays(sales) <= 0) return null;
  return sales.items.get(itemId) ?? [0, 0, 0];
}

/** Sale prices over the three windows; null without any tracked priced sale. */
export function soldPrices(sales: SalesData | null | undefined, itemId: number): (SalePrices | null)[] | null {
  if (!sales || historyDays(sales) <= 0) return null;
  return sales.prices.get(itemId) ?? null;
}

/** Observed sales per day: last 7 days (or the shorter history); null below a day of history. */
export function observedPerDay(sales: SalesData | null | undefined, itemId: number): number | null {
  const sold = soldUnits(sales, itemId);
  if (!sold || !sales) return null;
  const days = historyDays(sales);
  if (days < 1) return null;
  return sold[1] / Math.min(7, days);
}

/**
 * Demand estimate: the larger of two lower bounds (order-based and tracked 7-day sales);
 * null when neither is known.
 */
export function bestPerDay(estimated: number | null, observed: number | null): number | null {
  return estimated == null ? observed : observed == null ? estimated : Math.max(estimated, observed);
}

/** Probable sales (vanished orders) over the three windows; null without any. */
export function probableUnits(sales: SalesData | null | undefined, itemId: number): [number, number, number] | null {
  return sales?.probable.get(itemId) ?? null;
}

/**
 * The real sale price: to sell one has to list no higher than the cheapest order, and the
 * market paid the 7-day VWAP — so the lower of the two. Without deals: the cheapest order
 * ("ask-fallback"); with neither: null.
 */
export function realSellPrice(
  ask: number | null | undefined,
  real: Pick<RealPrice, "vwap"> | undefined,
): { price: number; basis: "real" | "ask-fallback" } | null {
  if (!real) return ask == null ? null : { price: ask, basis: "ask-fallback" };
  return { price: ask == null ? real.vwap : Math.min(ask, real.vwap), basis: "real" };
}

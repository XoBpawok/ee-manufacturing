import type { Book } from "./orderbook";

// Market supply in days: how long the market needs to absorb what is already listed.
// Sales per day are a lower bound, so the days are an upper bound.

export interface SupplyInfo {
  /** Player units on sale (no NPC, no corp stock). */
  units: number;
  orders: number;
  /** Only the loaded pages were counted and more exist: the true supply is larger. */
  atLeast: boolean;
  /** Unlimited NPC orders: supply in days makes no sense. */
  unlimited: boolean;
  /** When the summary was swept (ms). */
  at?: number;
}

/** Supply of a book: the summary of all pages, or the loaded orders when there is none. */
export function bookSupply(book: Book | undefined): SupplyInfo | null {
  if (!book) return null;
  let visible = 0;
  let visibleOrders = 0;
  let npc = false;
  for (const o of book.orders) {
    if (o.corp) continue;
    if (o.npc || !Number.isFinite(o.remaining)) {
      npc = true;
      continue;
    }
    visible += o.remaining;
    visibleOrders++;
  }
  const s = book.supply;
  if (!s) return { units: visible, orders: visibleOrders, atLeast: book.hasMore, unlimited: npc };
  const out: SupplyInfo = {
    units: Math.max(s.units, visible),
    orders: Math.max(s.orders, visibleOrders),
    // Truncated sweep, or an older summary below what page 1 shows while more pages exist.
    atLeast: !!s.partial || (visible > s.units && book.hasMore),
    unlimited: npc || !!s.unlimited,
  };
  if (s.at != null) out.at = s.at;
  return out;
}

function usable(s: SupplyInfo | null, perDay: number | null): s is SupplyInfo {
  return s != null && !s.unlimited && perDay != null && perDay > 0;
}

/** Days the market needs to absorb the current supply; null when unknown. */
export function supplyDays(s: SupplyInfo | null, perDay: number | null): number | null {
  return usable(s, perDay) ? s.units / perDay! : null;
}

/** Days to sell a batch: `min` if always the cheapest order, `max` if last in the queue. */
export function batchDays(
  qty: number,
  s: SupplyInfo | null,
  perDay: number | null,
): { min: number; max: number } | null {
  if (!usable(s, perDay)) return null;
  return { min: qty / perDay!, max: (s.units + qty) / perDay! };
}

export function formatDays(d: number): string {
  return d < 1 ? "1" : d < 10 ? d.toFixed(1) : String(Math.round(d));
}

/** ≤ 3 days sells fast, ≥ 30 the market is flooded. */
export function supplyTone(days: number | null): "success" | "danger" | undefined {
  if (days == null) return undefined;
  if (days <= 3) return "success";
  if (days >= 30) return "danger";
  return undefined;
}

/** "X–Y" days, or one number when both ends format the same. */
export function formatDayRange(r: { min: number; max: number }): string {
  const a = formatDays(r.min);
  const b = formatDays(r.max);
  return a === b ? a : `${a}–${b}`;
}

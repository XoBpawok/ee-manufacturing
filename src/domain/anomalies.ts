// Anomalously cheap sell orders: someone listed an item far below what it normally sells
// for (a misclick, a quick dump). Worth buying out — and they distort the rating while
// they last.
//
// "Normal" price = the lower of two references:
//  - book: median price of the orders above the cheap cluster (first page of the book);
//  - weekly: echoes.mobi weekly average trade price without outliers (prices.json).
// The lower one is used so a discount is never inflated: a stale weekly average of a
// market that really dropped is outvoted by the book, and a thin book by the weekly.

import type { Book, SellOrder } from "./orderbook";

export type ReferenceSource = "book" | "weekly";

export interface Anomaly {
  itemId: number;
  /** The cheap player orders, cheapest first. */
  orders: SellOrder[];
  /** Units on them. */
  units: number;
  /** ISK to buy all of them. */
  cost: number;
  avgPrice: number;
  /** Normal price the discount is measured against. */
  reference: number;
  referenceSource: ReferenceSource;
  /** Median of the orders above the cluster (null: no other orders on the page). */
  bookReference: number | null;
  weekly: number | null;
  /** 1 − avgPrice / reference. */
  discount: number;
  /** Newest listing time among the cheap orders (ms), if known. */
  newestIssuedAt?: number;
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/**
 * Finds the cluster of anomalously cheap orders at the bottom of a book: the largest k
 * (at most half of the loaded orders, or the single order of a one-order book) such that
 * the k-th cheapest order costs ≤ `threshold` × the normal price of the rest and the
 * (k+1)-th does not. NPC orders
 * (fixed price, unlimited) are never anomalies and end the cluster.
 * @param threshold max price / normal price, e.g. 0.5 = at least half off.
 */
export function findAnomaly(
  itemId: number,
  book: Book | undefined,
  weekly: number | null,
  threshold: number,
): Anomaly | null {
  const orders = book?.orders ?? [];
  const n = orders.length;
  if (n === 0) return null;
  const w = weekly != null && weekly > 0 ? weekly : null;
  const maxK = Math.max(1, Math.floor(n / 2));
  let best: { k: number; bookRef: number | null; ref: number; source: ReferenceSource } | null = null;
  for (let k = 1; k <= maxK; k++) {
    const last = orders[k - 1];
    if (last.npc || !Number.isFinite(last.remaining)) break;
    const rest = orders.slice(k);
    const bookRef = rest.length > 0 ? median(rest.map((o) => o.price)) : null;
    const source: ReferenceSource | null =
      bookRef == null ? (w == null ? null : "weekly") : w == null || bookRef <= w ? "book" : "weekly";
    if (source == null) continue;
    const ref = source === "book" ? bookRef! : w!;
    // The cluster must end at a real gap: the next order is not cheap itself.
    const cut = threshold * ref;
    if (last.price <= cut && (rest.length === 0 || rest[0].price > cut)) best = { k, bookRef, ref, source };
  }
  if (!best) return null;

  const cheap = orders.slice(0, best.k);
  let units = 0;
  let cost = 0;
  let newest: number | undefined;
  for (const o of cheap) {
    units += o.remaining;
    cost += o.remaining * o.price;
    if (o.issuedAt != null) newest = newest == null ? o.issuedAt : Math.max(newest, o.issuedAt);
  }
  if (units <= 0) return null;
  const avgPrice = cost / units;
  return {
    itemId,
    orders: cheap,
    units,
    cost,
    avgPrice,
    reference: best.ref,
    referenceSource: best.source,
    bookReference: best.bookRef,
    weekly: w,
    discount: 1 - avgPrice / best.ref,
    newestIssuedAt: newest,
  };
}

/**
 * Profit from buying the cheap orders out and relisting them at the normal price, after
 * selling fees. An upper bound: it assumes every unit sells at the reference price.
 */
export function flipProfit(a: Anomaly, saleFee: number): number {
  return a.units * a.reference * (1 - saleFee) - a.cost;
}

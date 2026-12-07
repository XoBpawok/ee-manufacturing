import { describe, expect, it } from "vitest";
import { findAnomaly, flipProfit } from "./anomalies";
import type { Book, SellOrder } from "./orderbook";

let id = 1;
const o = (price: number, remaining: number, issuedAt?: number): SellOrder => ({
  id: id++,
  price,
  remaining,
  entered: remaining,
  stationId: 0,
  npc: false,
  issuedAt,
});
const npc = (price: number): SellOrder => ({ ...o(price, Infinity), entered: Infinity, npc: true });
const book = (...orders: SellOrder[]): Book => ({ orders, hasMore: false });

describe("findAnomaly", () => {
  it("flags one order far below the rest of the book", () => {
    const a = findAnomaly(1, book(o(1e6, 1), o(10e6, 2), o(10.5e6, 1), o(11e6, 3)), null, 0.5)!;
    expect(a.orders).toHaveLength(1);
    expect(a.units).toBe(1);
    expect(a.reference).toBe(10.5e6); // median of the rest
    expect(a.referenceSource).toBe("book");
    expect(a.discount).toBeCloseTo(1 - 1 / 10.5);
  });

  it("finds a cluster of several cheap orders", () => {
    const a = findAnomaly(1, book(o(1e6, 1), o(2e6, 2), o(10e6, 1), o(11e6, 1), o(12e6, 1)), null, 0.5)!;
    expect(a.orders.map((x) => x.price)).toEqual([1e6, 2e6]);
    expect(a.units).toBe(3);
    expect(a.cost).toBe(5e6);
    expect(a.reference).toBe(11e6);
  });

  it("ignores an ordinary spread", () => {
    expect(findAnomaly(1, book(o(9e6, 1), o(10e6, 1), o(11e6, 1), o(12e6, 1)), null, 0.5)).toBeNull();
  });

  it("does not call more than half of the book an anomaly", () => {
    // Three cheap of four: that is the market, not an anomaly.
    expect(findAnomaly(1, book(o(1e6, 1), o(1e6, 1), o(1e6, 1), o(10e6, 1)), null, 0.5)).toBeNull();
  });

  it("uses the weekly average for a one-order book", () => {
    const a = findAnomaly(1, book(o(1e6, 1)), 10e6, 0.5)!;
    expect(a.referenceSource).toBe("weekly");
    expect(a.reference).toBe(10e6);
    expect(a.bookReference).toBeNull();
    expect(findAnomaly(1, book(o(1e6, 1)), null, 0.5)).toBeNull();
  });

  it("takes the lower reference: a stale weekly average does not inflate the discount", () => {
    // The market dropped to ~2M; the weekly average still says 10M.
    expect(findAnomaly(1, book(o(1.8e6, 1), o(2e6, 1), o(2.1e6, 1)), 10e6, 0.5)).toBeNull();
    // A thin, overpriced book is outvoted by the weekly average.
    const a = findAnomaly(1, book(o(1e6, 1), o(50e6, 1)), 3e6, 0.5)!;
    expect(a.referenceSource).toBe("weekly");
    expect(a.reference).toBe(3e6);
  });

  it("never flags NPC orders", () => {
    expect(findAnomaly(1, book(npc(1e6), o(10e6, 1), o(11e6, 1)), null, 0.5)).toBeNull();
  });

  it("reports the newest listing time of the cluster", () => {
    const a = findAnomaly(1, book(o(1e6, 1, 100), o(2e6, 1, 300), o(10e6, 1), o(10e6, 1), o(10e6, 1)), null, 0.5)!;
    expect(a.newestIssuedAt).toBe(300);
  });
});

describe("flipProfit", () => {
  it("relists at the reference price minus fees", () => {
    const a = findAnomaly(1, book(o(1e6, 2), o(10e6, 1), o(10e6, 1)), null, 0.5)!;
    expect(flipProfit(a, 0)).toBe(2 * 10e6 - 2e6);
    expect(flipProfit(a, 0.13)).toBeCloseTo(2 * 10e6 * 0.87 - 2e6);
  });
});

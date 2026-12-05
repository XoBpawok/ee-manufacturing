import { describe, expect, it } from "vitest";
import { fillFromOrders, salesPerDay, soldFromOrder, type SellOrder } from "./orderbook";

const o = (price: number, remaining: number, entered = remaining): SellOrder => ({
  id: price,
  price,
  remaining,
  entered,
  stationId: 1,
  npc: false,
});

describe("fillFromOrders", () => {
  it("walks the book from the cheapest order", () => {
    const r = fillFromOrders([o(30, 10), o(10, 2), o(20, 3)], 6);
    // 2×10 + 3×20 + 1×30
    expect(r).toEqual({ filled: 6, cost: 110, avgPrice: 110 / 6, ordersUsed: 3 });
  });

  it("reports a partial fill when the book is too thin", () => {
    const r = fillFromOrders([o(10, 2), o(20, 1)], 10);
    expect(r.filled).toBe(3);
    expect(r.cost).toBe(40);
  });

  it("handles unlimited (NPC) orders", () => {
    const r = fillFromOrders([o(5, Infinity, Infinity)], 1000);
    expect(r).toEqual({ filled: 1000, cost: 5000, avgPrice: 5, ordersUsed: 1 });
  });

  it("returns null avg for an empty book", () => {
    expect(fillFromOrders([], 5)).toEqual({ filled: 0, cost: 0, avgPrice: null, ordersUsed: 0 });
  });
});

describe("soldFromOrder", () => {
  it("is entered − remaining, 0 for unlimited", () => {
    expect(soldFromOrder(o(1, 2, 5))).toBe(3);
    expect(soldFromOrder(o(1, Infinity, Infinity))).toBe(0);
  });
});

describe("salesPerDay", () => {
  const DAY = 86_400_000;
  const now = 100 * DAY;
  const aged = (remaining: number, entered: number, ageDays: number): SellOrder => ({
    ...o(1, remaining, entered),
    issuedAt: now - ageDays * DAY,
  });

  it("is units sold over the age of the oldest player order", () => {
    // 3 + 1 sold, oldest listed 4 days ago → 1/day
    const book = { orders: [aged(2, 5, 4), aged(0, 1, 2)], hasMore: false };
    expect(salesPerDay(book, now)).toBeCloseTo(1);
  });

  it("treats orders younger than a day as a day old", () => {
    const book = { orders: [aged(0, 6, 0.25)], hasMore: false };
    expect(salesPerDay(book, now)).toBe(6);
  });

  it("ignores NPC and undated orders; null when nothing to judge by", () => {
    const npc = { ...aged(Infinity, Infinity, 3), npc: true };
    expect(salesPerDay({ orders: [npc, o(1, 0, 9)], hasMore: false }, now)).toBeNull();
    expect(salesPerDay(undefined, now)).toBeNull();
    expect(salesPerDay({ orders: [aged(4, 4, 2)], hasMore: false }, now)).toBe(0);
  });
});

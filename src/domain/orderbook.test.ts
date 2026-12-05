import { describe, expect, it } from "vitest";
import { fillFromOrders, soldFromOrder, type SellOrder } from "./orderbook";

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

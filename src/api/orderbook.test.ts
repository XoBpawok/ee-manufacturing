import { describe, expect, it } from "vitest";
import { parseOrderBook } from "./orderbook";

describe("parseOrderBook", () => {
  it("keeps sell orders sorted by price, maps unlimited/NPC volume to Infinity", () => {
    const book = parseOrderBook({
      has_more: true,
      orders: [
        { order_id: 1, bid: 0, price: 20, vol_remaining: 2, vol_entered: 4, station_id: 1 },
        { order_id: 2, bid: 1, price: 5, vol_remaining: 9, vol_entered: 9, station_id: 1 },
        { order_id: 3, bid: 0, price: 10, vol_remaining: null, vol_remaining_unlimited: true, vol_entered: null, vol_entered_unlimited: true, station_id: 2, npc: true },
      ],
    });
    expect(book.orders.map((o) => o.price)).toEqual([10, 20]);
    expect(book.orders[0]).toMatchObject({ remaining: Infinity, entered: Infinity, npc: true });
    expect(book.orders[1]).toMatchObject({ remaining: 2, entered: 4, stationId: 1 });
    expect(book.hasMore).toBe(true);
  });

  it("handles a refused/empty response", () => {
    expect(parseOrderBook({ orders: [] })).toMatchObject({ orders: [], hasMore: false });
  });
});

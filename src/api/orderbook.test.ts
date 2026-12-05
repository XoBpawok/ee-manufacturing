import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchAllBooks, parseOrderBook } from "./orderbook";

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

describe("fetchAllBooks", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("loads every book, reports progress, keeps the snapshot book when a request fails", async () => {
    vi.stubGlobal("fetch", async (url: string) => {
      const id = Number(url.match(/orderbook\/(\d+)\//)![1]);
      if (id === 102) return { ok: false, status: 500 } as Response;
      return {
        ok: true,
        status: 200,
        json: async () => ({ orders: [{ order_id: id, bid: 0, price: id, vol_remaining: 1, vol_entered: 1, station_id: 1 }] }),
      } as unknown as Response;
    });
    const fallback = new Map([[102, { orders: [], hasMore: false }]]);
    const progress: number[] = [];
    const { snapshot, failed } = await fetchAllBooks([101, 102, 103], fallback, (d) => progress.push(d));
    expect(failed).toBe(1);
    expect(snapshot.books.get(101)!.orders[0].price).toBe(101);
    expect(snapshot.books.get(102)).toBe(fallback.get(102));
    expect(snapshot.books.get(103)!.orders[0].price).toBe(103);
    expect(progress[progress.length - 1]).toBe(3);
  });

  it("stops requesting once cancelled", async () => {
    let calls = 0;
    vi.stubGlobal("fetch", async () => {
      calls++;
      return { ok: true, status: 200, json: async () => ({ orders: [] }) } as unknown as Response;
    });
    const ids = Array.from({ length: 100 }, (_, i) => 500 + i);
    await fetchAllBooks(ids, null, () => {}, () => calls >= 10);
    expect(calls).toBeLessThan(30);
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";
import { decodeBook, encodeBook, fetchAllBooks, mergePages, parseOrderBook, parseSnapshot } from "./orderbook";

describe("parseOrderBook", () => {
  it("keeps sell orders sorted by price, maps unlimited/NPC volume to Infinity", () => {
    const book = parseOrderBook({
      has_more: true,
      orders: [
        { order_id: 1, bid: 0, price: 20, vol_remaining: 2, vol_entered: 4, station_id: 1 },
        { order_id: 2, bid: 1, price: 5, vol_remaining: 9, vol_entered: 9, station_id: 1 },
        {
          order_id: 3,
          bid: 0,
          price: 10,
          vol_remaining: null,
          vol_remaining_unlimited: true,
          vol_entered: null,
          vol_entered_unlimited: true,
          station_id: 2,
          npc: true,
        },
      ],
    });
    expect(book.orders.map((o) => o.price)).toEqual([10, 20]);
    expect(book.orders[0]).toMatchObject({ remaining: Infinity, entered: Infinity, npc: true });
    expect(book.orders[1]).toMatchObject({ remaining: 2, entered: 4, stationId: 1 });
    expect(book.hasMore).toBe(true);
  });

  it("reads issue_date as UTC", () => {
    const book = parseOrderBook({
      orders: [
        {
          order_id: 1,
          bid: 0,
          price: 1,
          vol_remaining: 1,
          vol_entered: 2,
          station_id: 1,
          issue_date: "2026-12-04T13:26:18",
        },
      ],
    });
    expect(book.orders[0].issuedAt).toBe(Date.UTC(2026, 11, 4, 13, 26, 18));
  });

  it("handles a refused/empty response", () => {
    expect(parseOrderBook({ orders: [] })).toMatchObject({ orders: [], hasMore: false });
  });
});

describe("parseSnapshot", () => {
  it("reads entered/issued, and old two-field orders without them", () => {
    const { books } = parseSnapshot({
      fetched_at: "2026-12-05T00:00:00Z",
      books: {
        "7": {
          m: 0,
          o: [
            [10, 2, 5, 1_700_000_000],
            [11, 3],
            [12, -1],
            [13, 1, 1, -1],
          ],
        },
      },
    });
    const [a, b, npc, undated] = books.get(7)!.orders;
    expect(a).toMatchObject({ remaining: 2, entered: 5, issuedAt: 1_700_000_000_000 });
    expect(b).toMatchObject({ remaining: 3, entered: 3, issuedAt: undefined });
    expect(npc).toMatchObject({ remaining: Infinity, npc: true, issuedAt: undefined });
    expect(undated.issuedAt).toBeUndefined();
  });
});

describe("fetchAllBooks", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("loads every book, retries failures, keeps the snapshot book when a request keeps failing", async () => {
    vi.useFakeTimers();
    const calls = new Map<number, number>();
    vi.stubGlobal("fetch", async (url: string) => {
      const id = Number(url.match(/orderbook\/(\d+)\//)![1]);
      calls.set(id, (calls.get(id) ?? 0) + 1);
      if (id === 102) return { ok: false, status: 500, headers: new Headers() } as Response;
      if (id === 104 && calls.get(id)! <= 2) throw new TypeError("network error");
      return {
        ok: true,
        status: 200,
        json: async () => ({
          orders: [{ order_id: id, bid: 0, price: id, vol_remaining: 1, vol_entered: 1, station_id: 1 }],
        }),
      } as unknown as Response;
    });
    const fallback = new Map([[102, { orders: [], hasMore: false }]]);
    const progress: number[] = [];
    const run = fetchAllBooks([101, 102, 103, 104], fallback, (d) => progress.push(d));
    await vi.runAllTimersAsync();
    const { snapshot, failed } = await run;
    vi.useRealTimers();
    expect(failed).toBe(1);
    expect(snapshot.books.get(101)!.orders[0].price).toBe(101);
    expect(snapshot.books.get(102)).toBe(fallback.get(102));
    expect(snapshot.books.get(103)!.orders[0].price).toBe(103);
    // A network error is retried: the third request succeeds.
    expect(snapshot.books.get(104)!.orders[0].price).toBe(104);
    expect(calls.get(104)).toBe(3);
    // 500: 1 + 4 retries, then the second pass does it again.
    expect(calls.get(102)).toBe(10);
    expect(progress[progress.length - 1]).toBe(4);
  });

  it("stops requesting once cancelled", async () => {
    let calls = 0;
    vi.stubGlobal("fetch", async () => {
      calls++;
      return { ok: true, status: 200, json: async () => ({ orders: [] }) } as unknown as Response;
    });
    const ids = Array.from({ length: 100 }, (_, i) => 500 + i);
    await fetchAllBooks(
      ids,
      null,
      () => {},
      () => calls >= 10,
    );
    expect(calls).toBeLessThan(30);
  });
});

describe("encodeBook / decodeBook", () => {
  it("round-trips a book in the snapshot format (order ids become positions, stations are lost)", () => {
    const book = {
      hasMore: true,
      orders: [
        { id: 7, price: 5, remaining: Infinity, entered: Infinity, stationId: 1, npc: true },
        { id: 9, price: 10, remaining: 3, entered: 8, stationId: 2, npc: false, issuedAt: 1_765_000_000_000 },
        { id: 11, price: 12, remaining: 4, entered: 4, stationId: 2, npc: false },
      ],
    };
    const raw = encodeBook(book);
    expect(raw).toEqual({
      m: 1,
      o: [
        [5, -1],
        [10, 3, 8, 1_765_000_000],
        [12, 4, 4, -1],
      ],
    });
    expect(decodeBook(raw)).toEqual({
      hasMore: true,
      orders: [
        { id: 0, price: 5, remaining: Infinity, entered: Infinity, stationId: 0, npc: true, issuedAt: undefined },
        { id: 1, price: 10, remaining: 3, entered: 8, stationId: 0, npc: false, issuedAt: 1_765_000_000_000 },
        { id: 2, price: 12, remaining: 4, entered: 4, stationId: 0, npc: false, issuedAt: undefined },
      ],
    });
  });
});

describe("supply from the summary", () => {
  const summary = {
    swept_at: "2026-12-09T19:04:08+00:00",
    order_count: 202,
    volume: 184057,
    unlimited_orders: 0,
    npc_orders: 0,
    npc_volume: null,
  };

  it("takes player volume and order count of all pages", () => {
    expect(parseOrderBook({ orders: [], summary }).supply).toEqual({
      units: 184057,
      orders: 202,
      at: Date.parse(summary.swept_at),
      unlimited: false,
    });
  });

  it("subtracts NPC orders and flags unlimited ones", () => {
    const s = parseOrderBook({
      orders: [],
      summary: { ...summary, npc_volume: 50, npc_orders: 2, unlimited_orders: 1 },
    }).supply;
    expect(s).toMatchObject({ units: 184007, orders: 200, unlimited: true });
  });

  it("has no supply without a summary", () => {
    expect(parseOrderBook({ orders: [] }).supply).toBeUndefined();
  });

  it("merged pages keep page 0's supply", () => {
    const p0 = parseOrderBook({ orders: [], summary, has_more: true });
    const p1 = parseOrderBook({ orders: [] });
    expect(mergePages([p0, p1]).supply).toEqual(p0.supply);
  });

  it("round-trips through the snapshot format", () => {
    const book = {
      orders: [],
      hasMore: false,
      supply: { units: 10, orders: 3, at: 1_700_000_000_000, unlimited: false },
    };
    expect(decodeBook(encodeBook(book)).supply).toEqual(book.supply);
    const npc = { orders: [], hasMore: false, supply: { units: 0, orders: 0, unlimited: true } };
    expect(decodeBook(encodeBook(npc)).supply).toEqual({ units: 0, orders: 0, unlimited: true });
    expect(decodeBook({ m: 0, o: [] }).supply).toBeUndefined();
  });
});

describe("supply edge cases", () => {
  it("ignores a malformed v instead of throwing", () => {
    for (const v of [5, {}, [1, 2], [1, "x", 3], null]) {
      const raw = { m: 0, o: [[10, 1]], v } as unknown as Parameters<typeof decodeBook>[0];
      expect(decodeBook(raw).supply).toBeUndefined();
      expect(decodeBook(raw).orders).toHaveLength(1);
    }
  });

  it("a truncated summary is a lower bound and round-trips", () => {
    const s = parseOrderBook({ orders: [], summary: { volume: 100, order_count: 200, truncated: true } }).supply;
    expect(s?.partial).toBe(true);
    expect(decodeBook(encodeBook({ orders: [], hasMore: true, supply: s })).supply?.partial).toBe(true);
  });
});

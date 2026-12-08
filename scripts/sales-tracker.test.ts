import { describe, expect, it } from "vitest";
import { advance, marketFiles, summarize } from "./sales-tracker.mjs";

const H = 3_600_000;
const T0 = Date.UTC(2026, 11, 1, 0);
const at = (hours: number) => new Date(T0 + hours * H).toISOString();
const sec = (hours: number) => Math.round((T0 + hours * H) / 1000);

type Orders = Record<
  string,
  [number, number, number] | [number, number, number, number] | [number, number, number, number, number]
>;
type Books = Record<string, [number, number, number, number]>;
const obs = (hours: number, orders: Orders, failed: number[] = [], books?: Books) => ({
  fetched_at: at(hours),
  failed,
  orders,
  ...(books ? { books } : {}),
});

describe("sales tracker", () => {
  it("first run only records state; later runs count sold increases", () => {
    let s = advance(null, obs(0, { 1: [7, 3, sec(-50)] }));
    expect(s.started_at).toBe(at(0));
    expect(summarize(s).items).toEqual({});

    s = advance(s, obs(6, { 1: [7, 5, sec(-50)] })); // +2 on a known order
    expect(summarize(s).items).toEqual({ 7: [2, 2, 2] });
  });

  it("counts a new order fully only if it was listed after the previous run", () => {
    let s = advance(null, obs(0, {}));
    s = advance(
      s,
      obs(6, {
        2: [7, 4, sec(3)], // listed between runs → 4 sold in this interval
        3: [7, 9, sec(-100)], // old order just reached page 0 → unknown when sold
      }),
    );
    expect(summarize(s).items).toEqual({ 7: [4, 4, 4] });
  });

  it("splits windows by age and drops buckets older than 31 days", () => {
    let s = advance(null, obs(0, { 1: [7, 0, sec(-1)] }));
    s = advance(s, obs(6, { 1: [7, 1, sec(-1)] })); // 1 sold at h6
    s = advance(s, obs(6 + 24 * 3, { 1: [7, 3, sec(-1)] })); // +2 three days later
    s = advance(s, obs(6 + 24 * 3 + 6, { 1: [7, 6, sec(-1)] })); // +3 six hours later
    expect(summarize(s).items).toEqual({ 7: [5, 6, 6] });

    s = advance(s, obs(6 + 24 * 40, { 1: [7, 6, sec(-1)] }));
    expect(Object.keys(s.buckets)).toHaveLength(0);
    expect(summarize(s).items).toEqual({});
  });

  it("keeps previous orders of items whose request failed", () => {
    let s = advance(null, obs(0, { 1: [7, 1, sec(-1)], 2: [8, 0, sec(-1)] }));
    s = advance(s, obs(6, { 2: [8, 0, sec(-1)] }, [7])); // item 7 failed
    expect(s.orders[1]).toEqual([7, 1, sec(-1)]);
    s = advance(s, obs(12, { 1: [7, 4, sec(-1)], 2: [8, 0, sec(-1)] }));
    expect(summarize(s).items).toEqual({ 7: [3, 3, 3] });
  });

  it("records sale prices: average, lowest and highest per window", () => {
    let s = advance(null, obs(0, { 1: [7, 0, sec(-1), 100], 2: [7, 0, sec(-1), 120] }));
    s = advance(s, obs(6, { 1: [7, 3, sec(-1), 100], 2: [7, 1, sec(-1), 120] })); // 3×100 + 1×120
    s = advance(s, obs(6 + 24 * 3, { 1: [7, 5, sec(-1), 90], 2: [7, 1, sec(-1), 120] })); // 2×90, days later
    const sum = summarize(s);
    expect(sum.items).toEqual({ 7: [2, 6, 6] });
    expect(sum.prices[7][0]).toEqual([90, 90, 90]);
    expect(sum.prices[7][1]).toEqual([(300 + 120 + 180) / 6, 90, 120]);
    expect(JSON.parse(JSON.stringify(s))).toEqual(s); // state stays plain JSON
  });

  it("reads states and observations from before prices were tracked", () => {
    // Old state: 3-element orders, numeric bucket.
    let s = advance(null, obs(0, { 1: [7, 0, sec(-1)] }));
    s = advance(s, obs(6, { 1: [7, 2, sec(-1)] }));
    expect(s.buckets[at(6)]).toEqual({ 7: 2 });
    expect(summarize(s).prices).toEqual({});
    // Next run has prices: units add up, the price covers only the priced units.
    s = advance(s, obs(12, { 1: [7, 3, sec(-1), 50] }));
    const sum = summarize(s);
    expect(sum.items).toEqual({ 7: [3, 3, 3] });
    expect(sum.prices[7]).toEqual([
      [50, 50, 50],
      [50, 50, 50],
      [50, 50, 50],
    ]);
  });

  it("keeps every priced deal in the item's market file, newest first, dropping old ones", () => {
    let s = advance(null, obs(0, { 1: [7, 0, sec(-1), 100], 2: [8, 0, sec(-1)] }));
    s = advance(s, obs(6, { 1: [7, 3, sec(-1), 100], 2: [8, 2, sec(-1)] })); // item 8 has no price → no deal
    s = advance(s, obs(12, { 1: [7, 4, sec(-1), 95], 5: [7, 2, sec(8), 90] }));
    expect(marketFiles(s)[7].deals).toEqual([
      [sec(12), 1, 95],
      [sec(12), 2, 90],
      [sec(6), 3, 100],
    ]);
    expect(marketFiles(s)[8]).toBeUndefined();
    s = advance(s, obs(12 + 24 * 32, {}));
    expect(s.deals).toEqual({});
    expect(marketFiles(s)).toEqual({});
  });
});

describe("vanished orders", () => {
  it("counts an order that vanished before expiry as a probable sale of its remaining units", () => {
    let s = advance(null, obs(0, { 1: [7, 2, sec(-24), 100, 5] }, [], { 7: [0, 100, 100, 5] }));
    s = advance(s, obs(6, {}, [], { 7: [0, 120, 120, 3] }));
    expect(summarize(s).items).toEqual({}); // not a confirmed sale
    expect(summarize(s).probable).toEqual({ 7: [5, 5, 5] });
    expect(s.deals[7]).toEqual([[sec(6), 5, 100, 1]]);
    expect(summarize(s).real).toEqual({ 7: [100, 5] });
  });

  it("does not count an order that vanished at the age it may have expired", () => {
    let s = advance(null, obs(0, { 1: [7, 0, sec(-6.5 * 24 + 1), 100, 5] }, [], { 7: [0, 100, 100, 5] }));
    s = advance(s, obs(6, {}, [], {}));
    expect(summarize(s).probable).toEqual({});
  });

  it("does not count an order that may have been pushed off page 1", () => {
    let s = advance(null, obs(0, { 1: [7, 0, sec(-10), 300, 5] }, [], { 7: [1, 300, 100, 50] }));
    s = advance(s, obs(6, {}, [], { 7: [1, 250, 90, 60] })); // has_more, 300 > lastPrice 250
    expect(summarize(s).probable).toEqual({});
  });

  it("does not count vanished orders of an item whose request failed", () => {
    let s = advance(null, obs(0, { 1: [7, 0, sec(-10), 100, 5] }, [], { 7: [0, 100, 100, 5] }));
    s = advance(s, obs(6, {}, [7], {}));
    expect(summarize(s).probable).toEqual({});
  });

  it("ignores vanished orders from a state written before remaining was tracked", () => {
    let s = advance(null, obs(0, { 1: [7, 0, sec(-10), 100] }));
    s = advance(s, obs(6, {}, [], {}));
    expect(summarize(s).probable).toEqual({});
  });

  it("real price = VWAP of confirmed and probable deals over 7 days", () => {
    // confirmed 2 @ 100 (order 1 sells 2), probable 2 @ 80 (order 2 vanishes) → (200 + 160) / 4 = 90
    let s = advance(
      null,
      obs(0, { 1: [7, 0, sec(-1), 100, 9], 2: [7, 0, sec(-1), 80, 2] }, [], { 7: [0, 100, 80, 11] }),
    );
    s = advance(s, obs(6, { 1: [7, 2, sec(-1), 100, 7] }, [], { 7: [0, 100, 100, 7] }));
    expect(summarize(s).real).toEqual({ 7: [90, 4] });
  });
});

describe("cheapest ask history", () => {
  it("records the cheapest ask only when it changes, plus once a day", () => {
    let s = advance(null, obs(0, {}, [], { 7: [0, 100, 100, 5] }));
    s = advance(s, obs(6, {}, [], { 7: [0, 100, 100, 5] })); // same → no point
    s = advance(s, obs(12, {}, [], { 7: [0, 100, 90, 8] })); // changed
    s = advance(s, obs(36, {}, [], { 7: [0, 100, 90, 8] })); // same, but ≥ 24 h since the last point
    expect(s.asks[7]).toEqual([
      [sec(0), 100, 5],
      [sec(12), 90, 8],
      [sec(36), 90, 8],
    ]);
  });

  it("does not write a point when only the volume changed", () => {
    let s = advance(null, obs(0, {}, [], { 7: [0, 100, 100, 5] }));
    s = advance(s, obs(6, {}, [], { 7: [0, 100, 100, 4] }));
    expect(s.asks[7]).toEqual([[sec(0), 100, 5]]);
  });

  it("marks an item that left the market with a zero point, once", () => {
    let s = advance(null, obs(0, {}, [], { 7: [0, 100, 100, 5] }));
    s = advance(s, obs(6, {}, [], {}));
    s = advance(s, obs(12, {}, [], {}));
    expect(s.asks[7]).toEqual([
      [sec(0), 100, 5],
      [sec(6), 0, 0],
    ]);
  });

  it("writes no ask point for an item whose request failed", () => {
    let s = advance(null, obs(0, {}, [], { 7: [0, 100, 100, 5] }));
    s = advance(s, obs(6, {}, [7], {}));
    expect(s.asks[7]).toEqual([[sec(0), 100, 5]]);
  });

  it("keeps asks from observations without books untouched", () => {
    let s = advance(null, obs(0, {}, [], { 7: [0, 100, 100, 5] }));
    s = advance(s, obs(6, {}));
    expect(s.asks[7]).toEqual([[sec(0), 100, 5]]);
  });

  it("market files hold 30 days of asks, oldest first, and drop items without data", () => {
    let s = advance(null, obs(0, {}, [], { 7: [0, 100, 100, 5], 8: [0, 50, 50, 1] }));
    s = advance(s, obs(24 * 25, {}, [], { 7: [0, 100, 90, 5], 8: [0, 50, 50, 1] }));
    s = advance(s, obs(24 * 31, {}, [], { 7: [0, 100, 80, 5], 8: [0, 50, 50, 1] }));
    const files = marketFiles(s);
    expect(files[7].asks).toEqual([
      [sec(24 * 25), 90, 5],
      [sec(24 * 31), 80, 5],
    ]);
    expect(files[7].deals).toEqual([]);
    expect(files[7].updated_at).toBe(at(24 * 31));
    expect(files[7].started_at).toBe(at(0));
    expect(files[8].asks).toEqual([
      [sec(24 * 25), 50, 1],
      [sec(24 * 31), 50, 1],
    ]); // daily points keep the line going
  });
});

import { describe, expect, it } from "vitest";
import type { Book } from "./orderbook";
import { order } from "./testBooks";
import { batchDays, bookSupply, formatDayRange, formatDays, supplyDays, supplyTone, type SupplyInfo } from "./supply";

const page = (hasMore = false): Book => ({ orders: [order(10, 20), order(11, 10)], hasMore });
const info = (units: number, extra: Partial<SupplyInfo> = {}): SupplyInfo => ({
  units,
  orders: 1,
  atLeast: false,
  unlimited: false,
  ...extra,
});

describe("bookSupply", () => {
  it("is null without a book", () => {
    expect(bookSupply(undefined)).toBeNull();
  });

  it("takes the summary total of all pages", () => {
    const s = bookSupply({ ...page(true), supply: { units: 500, orders: 40, at: 1000 } });
    expect(s).toEqual({ units: 500, orders: 40, atLeast: false, unlimited: false, at: 1000 });
  });

  it("uses what page 1 shows when the older summary is smaller", () => {
    const s = bookSupply({ ...page(), supply: { units: 10, orders: 1 } });
    expect(s?.units).toBe(30);
    expect(s?.orders).toBe(2);
  });

  it("falls back to the loaded orders, at least when more pages exist", () => {
    expect(bookSupply(page(true))).toMatchObject({ units: 30, orders: 2, atLeast: true });
    expect(bookSupply(page(false))).toMatchObject({ units: 30, atLeast: false });
  });

  it("never counts corp stock or NPC orders; NPC makes it unlimited", () => {
    const book: Book = {
      orders: [{ ...order(5, 100), corp: true }, order(10, 20), order(50, Infinity)],
      hasMore: false,
    };
    expect(bookSupply(book)).toMatchObject({ units: 20, orders: 1, unlimited: true });
  });

  it("is unlimited when the summary says so", () => {
    expect(bookSupply({ ...page(), supply: { units: 5, orders: 1, unlimited: true } })?.unlimited).toBe(true);
  });
});

describe("supplyDays", () => {
  it("divides units by sales per day", () => {
    expect(supplyDays(info(100), 10)).toBe(10);
    expect(supplyDays(info(0), 10)).toBe(0);
  });

  it("is null without sales, supply or with unlimited NPC supply", () => {
    expect(supplyDays(info(100), 0)).toBeNull();
    expect(supplyDays(info(100), null)).toBeNull();
    expect(supplyDays(null, 10)).toBeNull();
    expect(supplyDays(info(100, { unlimited: true }), 10)).toBeNull();
  });
});

describe("batchDays", () => {
  it("ranges from always-cheapest to end of the queue", () => {
    expect(batchDays(5, info(100), 10)).toEqual({ min: 0.5, max: 10.5 });
  });

  it("is null without sales", () => {
    expect(batchDays(5, info(100), 0)).toBeNull();
    expect(batchDays(5, null, 10)).toBeNull();
  });
});

describe("supplyTone", () => {
  it("green up to 3 days, red from 30", () => {
    expect(supplyTone(3)).toBe("success");
    expect(supplyTone(30)).toBe("danger");
    expect(supplyTone(10)).toBeUndefined();
    expect(supplyTone(null)).toBeUndefined();
  });
});

describe("formatDays", () => {
  it("rounds like the limit card", () => {
    expect(formatDays(0.4)).toBe("1");
    expect(formatDays(2.34)).toBe("2.3");
    expect(formatDays(12.6)).toBe("13");
  });
});

describe("formatDayRange", () => {
  it("shows one number when both ends round the same", () => {
    expect(formatDayRange({ min: 0.5, max: 10.5 })).toBe("1–11");
    expect(formatDayRange({ min: 0.2, max: 0.6 })).toBe("1");
  });
});

describe("bookSupply lower bounds", () => {
  it("is at least when the summary was truncated", () => {
    expect(bookSupply({ ...page(true), supply: { units: 500, orders: 40, partial: true } })?.atLeast).toBe(true);
  });

  it("is at least when the older summary is smaller than page 1 and more pages exist", () => {
    expect(bookSupply({ ...page(true), supply: { units: 10, orders: 1 } })?.atLeast).toBe(true);
    expect(bookSupply({ ...page(false), supply: { units: 10, orders: 1 } })?.atLeast).toBe(false);
  });
});

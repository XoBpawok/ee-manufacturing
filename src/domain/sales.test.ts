import { describe, expect, it } from "vitest";
import { realSellPrice } from "./sales";
import { parseSales } from "../api/sales";

describe("realSellPrice", () => {
  it("takes the lower of the cheapest ask and the 7-day VWAP", () => {
    expect(realSellPrice(100, { vwap: 90 })).toEqual({ price: 90, basis: "real" });
    expect(realSellPrice(80, { vwap: 90 })).toEqual({ price: 80, basis: "real" });
  });

  it("falls back to the cheapest ask without deals", () => {
    expect(realSellPrice(100, undefined)).toEqual({ price: 100, basis: "ask-fallback" });
  });

  it("uses the VWAP when nothing is on the market", () => {
    expect(realSellPrice(null, { vwap: 90 })).toEqual({ price: 90, basis: "real" });
  });

  it("is null without ask and deals", () => {
    expect(realSellPrice(null, undefined)).toBeNull();
  });
});

describe("parseSales", () => {
  it("reads files from before probable sales and real prices were tracked", () => {
    const s = parseSales({
      updated_at: "2026-12-07T00:00:00Z",
      started_at: "2026-12-05T00:00:00Z",
      items: { 7: [1, 2, 3] },
    });
    expect(s.probable.size).toBe(0);
    expect(s.real.size).toBe(0);
  });

  it("reads probable sales and real prices", () => {
    const s = parseSales({
      updated_at: "2026-12-07T00:00:00Z",
      started_at: "2026-12-05T00:00:00Z",
      items: {},
      probable: { 7: [1, 2, 3] },
      real: { 7: [90, 4] },
    });
    expect(s.probable.get(7)).toEqual([1, 2, 3]);
    expect(s.real.get(7)).toEqual({ vwap: 90, units: 4 });
  });
});

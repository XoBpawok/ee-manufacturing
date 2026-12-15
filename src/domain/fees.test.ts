import { describe, expect, it } from "vitest";
import {
  channelFeeFraction,
  channelFeePct,
  DEFAULT_SALE_FEES,
  netSale,
  parseSaleFees,
  saleFeeFraction,
  saleProfit,
} from "./fees";

describe("saleFeeFraction", () => {
  it("is 0 when fees are off", () => {
    expect(saleFeeFraction({ ...DEFAULT_SALE_FEES, enabled: false })).toBe(0);
  });

  it("market = sales tax + broker fee", () => {
    expect(saleFeeFraction({ ...DEFAULT_SALE_FEES, enabled: true })).toBeCloseTo(0.13);
  });

  it("contract = contract fee only", () => {
    expect(saleFeeFraction({ ...DEFAULT_SALE_FEES, enabled: true, channel: "contract" })).toBeCloseTo(0.04);
  });

  it("caps at 100%", () => {
    expect(saleFeeFraction({ ...DEFAULT_SALE_FEES, enabled: true, salesTaxPct: 90, brokerPct: 20 })).toBe(1);
  });
});

describe("saleFeeFraction with undercut", () => {
  it("compounds with the fees: 1 − (1 − fees)(1 − undercut)", () => {
    expect(saleFeeFraction({ ...DEFAULT_SALE_FEES, enabled: true, undercutPct: 10 })).toBeCloseTo(1 - 0.87 * 0.9);
  });

  it("works alone when fees are zero", () => {
    expect(
      saleFeeFraction({ ...DEFAULT_SALE_FEES, enabled: true, channel: "contract", contractPct: 0, undercutPct: 5 }),
    ).toBeCloseTo(0.05);
  });

  it("is ignored while the switch is off", () => {
    expect(saleFeeFraction({ ...DEFAULT_SALE_FEES, enabled: false, undercutPct: 20 })).toBe(0);
  });
});

describe("netSale", () => {
  it("subtracts the fee share", () => {
    expect(netSale(1000, 0.13)).toBeCloseTo(870);
  });
});

describe("parseSaleFees", () => {
  it("defaults on garbage", () => {
    expect(parseSaleFees(null)).toEqual(DEFAULT_SALE_FEES);
    expect(parseSaleFees("x")).toEqual(DEFAULT_SALE_FEES);
  });

  it("keeps valid fields, replaces invalid ones", () => {
    expect(parseSaleFees({ enabled: true, channel: "nope", salesTaxPct: 8, brokerPct: -5, contractPct: "8" })).toEqual({
      enabled: true,
      channel: "market",
      salesTaxPct: 8,
      brokerPct: 0,
      contractPct: 4,
      undercutPct: 0,
    });
  });

  it("clamps the undercut to 0..50", () => {
    expect(parseSaleFees({ undercutPct: 80 }).undercutPct).toBe(50);
    expect(parseSaleFees({ undercutPct: -3 }).undercutPct).toBe(0);
  });
});

describe("saleProfit", () => {
  it("(net price − unit cost) × qty", () => {
    expect(saleProfit(1000, 600, 3, 0.13)).toBeCloseTo((870 - 600) * 3);
  });

  it("null without a price or cost", () => {
    expect(saleProfit(null, 600, 1, 0)).toBeNull();
    expect(saleProfit(1000, null, 1, 0)).toBeNull();
  });
});

describe("channelFeeFraction (batches: always the channel fee)", () => {
  const off = { ...DEFAULT_SALE_FEES, enabled: false, undercutPct: 10 };

  it("ignores the fees switch: market = tax + broker", () => {
    expect(channelFeeFraction(off, "market", false)).toBeCloseTo(0.13);
  });

  it("contract = contract fee", () => {
    expect(channelFeeFraction(off, "contract", false)).toBeCloseTo(0.04);
  });

  it("adds the undercut only when asked", () => {
    expect(channelFeeFraction(off, "market", true)).toBeCloseTo(1 - 0.87 * 0.9);
  });

  it("channelFeePct = the channel's rate in %", () => {
    expect(channelFeePct(DEFAULT_SALE_FEES, "market")).toBe(13);
    expect(channelFeePct(DEFAULT_SALE_FEES, "contract")).toBe(4);
  });
});

import { describe, expect, it } from "vitest";
import { DEFAULT_SALE_FEES } from "./fees";
import {
  addLine,
  addSale,
  batchDates,
  batchTotals,
  parseBatch,
  removeLine,
  splitLine,
  updateLine,
  type Batch,
  type CostLine,
} from "./batches";

const fees = { ...DEFAULT_SALE_FEES, enabled: false, undercutPct: 10 };

function line(id: string, qty: number, unitPrice: number, kind: CostLine["kind"] = "material"): CostLine {
  return { id, kind, itemId: 1, name: "Tritanium", qty, unitPrice, marketPrice: unitPrice };
}

function batch(over: Partial<Batch> = {}): Batch {
  return {
    v: 1,
    itemId: 99,
    name: "Thing",
    quantity: 10,
    createdAt: "2026-12-15T10:00:00.000Z",
    note: "",
    lines: [line("a", 4, 100), line("b", 1, 600)],
    sales: [],
    ...over,
  };
}

describe("batchTotals", () => {
  it("cost, unit cost and the breakeven with the channel fee (switch off, no undercut)", () => {
    const t = batchTotals(batch(), 150, fees);
    expect(t.cost).toBe(1000);
    expect(t.unitCost).toBe(100);
    expect(t.breakeven).toBeCloseTo(100 / 0.87);
    expect(t.feePct).toBe(13);
  });

  it("nothing sold: the forecast covers all units, with fee and undercut", () => {
    const t = batchTotals(batch(), 150, fees);
    expect(t.remaining).toBe(10);
    expect(t.forecast).toBeCloseTo(10 * 150 * 0.87 * 0.9);
    expect(t.revenue).toBe(0);
    expect(t.realizedProfit).toBe(0);
    expect(t.expectedProfit).toBeCloseTo(10 * 150 * 0.87 * 0.9 - 1000);
    expect(t.status).toBe("unsold");
  });

  it("a sale: revenue net of its own fee, realized profit against the unit cost", () => {
    const b = batch({
      sales: [{ id: "s", date: "2026-12-15", qty: 4, unitPrice: 200, channel: "market", feePct: 13 }],
    });
    const t = batchTotals(b, 150, fees);
    expect(t.revenue).toBeCloseTo(800 * 0.87);
    expect(t.realizedProfit).toBeCloseTo(800 * 0.87 - 400);
    expect(t.remaining).toBe(6);
    expect(t.status).toBe("selling");
  });

  it("oversold: nothing remains, no negative forecast", () => {
    const b = batch({
      sales: [{ id: "s", date: "2026-12-15", qty: 12, unitPrice: 200, channel: "market", feePct: 13 }],
    });
    const t = batchTotals(b, 150, fees);
    expect(t.remaining).toBe(0);
    expect(t.oversold).toBe(true);
    expect(t.forecast).toBe(0);
    expect(t.status).toBe("sold");
    expect(t.realizedProfit).toBeCloseTo(2400 * 0.87 - 1000);
  });

  it("no sell price and units left: forecast and expected profit unknown", () => {
    const t = batchTotals(batch(), null, fees);
    expect(t.forecast).toBeNull();
    expect(t.expectedProfit).toBeNull();
  });

  it("no sell price but all sold: expected profit is the actual one", () => {
    const b = batch({
      sales: [{ id: "s", date: "2026-12-15", qty: 10, unitPrice: 200, channel: "market", feePct: 0 }],
    });
    expect(batchTotals(b, null, fees).expectedProfit).toBe(1000);
  });

  it("quantity 0: per-unit figures unknown, never Infinity/NaN", () => {
    const t = batchTotals(batch({ quantity: 0 }), 150, fees);
    expect(t.unitCost).toBeNull();
    expect(t.breakeven).toBeNull();
    expect(t.realizedProfit).toBeNull();
  });
});

describe("parseBatch", () => {
  it("never throws on garbage", () => {
    for (const raw of [null, undefined, 5, "x", { lines: "x", sales: 3 }]) {
      const b = parseBatch(raw);
      expect(b.lines).toEqual([]);
      expect(b.sales).toEqual([]);
      expect(b.v).toBe(1);
    }
  });

  it("drops lines with non-numeric amounts and clamps negatives to 0", () => {
    const b = parseBatch({
      itemId: 5,
      quantity: 3,
      lines: [
        { id: "a", kind: "material", name: "A", qty: "5", unitPrice: 1 },
        { id: "b", kind: "other", name: "B", qty: -2, unitPrice: 10 },
        { kind: "bogus", name: "C", qty: 1, unitPrice: 1 },
      ],
    });
    expect(b.lines).toHaveLength(1);
    expect(b.lines[0]).toMatchObject({ id: "b", qty: 0, unitPrice: 10 });
    expect(b.itemId).toBe(5);
  });

  it("gives an id to a line without one", () => {
    const b = parseBatch({ lines: [{ kind: "other", name: "Ship", qty: 1, unitPrice: 5 }] });
    expect(b.lines[0].id).toBeTruthy();
  });

  it("round-trips a valid batch", () => {
    const b = batch({ sales: [{ id: "s", date: "2026-12-15", qty: 1, unitPrice: 5, channel: "contract", feePct: 4 }] });
    expect(parseBatch(JSON.parse(JSON.stringify(b)))).toEqual(b);
  });
});

describe("line operations", () => {
  it("splitLine: 10 → 7 + 3 at the same price, the new line right after", () => {
    const b = batch({ lines: [line("a", 10, 5), line("z", 1, 1)] });
    const s = splitLine(b, "a", 3);
    expect(s.lines.map((l) => [l.qty, l.unitPrice])).toEqual([
      [7, 5],
      [3, 5],
      [1, 1],
    ]);
    expect(s.lines[1].id).not.toBe("a");
  });

  it("splitLine: nothing to split off → unchanged", () => {
    const b = batch({ lines: [line("a", 10, 5)] });
    expect(splitLine(b, "a", 10)).toBe(b);
    expect(splitLine(b, "a", 0)).toBe(b);
  });

  it("updateLine / addLine / removeLine", () => {
    let b = updateLine(batch(), "a", { unitPrice: 120 });
    expect(b.lines[0].unitPrice).toBe(120);
    b = addLine(b, { kind: "other", name: "Delivery", qty: 1, unitPrice: 50 });
    expect(b.lines).toHaveLength(3);
    b = removeLine(b, "b");
    expect(b.lines.map((l) => l.name)).toEqual(["Tritanium", "Delivery"]);
  });

  it("addSale gives the sale an id", () => {
    const b = addSale(batch(), { date: "2026-12-15", qty: 1, unitPrice: 5, channel: "market", feePct: 13 });
    expect(b.sales[0].id).toBeTruthy();
  });
});

describe("batchTotals with % lines in Other", () => {
  // 10 units, fixed cost 1000; fees 13%, undercut 10%.
  const pctLine = (id: string, pct: number, pctOf: "sale" | "profit"): CostLine => ({
    id,
    kind: "other",
    name: "Middleman",
    qty: 1,
    unitPrice: 0,
    pct,
    pctOf,
  });
  const withPct = (lines: CostLine[], over: Partial<Batch> = {}) =>
    batch({ lines: [line("a", 4, 100), line("b", 1, 600), ...lines], ...over });

  it("% of the sale: not a fixed cost; the breakeven covers fee and %", () => {
    const t = batchTotals(withPct([pctLine("m", 5, "sale")]), 150, fees);
    expect(t.cost).toBe(1000);
    expect(t.salePct).toBe(5);
    expect(t.breakeven).toBeCloseTo(100 / (1 - 0.13 - 0.05));
    const gross = 10 * 150 * 0.9;
    expect(t.saleBase).toBeCloseTo(gross);
    expect(t.intermediary).toBeCloseTo(0.05 * gross);
    expect(t.expectedProfit).toBeCloseTo(gross * 0.87 - 0.05 * gross - 1000);
  });

  it("% of the profit: taken from the profit, the breakeven unchanged", () => {
    const t = batchTotals(withPct([pctLine("m", 20, "profit")]), 150, fees);
    const pre = 10 * 150 * 0.9 * 0.87 - 1000;
    expect(t.breakeven).toBeCloseTo(100 / 0.87);
    expect(t.profitBase).toBeCloseTo(pre);
    expect(t.intermediary).toBeCloseTo(0.2 * pre);
    expect(t.expectedProfit).toBeCloseTo(0.8 * pre);
  });

  it("% of the profit is nothing when there is a loss", () => {
    const t = batchTotals(withPct([pctLine("m", 20, "profit")]), 50, fees);
    expect(t.intermediary).toBe(0);
    expect(t.expectedProfit).toBeCloseTo(10 * 50 * 0.9 * 0.87 - 1000);
  });

  it("both kinds: % of profit counts after the % of the sale", () => {
    const t = batchTotals(withPct([pctLine("s", 5, "sale"), pctLine("p", 20, "profit")]), 150, fees);
    const gross = 10 * 150 * 0.9;
    const pre = gross * 0.87 - 0.05 * gross - 1000;
    expect(t.expectedProfit).toBeCloseTo(0.8 * pre);
  });

  it("realized profit on sales: % of sale gross, then % of what is left", () => {
    const b = withPct([pctLine("s", 5, "sale"), pctLine("p", 20, "profit")], {
      sales: [{ id: "x", date: "2026-12-15", qty: 4, unitPrice: 200, channel: "market", feePct: 13 }],
    });
    const t = batchTotals(b, null, fees);
    const pre = 800 * 0.87 - 400 - 0.05 * 800;
    expect(t.realizedProfit).toBeCloseTo(0.8 * pre);
  });

  it("parseBatch keeps pct (0..100) and its base; old salePct reads as % of the sale", () => {
    const b = parseBatch({
      lines: [
        { id: "m", kind: "other", name: "M", qty: 1, unitPrice: 0, pct: 150, pctOf: "profit" },
        { id: "o", kind: "other", name: "O", qty: 1, unitPrice: 0, salePct: 7 },
      ],
    });
    expect(b.lines[0]).toMatchObject({ pct: 100, pctOf: "profit" });
    expect(b.lines[1]).toMatchObject({ pct: 7, pctOf: "sale" });
  });
});

describe("batch dates", () => {
  const sale = (id: string, date: string, qty: number) => ({
    id,
    date,
    qty,
    unitPrice: 1,
    channel: "market" as const,
    feePct: 0,
  });

  it("closedAt = the date of the sale that sold the last unit (sales in date order)", () => {
    const b = batch({
      createdAt: "2026-12-01T10:00:00.000Z",
      sales: [sale("c", "2026-12-09", 3), sale("a", "2026-12-03", 4), sale("b", "2026-12-05", 6)],
    });
    const d = batchDates(b);
    expect(d.firstSaleAt).toBe("2026-12-03");
    expect(d.lastSaleAt).toBe("2026-12-09");
    expect(d.closedAt).toBe("2026-12-05"); // 4 + 6 ≥ 10
    expect(d.daysToClose).toBe(4); // Dec 1 → Dec 5
  });

  it("not fully sold: no close date; days open counted to now", () => {
    const b = batch({ createdAt: "2026-12-01T10:00:00.000Z", sales: [sale("a", "2026-12-03", 4)] });
    const d = batchDates(b, new Date("2026-12-11T09:00:00.000Z"));
    expect(d.closedAt).toBeNull();
    expect(d.daysToClose).toBeNull();
    expect(d.daysOpen).toBe(10);
  });

  it("no sales: no sale dates", () => {
    const d = batchDates(batch({ createdAt: "2026-12-01T10:00:00.000Z" }), new Date("2026-12-01T12:00:00.000Z"));
    expect(d).toMatchObject({ firstSaleAt: null, lastSaleAt: null, closedAt: null, daysOpen: 0 });
  });

  it("quantity 0: never closed", () => {
    expect(batchDates(batch({ quantity: 0, sales: [sale("a", "2026-12-03", 1)] })).closedAt).toBeNull();
  });
});

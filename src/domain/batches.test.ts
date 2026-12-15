import { describe, expect, it } from "vitest";
import { DEFAULT_SALE_FEES } from "./fees";
import {
  addLine,
  addSale,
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

describe("batchTotals with an intermediary's % of the sale", () => {
  // 10 units, fixed cost 1000; a middleman takes 5% of every sale (of the gross price).
  const mid: CostLine = { id: "m", kind: "other", name: "Middleman", qty: 1, unitPrice: 0, salePct: 5 };
  const withMid = (over: Partial<Batch> = {}) => batch({ lines: [line("a", 4, 100), line("b", 1, 600), mid], ...over });

  it("the % line is not a fixed cost; the breakeven covers fee and %", () => {
    const t = batchTotals(withMid(), 150, fees);
    expect(t.cost).toBe(1000);
    expect(t.unitCost).toBe(100);
    expect(t.salePct).toBe(5);
    expect(t.breakeven).toBeCloseTo(100 / (1 - 0.13 - 0.05));
  });

  it("forecast: the % of the expected gross (after undercut) is paid out", () => {
    const t = batchTotals(withMid(), 150, fees);
    const gross = 10 * 150 * 0.9;
    expect(t.intermediary).toBeCloseTo(0.05 * gross);
    expect(t.expectedProfit).toBeCloseTo(gross * 0.87 - 0.05 * gross - 1000);
  });

  it("sales: the % of each sale's gross amount", () => {
    const b = withMid({
      sales: [{ id: "s", date: "2026-12-15", qty: 4, unitPrice: 200, channel: "market", feePct: 13 }],
    });
    const t = batchTotals(b, null, fees);
    expect(t.realizedProfit).toBeCloseTo(800 * 0.87 - 400 - 0.05 * 800);
    expect(t.intermediary).toBeCloseTo(0.05 * 800); // the rest unknown without a price
  });

  it("parseBatch keeps salePct (0..100)", () => {
    const b = parseBatch({ lines: [{ id: "m", kind: "other", name: "M", qty: 1, unitPrice: 0, salePct: 150 }] });
    expect(b.lines[0].salePct).toBe(100);
  });
});

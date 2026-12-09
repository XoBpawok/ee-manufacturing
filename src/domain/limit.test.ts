import { describe, expect, it } from "vitest";
import type { GameData, Recipe } from "../api/types";
import { order } from "./testBooks";
import type { Books } from "./orderbook";
import { findProfitLimit } from "./limit";

// Item(1) ← 10× Mineral(3) per run, job 100 ISK, no blueprint, no skills (amend 100%).
function data(outputNumber = 1): GameData {
  const r: Recipe = {
    itemId: 1,
    blueprintId: 0,
    name: "Item",
    categoryName: "Cat",
    groupName: "G",
    groupId: 0,
    materialBase: 100,
    materialFloor: 75,
    kind: "manufacture",
    outputNumber,
    manufactureCost: 100,
    manufactureTime: 10,
    passRate: 1,
    skills: [],
    materials: [{ id: 3, name: "Mineral", type: "Mineral", quantity: 10 }],
  };
  return {
    craftables: [{ id: 1, name: "Item", groupName: "G", categoryName: "Cat" }],
    recipeByItemId: new Map([[1, r]]),
    iconByItemId: new Map(),
    skillByName: new Map(),
  };
}

function params(books: Books, netSellPrice: number, d = data()) {
  return {
    data: d,
    rootItemId: 1,
    levels: new Map(),
    materialEfficiency: null,
    books,
    priceOverrides: new Map<number, number>(),

    auto: false,
    manualBuildSet: new Set<number>(),
    netSellPrice,
  };
}

// Mineral: 20 @ 10, 20 @ 20, 20 @ 50 → run costs 100+100=200, 200, 300, 300, 600, 600.
const tiered = (): Books => new Map([[3, { orders: [order(10, 20), order(20, 20), order(50, 20)], hasMore: false }]]);

describe("findProfitLimit", () => {
  it("returns the probed profit curve, sorted, including k=1 and the limit", () => {
    const r = findProfitLimit(params(tiered(), 350))!;
    const runs = r.curve.map((c) => c.runs);
    expect(runs).toEqual([...runs].sort((a, b) => a - b));
    expect(runs[0]).toBe(1);
    const at = r.curve.find((c) => c.runs === r.runs)!;
    expect(at.qty).toBe(r.qty);
    expect(at.profit).toBe(r.profit);
    expect(r.curve[0].profit).toBe(350 - 200);
  });

  it("curve is just the first point when nothing pays", () => {
    const r = findProfitLimit(params(tiered(), 50))!;
    expect(r.status).toBe("none");
    expect(r.curve.length).toBeLessThanOrEqual(1);
  });

  it("stops at the last run whose cost is covered by the sale", () => {
    const r = findProfitLimit(params(tiered(), 350))!;
    expect(r.status).toBe("ok");
    expect(r.runs).toBe(4);
    expect(r.qty).toBe(4);
    expect(r.cost).toBe(200 + 200 + 300 + 300);
    expect(r.profit).toBe(350 * 4 - 1000);
    expect(r.firstUnitCost).toBe(200);
    expect(r.lastUnitCost).toBe(300);
    expect(r.nextUnitCost).toBe(600);
    const m = r.ingredients.find((i) => i.itemId === 3)!;
    expect(m.quantity).toBe(40);
    expect(m.maxPrice).toBe(20);
    expect(m.nextPrice).toBe(50);
    expect(m.avgPrice).toBe(15);
  });

  it("reports none when even the first run loses money", () => {
    const r = findProfitLimit(params(tiered(), 150))!;
    expect(r.status).toBe("none");
    expect(r.runs).toBe(0);
    expect(r.firstUnitCost).toBe(200);
  });

  it("stops where the market runs out", () => {
    const r = findProfitLimit(params(tiered(), 10_000))!;
    expect(r.runs).toBe(6);
    expect(r.nextUnitCost).toBeNull();
    expect(r.ingredients[0].nextPrice).toBeNull();
  });

  it("caps an unlimited supply", () => {
    const books: Books = new Map([[3, { orders: [order(10, Infinity)], hasMore: false }]]);
    const r = findProfitLimit({ ...params(books, 1000), maxRuns: 50 })!;
    expect(r.status).toBe("capped");
    expect(r.runs).toBe(50);
  });

  it("asks for deeper pages when the boundary hits unloaded orders", () => {
    const books: Books = new Map([[3, { orders: [order(10, 20)], hasMore: true }]]);
    const r = findProfitLimit(params(books, 1000))!;
    expect(r.runs).toBe(2);
    expect([...r.needsMore]).toEqual([3]);
  });

  it("works per unit when a run makes several items", () => {
    // 10 per run: a run (cost 200, then 300) pays while 10 × price ≥ its cost.
    const r = findProfitLimit(params(tiered(), 25, data(10)))!;
    expect(r.runs).toBe(2);
    expect(r.qty).toBe(20);
    expect(r.lastUnitCost).toBe(20);
  });

  it("picks the most profitable total when reverse rounding makes run costs saw", () => {
    // Reverse at 40%: 2.5 attempts a run → datacores per run 3, 2, 3, 2, … (ceil of the running total).
    // 3 @ 60, then 20 @ 100: runs cost 180, 200, 300, 200, 300, … → totals at 210 a run: +30, +40, −50, −40, …
    const d = data();
    const r0 = d.recipeByItemId.get(1)!;
    d.recipeByItemId.set(1, {
      ...r0,
      kind: "reverse",
      passRate: 0.4,
      manufactureCost: 0,
      materials: [{ id: 3, name: "Datacore", type: "Datacore", quantity: 1 }],
    });
    const books: Books = new Map([[3, { orders: [order(60, 3), order(100, 20)], hasMore: false }]]);
    const r = findProfitLimit(params(books, 210, d))!;
    expect(r.runs).toBe(2);
    expect(r.profit).toBeCloseTo(40);
    expect(r.curve.every((c) => c.profit <= r.profit + 1e-6)).toBe(true);
  });

  it("returns null without a sale price", () => {
    expect(findProfitLimit(params(tiered(), 0))).toBeNull();
  });
});

describe("findProfitLimit past market exhaustion", () => {
  // Item(1) ← 1× Comp(2) per run, no job cost; Comp: 2 on the market @10, else crafted from
  // 1× Mineral(3) @30. Runs 1–2 cost 10 each, later runs 30 (the crafted remainder).
  const d = (): GameData => {
    const mk = (itemId: number, materials: Recipe["materials"]): Recipe => ({
      itemId,
      blueprintId: 0,
      name: `I${itemId}`,
      categoryName: "Cat",
      groupName: "G",
      groupId: 0,
      materialBase: 100,
      materialFloor: 75,
      kind: "manufacture",
      outputNumber: 1,
      manufactureCost: 0,
      manufactureTime: 10,
      passRate: 1,
      skills: [],
      materials,
    });
    return {
      craftables: [],
      recipeByItemId: new Map([
        [1, mk(1, [{ id: 2, name: "Comp", type: "P", quantity: 1 }])],
        [2, mk(2, [{ id: 3, name: "Mineral", type: "Mineral", quantity: 1 }])],
      ]),
      iconByItemId: new Map(),
      skillByName: new Map(),
    };
  };
  const books = (): Books =>
    new Map([
      [2, { orders: [order(10, 2)], hasMore: false }],
      [3, { orders: [order(30, Infinity)], hasMore: false }],
    ]);

  it("keeps going with the crafted remainder when it still pays", () => {
    const r = findProfitLimit({ ...params(books(), 35, d()), maxRuns: 10 })!;
    expect(r.status).toBe("capped");
    expect(r.runs).toBe(10);
    expect(r.cost).toBe(2 * 10 + 8 * 30);
    const comp = r.ingredients.find((i) => i.itemId === 2)!;
    expect(comp.quantity).toBe(2); // the bought part only
    expect(comp.maxPrice).toBe(10);
  });

  it("stops where crafting the remainder no longer pays", () => {
    const r = findProfitLimit(params(books(), 25, d()))!;
    expect(r.status).toBe("ok");
    expect(r.runs).toBe(2);
    expect(r.nextUnitCost).toBe(30); // crafted, not "the market runs out"
  });
});

describe("findProfitLimit curve", () => {
  it("samples past the limit so the chart shows the loss side", () => {
    const r = findProfitLimit(params(tiered(), 350))!;
    // limit 4 runs, market supplies 6: samples up to 6 runs (4 × 1.5).
    expect(Math.max(...r.curve.map((c) => c.runs))).toBe(6);
    expect(r.curve[r.curve.length - 1].profit).toBeLessThan(r.profit);
  });
});

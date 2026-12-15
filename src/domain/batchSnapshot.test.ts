import { describe, expect, it } from "vitest";
import type { Recipe, Skill } from "../api/types";
import { order, unlimitedBooks, type TestData } from "./testBooks";
import { buildTree, summarizeTree, type BuildNode, type TreeParams, type TreeSummary } from "./tree";
import type { Book, Books } from "./orderbook";
import { snapshotBatch } from "./batchSnapshot";

const NOW = new Date("2026-12-15T10:00:00.000Z");

function node(over: Partial<BuildNode>): BuildNode {
  return {
    key: String(over.itemId),
    itemId: 0,
    name: "X",
    type: "Mineral",
    mode: "buy",
    craftable: false,
    recipeKind: null,
    passRate: 1,
    quantity: 0,
    ownedQty: 0,
    runs: 0,
    attempts: 0,
    unitPrice: 0,
    priceKnown: true,
    available: Infinity,
    forcedBuild: false,
    partialBuyQty: 0,
    buyCost: 0,
    jobCost: 0,
    jobTime: 0,
    isBlueprint: false,
    nodeTotal: 0,
    children: [],
    ...over,
  };
}

function summary(over: Partial<TreeSummary>): TreeSummary {
  return {
    shoppingList: [],
    categorySubtotals: [],
    jobs: [],
    totalBuyCost: 0,
    totalJobCost: 0,
    totalBlueprintCost: 0,
    grandTotal: 0,
    producedQty: 1,
    unitCraftCost: 0,
    totalTime: 0,
    manufactureTime: 0,
    reverseTime: 0,
    buyFinishedCost: null,
    savings: null,
    sellPrice: null,
    unpricedItems: [],
    feasible: true,
    relevantSkills: [],
    ownedUsed: new Map(),
    ...over,
  };
}

const mat = (itemId: number, quantity: number) => ({
  itemId,
  name: `M${itemId}`,
  type: "Mineral",
  quantity,
  unitPrice: 0,
  priceKnown: true,
  total: 0,
});

function snap(s: Partial<TreeSummary>, books: Books, opts: { tree?: BuildNode; overrides?: Map<number, number> } = {}) {
  return snapshotBatch({
    tree: opts.tree ?? node({ itemId: 1, mode: "build" }),
    summary: summary(s),
    books,
    priceOverrides: opts.overrides ?? new Map(),
    itemId: 1,
    name: "Ship",
    now: NOW,
  });
}

const book = (...orders: Book["orders"]): Book => ({ orders, hasMore: false });
const rows = (b: ReturnType<typeof snap>, kind: string) =>
  b.lines.filter((l) => l.kind === kind).map((l) => [l.qty, l.unitPrice]);

describe("snapshotBatch", () => {
  it("splits a material by the orders the book walk takes", () => {
    const b = snap({ shoppingList: [mat(3, 5)] }, new Map([[3, book(order(10, 2), order(20, 3), order(20, 4))]]));
    expect(rows(b, "material")).toEqual([
      [2, 10],
      [3, 20],
    ]);
    expect(b.lines.every((l) => l.marketPrice === l.unitPrice)).toBe(true);
  });

  it("merges orders of the same price", () => {
    const b = snap({ shoppingList: [mat(3, 5)] }, new Map([[3, book(order(10, 2), order(10, 2), order(30, 9))]]));
    expect(rows(b, "material")).toEqual([
      [4, 10],
      [1, 30],
    ]);
  });

  it("a manual override is one line at the override price", () => {
    const b = snap({ shoppingList: [mat(3, 5)] }, new Map([[3, book(order(10, 9))]]), {
      overrides: new Map([[3, 7]]),
    });
    expect(b.lines).toMatchObject([{ kind: "material", qty: 5, unitPrice: 7, override: true }]);
  });

  it("corp stock is its own line", () => {
    const corp = { ...order(10, 3), corp: true, first: true };
    const b = snap({ shoppingList: [mat(3, 5)] }, new Map([[3, book(corp, order(10, 9))]]));
    expect(b.lines.map((l) => [l.qty, l.unitPrice, !!l.corp])).toEqual([
      [3, 10, true],
      [2, 10, false],
    ]);
  });

  it("rounds an expected (fractional) need up; the extra unit beyond the book at the last price", () => {
    const b = snap({ shoppingList: [mat(3, 2.5)] }, new Map([[3, book(order(10, 1), order(12, 1.5))]]));
    expect(rows(b, "material")).toEqual([
      [1, 10],
      [2, 12],
    ]);
  });

  it("blueprints: bought nodes and the bought part of a short, crafted blueprint", () => {
    const tree = node({
      itemId: 1,
      mode: "build",
      children: [
        node({ itemId: 9001, name: "Ship Blueprint", isBlueprint: true, mode: "buy", quantity: 1 }),
        node({
          itemId: 2,
          mode: "build",
          children: [
            node({
              itemId: 9002,
              name: "Comp Blueprint",
              isBlueprint: true,
              mode: "build",
              quantity: 3,
              partialBuyQty: 2,
            }),
          ],
        }),
      ],
    });
    const b = snap(
      {},
      new Map([
        [9001, book(order(500, 1))],
        [9002, book(order(40, 2))],
      ]),
      { tree },
    );
    expect(b.lines.filter((l) => l.kind === "blueprint").map((l) => [l.itemId, l.qty, l.unitPrice])).toEqual([
      [9001, 1, 500],
      [9002, 2, 40],
    ]);
  });

  it("owned units at the cheapest non-corp order; no book → price 0", () => {
    const corp = { ...order(1, 100), corp: true, first: true };
    const b = snap(
      {
        ownedUsed: new Map([
          [3, 10],
          [4, 2],
        ]),
      },
      new Map([[3, book(corp, order(8, 5))]]),
    );
    expect(b.lines.map((l) => [l.kind, l.itemId, l.qty, l.unitPrice])).toEqual([
      ["owned", 3, 10, 8],
      ["owned", 4, 2, 0],
    ]);
  });

  it("jobs: one line per job, runs × cost per run", () => {
    const b = snap(
      { jobs: [{ itemId: 1, name: "Ship", kind: "reverse", runs: 2, jobCost: 500, jobTime: 1 }] },
      new Map(),
    );
    expect(b.lines).toMatchObject([{ kind: "job", itemId: 1, name: "Ship", qty: 2, unitPrice: 250 }]);
  });

  it("batch header: product, produced quantity, time", () => {
    const b = snap({ producedQty: 10 }, new Map());
    expect(b).toMatchObject({ v: 1, itemId: 1, name: "Ship", quantity: 10, createdAt: NOW.toISOString(), sales: [] });
  });
});

describe("snapshotBatch against a real calculation", () => {
  // Ship(1) ← 2× Component(2) ← 10× Mineral(3); blueprints 9001/9002 bought.
  function data(): TestData {
    const skillByName = new Map<string, Skill>([
      ["S", { name: "S", efficiency: [0, 0, 0, 0, 0], time: [0, 0, 0, 0, 0] }],
    ]);
    const r = (itemId: number, blueprintId: number, mat: number, q: number, cost: number): Recipe => ({
      itemId,
      blueprintId,
      name: `I${itemId}`,
      categoryName: "C",
      groupName: "G",
      groupId: 0,
      materialBase: 100,
      materialFloor: 75,
      kind: "manufacture",
      outputNumber: 1,
      manufactureCost: cost,
      manufactureTime: 10,
      passRate: 1,
      skills: ["S"],
      materials: [{ id: mat, name: `M${mat}`, type: "Mineral", quantity: q }],
    });
    const books = unlimitedBooks([
      [9001, 300],
      [9002, 20],
    ]);
    books.set(3, book(order(5, 15), order(6, 100)));
    return {
      craftables: [],
      recipeByItemId: new Map([
        [1, r(1, 9001, 2, 2, 1000)],
        [2, r(2, 9002, 3, 10, 50)],
      ]),
      books,
      iconByItemId: new Map(),
      skillByName,
    };
  }

  it("lines add up to the calculator's grand total", () => {
    const d = data();
    const params: TreeParams = {
      data: d,
      books: d.books,
      rootItemId: 1,
      desiredQty: 1,
      levels: new Map(),
      materialEfficiency: null,
      buildSet: new Set([2]),
      priceOverrides: new Map(),
    };
    const tree = buildTree(params);
    const s = summarizeTree(tree, params);
    const b = snapshotBatch({
      tree,
      summary: s,
      books: d.books,
      priceOverrides: new Map(),
      itemId: 1,
      name: "I1",
      now: NOW,
    });
    const total = b.lines.reduce((acc, l) => acc + l.qty * l.unitPrice, 0);
    expect(total).toBeCloseTo(s.grandTotal);
    expect(b.lines.some((l) => l.kind === "blueprint")).toBe(true);
  });
});

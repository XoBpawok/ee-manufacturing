import { describe, expect, it } from "vitest";
import type { GameData, Recipe } from "../api/types";
import { order, unlimitedBooks } from "./testBooks";
import type { Book, Books } from "./orderbook";
import { adviseBlueprints, advisorRefreshRoots, type AdvisorAction, type BlueprintAdvice } from "./blueprintAdvisor";

const mk = (over: Partial<Recipe> & Pick<Recipe, "itemId" | "materials">): Recipe => ({
  name: `Item ${over.itemId}`,
  categoryName: "Cat",
  groupName: "G",
  groupId: 0,
  materialBase: 100,
  materialFloor: 75,
  kind: "manufacture",
  outputNumber: 1,
  manufactureCost: 0,
  manufactureTime: 0,
  passRate: 1,
  blueprintId: 0,
  skills: [],
  ...over,
});
const gameData = (recipes: Recipe[]): GameData => ({
  craftables: [],
  recipeByItemId: new Map(recipes.map((r) => [r.itemId, r])),
  iconByItemId: new Map(),
  skillByName: new Map(),
});
const book = (orders: Book["orders"], hasMore = false): Book => ({ orders, hasMore });

// T = blueprint 100 of product 1 (raw 2 ×1); U = blueprint 200 of product 3 (raw 2 ×1), reversed
// from T ×relic + datacore 6 at 40%.
const T = 100;
const U = 200;
const product1 = mk({ itemId: 1, blueprintId: T, materials: [{ id: 2, name: "Raw", type: "Mineral", quantity: 1 }] });
const product3 = mk({ itemId: 3, blueprintId: U, materials: [{ id: 2, name: "Raw", type: "Mineral", quantity: 1 }] });
const upgrade = (relic: number) =>
  mk({
    itemId: U,
    kind: "reverse",
    passRate: 0.4,
    materials: [
      { id: T, name: "T", type: "Relic", quantity: relic },
      { id: 6, name: "Datacore", type: "Datacore", quantity: 1 },
    ],
  });

const advise = (data: GameData, books: Books, stock: [number, number][]): BlueprintAdvice[] =>
  adviseBlueprints({
    data,
    books,
    priceOverrides: new Map(),
    levels: new Map(),
    stock: new Map(stock),
    sales: null,
    saleFee: 0,
    sellBasis: "ask",
  });
const row = (rows: BlueprintAdvice[], id: number) => rows.find((r) => r.blueprintId === id)!;
const act = <K extends AdvisorAction["kind"]>(r: BlueprintAdvice, kind: K) =>
  r.actions.find((a) => a.kind === kind) as Extract<AdvisorAction, { kind: K }> | undefined;

describe("adviseBlueprints", () => {
  it("lists only manufacture blueprints", () => {
    const rows = advise(gameData([product1]), unlimitedBooks([[T, 100]]), [
      [T, 3],
      [2, 50],
    ]);
    expect(rows.map((r) => r.blueprintId)).toEqual([T]);
  });

  it("sells when building loses", () => {
    const books = unlimitedBooks([
      [T, 100],
      [1, 50],
      [2, 60],
    ]);
    const r = row(advise(gameData([product1]), books, [[T, 4]]), T);
    expect(r.actions).toEqual([{ kind: "sell", units: 4, revenue: 400 }]);
    expect(r.profit).toBe(400);
    expect(r.sellAllProfit).toBe(400);
  });

  it("builds when building pays", () => {
    const books = unlimitedBooks([
      [T, 10],
      [1, 500],
      [2, 100],
    ]);
    const r = row(advise(gameData([product1]), books, [[T, 4]]), T);
    expect(act(r, "build")).toMatchObject({ productId: 1, runs: 4, units: 4, revenue: 2000, cost: 400 });
    expect(act(r, "sell")).toBeUndefined();
    expect(r.profit).toBe(1600);
  });

  it("splits as the raw book deepens", () => {
    const books: Books = unlimitedBooks([
      [T, 300],
      [1, 500],
    ]);
    books.set(2, book([order(100, 1), order(100, 1), order(1000, 10)]));
    const r = row(advise(gameData([product1]), books, [[T, 5]]), T);
    expect(act(r, "build")?.runs).toBe(2);
    expect(act(r, "sell")?.units).toBe(3);
    expect(r.profit).toBe(1700);
  });

  it("build stops when the market runs out", () => {
    const books: Books = unlimitedBooks([[1, 500]]);
    books.set(2, book([order(100, 2)]));
    const r = row(advise(gameData([product1]), books, [[T, 5]]), T);
    expect(act(r, "build")?.runs).toBe(2);
    expect(r.kept).toBe(3);
    expect(r.profit).toBe(800);
  });

  it("keeps units nothing pays for", () => {
    const r = row(advise(gameData([product1]), unlimitedBooks([[2, 1]]), [[T, 5]]), T);
    expect(r.actions).toEqual([]);
    expect(r.kept).toBe(5);
    expect(r.profit).toBe(0);
    expect(r.sellAllProfit).toBeNull();
  });

  const upBooks = () =>
    unlimitedBooks([
      [3, 10_000],
      [2, 1],
      [6, 1],
    ]);

  it("upgrades when the higher blueprint pays", () => {
    const d = gameData([product1, product3, upgrade(5)]);
    const r = row(advise(d, upBooks(), [[T, 10]]), T);
    const up = act(r, "upgrade")!;
    expect(up).toMatchObject({ targetId: U, attempts: 2, consumed: 10, topUp: 0, pessimistic: 0 });
    expect(up.expected).toBeCloseTo(0.8);
    expect(r.kept).toBe(0);
    expect(r.profit).toBeCloseTo(0.8 * 9_999 - 2);
  });

  it("tops up only to complete one attempt", () => {
    const d = gameData([product1, product3, upgrade(10)]);
    const books = upBooks();
    books.set(T, book([order(1, Infinity)]));
    const seven = act(row(advise(d, books, [[T, 7]]), T), "upgrade")!;
    expect(seven).toMatchObject({ attempts: 1, consumed: 7, topUp: 3, topUpCost: 3 });
    const many = act(row(advise(d, books, [[T, 23]]), T), "upgrade")!;
    expect(many).toMatchObject({ attempts: 3, consumed: 23, topUp: 7, topUpCost: 7 });
  });

  it("chain does not double count owned U", () => {
    const d = gameData([product1, product3, upgrade(5)]);
    const books = upBooks();
    books.set(2, book([order(1, 1), order(20_000, 100)]));
    const rows = advise(d, books, [
      [T, 10],
      [U, 1],
    ]);
    expect(act(row(rows, U), "build")?.runs).toBe(1);
    expect(act(row(rows, T), "upgrade")).toBeUndefined();
    expect(row(rows, T).kept).toBe(10);
  });
});

describe("adviseBlueprints upgrade plan", () => {
  it("shows what a fractional expected blueprint goes to", () => {
    const d = gameData([product1, product3, upgrade(5)]);
    const books = unlimitedBooks([
      [3, 10_000],
      [2, 1],
      [6, 1],
    ]);
    const r = adviseBlueprints({
      data: d,
      books,
      priceOverrides: new Map(),
      levels: new Map(),
      stock: new Map([[T, 5]]),
      sales: null,
      saleFee: 0,
      sellBasis: "ask",
    })[0];
    const up = r.actions.find((a) => a.kind === "upgrade");
    expect(up?.kind === "upgrade" && up.plan).toEqual([
      expect.objectContaining({ kind: "build", productId: 3, runs: expect.closeTo(0.4) }),
    ]);
  });
});

describe("advisorRefreshRoots", () => {
  it("covers every upgrade target and its product, not only chosen ones", () => {
    const d = gameData([product1, product3, upgrade(5)]);
    expect(new Set(advisorRefreshRoots(d, [T]))).toEqual(new Set([T, 1, U, 3]));
  });
});

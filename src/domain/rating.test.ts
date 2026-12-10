import { describe, expect, it } from "vitest";
import type { Recipe } from "../api/types";
import { order, unlimitedBooks, type TestData } from "./testBooks";
import type { Book } from "./orderbook";
import { chainItemIds, itemSellPrice, rankCraftProfits, recipeCategories } from "./rating";
import { profitableRuns } from "./ratingLimit";

function gameData(recipes: Recipe[], prices: [number, number][]): TestData {
  return {
    craftables: [],
    recipeByItemId: new Map(recipes.map((r) => [r.itemId, r])),
    books: unlimitedBooks(prices),
    iconByItemId: new Map(),
    skillByName: new Map(),
  };
}

const noOverrides = new Map<number, number>();
const noLevels = new Map<string, number>();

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

describe("rankCraftProfits", () => {
  it("рахує вартість, прибуток, маржу й ISK/год для простого рецепту", () => {
    const widget = mk({
      itemId: 1,
      manufactureCost: 1000,
      manufactureTime: 100,
      materials: [{ id: 2, name: "Raw", type: "Mineral", quantity: 2 }],
    });
    const data = gameData(
      [widget],
      [
        [1, 5000],
        [2, 100],
      ],
    );
    const [row] = rankCraftProfits({ data, books: data.books, priceOverrides: noOverrides, levels: noLevels });
    // craftCost = (1000 + 100×2)/1 = 1200
    expect(row.craftCost).toBe(1200);
    expect(row.sellPrice).toBe(5000);
    expect(row.profit).toBe(3800);
    expect(row.margin).toBeCloseTo(3800 / 1200);
    expect(row.craftTime).toBe(100);
    expect(row.profitPerHour).toBeCloseTo(3800 / (100 / 3600));
  });

  it("комісія продажу зменшує прибуток (ціна продажу лишається ринковою)", () => {
    const widget = mk({
      itemId: 1,
      manufactureCost: 1000,
      manufactureTime: 100,
      materials: [{ id: 2, name: "Raw", type: "Mineral", quantity: 2 }],
    });
    const data = gameData(
      [widget],
      [
        [1, 5000],
        [2, 100],
      ],
    );
    const [row] = rankCraftProfits({
      data,
      books: data.books,
      priceOverrides: noOverrides,
      levels: noLevels,
      saleFee: 0.13,
    });
    expect(row.sellPrice).toBe(5000);
    expect(row.netSellPrice).toBeCloseTo(4350);
    expect(row.profit).toBeCloseTo(4350 - 1200);
    expect(row.margin).toBeCloseTo(3150 / 1200);
  });

  it("рекурсивно будує компоненти до сировини (вартість і час)", () => {
    const ship = mk({
      itemId: 1,
      manufactureCost: 1000,
      manufactureTime: 100,
      materials: [{ id: 2, name: "Comp", type: "Component", quantity: 2 }],
    });
    const comp = mk({
      itemId: 2,
      manufactureCost: 50,
      manufactureTime: 10,
      materials: [{ id: 3, name: "Min", type: "Mineral", quantity: 10 }],
    });
    const data = gameData(
      [ship, comp],
      [
        [1, 99999],
        [2, 777],
        [3, 5],
      ],
    );
    const row = rankCraftProfits({ data, books: data.books, priceOverrides: noOverrides, levels: noLevels }).find(
      (r) => r.itemId === 1,
    )!;
    // comp = (50 + 5×10)/1 = 100; ship = (1000 + 100×2)/1 = 1200
    expect(row.craftCost).toBe(1200);
    // comp time = (10 + 0×10)/1 = 10; ship time = (100 + 10×2)/1 = 120
    expect(row.craftTime).toBe(120);
  });

  it("враховує pass_rate реверсу (вартість і час діляться на passRate)", () => {
    const re = mk({
      itemId: 5,
      kind: "reverse",
      manufactureCost: 100,
      manufactureTime: 60,
      passRate: 0.5,
      materials: [{ id: 6, name: "Base", type: "Base", quantity: 1 }],
    });
    const data = gameData(
      [re],
      [
        [5, 5000],
        [6, 100],
      ],
    );
    const [row] = rankCraftProfits({ data, books: data.books, priceOverrides: noOverrides, levels: noLevels });
    // cost = (100 + 100×1)/(1×0.5) = 400; time = (60 + 0)/0.5 = 120
    expect(row.craftCost).toBe(400);
    expect(row.craftTime).toBe(120);
  });

  it("виключає предмет, якщо в ланцюгу є матеріал без ціни", () => {
    const widget = mk({
      itemId: 1,
      manufactureCost: 1000,
      materials: [{ id: 2, name: "Raw", type: "Mineral", quantity: 2 }],
    });
    // id2 has neither a recipe nor a price → known=false
    const data = gameData([widget], [[1, 5000]]);
    const rows = rankCraftProfits({ data, books: data.books, priceOverrides: noOverrides, levels: noLevels });
    expect(rows.find((r) => r.itemId === 1)).toBeUndefined();
  });

  it("без limit повертає всі рядки", () => {
    const recipes = [1, 2, 3].map((itemId) =>
      mk({ itemId, manufactureTime: 3600, materials: [{ id: 9, name: "R", type: "Mineral", quantity: 1 }] }),
    );
    const data = gameData(recipes, [
      [1, 100],
      [2, 200],
      [3, 300],
      [9, 10],
    ]);
    expect(rankCraftProfits({ data, books: data.books, priceOverrides: noOverrides, levels: noLevels })).toHaveLength(
      3,
    );
  });

  it("продажі/день і прибуток/день — з проданого в ордерах, не більше за одну лінію", () => {
    const DAY = 86_400_000;
    const now = 50 * DAY;
    const widget = mk({
      itemId: 1,
      manufactureTime: 86_400 / 4, // one line makes 4/day
      materials: [{ id: 9, name: "R", type: "Mineral", quantity: 1 }],
    });
    const data = gameData([widget], [[9, 10]]);
    const sold = (sold: number) => ({ ...order(110, 1), entered: 1 + sold, issuedAt: now - 2 * DAY });
    const rank = (n: number) => {
      data.books.set(1, { orders: [sold(n)], hasMore: false });
      return rankCraftProfits({ data, books: data.books, priceOverrides: noOverrides, levels: noLevels, asOf: now })[0];
    };
    // profit 100; 2 sold in 2 days → 1/day
    expect(rank(2)).toMatchObject({ salesPerDay: 1, profitPerDay: 100 });
    // 20 sold in 2 days → 10/day, but one line makes only 4/day
    expect(rank(20)).toMatchObject({ salesPerDay: 10, profitPerDay: 400 });
    // NPC-only book → unknown
    data.books.set(1, { orders: [order(110, Infinity)], hasMore: false });
    expect(
      rankCraftProfits({ data, books: data.books, priceOverrides: noOverrides, levels: noLevels, asOf: now })[0],
    ).toMatchObject({ salesPerDay: null, profitPerDay: null });
  });

  it("запас ринку в днях = запас ÷ продажі/день", () => {
    const DAY = 86_400_000;
    const now = 50 * DAY;
    const widget = mk({ itemId: 1, materials: [{ id: 9, name: "R", type: "Mineral", quantity: 1 }] });
    const data = gameData([widget], [[9, 10]]);
    const rank = () =>
      rankCraftProfits({ data, books: data.books, priceOverrides: noOverrides, levels: noLevels, asOf: now })[0];
    // 40 sold in 2 days → 20/day; 200 units listed over all pages → 10 days
    const sold = { ...order(110, 1), entered: 41, issuedAt: now - 2 * DAY };
    data.books.set(1, { orders: [sold], hasMore: true, supply: { units: 200, orders: 9 } });
    expect(rank()).toMatchObject({ supplyDays: 10, supply: { units: 200, orders: 9 } });
    // no sales visible → unknown
    data.books.set(1, { orders: [order(110, 5)], hasMore: false, supply: { units: 200, orders: 9 } });
    expect(rank()).toMatchObject({ supplyDays: null, supply: { units: 200 } });
  });

  it("продажі/день — більша з оцінки за ордерами й відстежених продажів за 7 днів", () => {
    const DAY = 86_400_000;
    const now = 50 * DAY;
    const widget = mk({
      itemId: 1,
      manufactureTime: 60,
      materials: [{ id: 9, name: "R", type: "Mineral", quantity: 1 }],
    });
    const data = gameData([widget], [[9, 10]]);
    data.books.set(1, { orders: [{ ...order(110, 1), entered: 3, issuedAt: now - 2 * DAY }], hasMore: false }); // 1/day
    const run = (sales: Parameters<typeof rankCraftProfits>[0]["sales"]) =>
      rankCraftProfits({ data, books: data.books, priceOverrides: noOverrides, levels: noLevels, asOf: now, sales })[0];
    // 10 days of history, 35 sold in 7 days → 5/day beats the 1/day estimate
    const tracked = {
      updatedAt: now,
      startedAt: now - 10 * DAY,
      items: new Map([[1, [4, 35, 60] as [number, number, number]]]),
      prices: new Map(),
      probable: new Map(),
      real: new Map(),
    };
    expect(run(tracked)).toMatchObject({ salesPerDay: 5, sold: [4, 35, 60], profitPerDay: 500 });
    // 2 days of history, nothing sold → estimate stays, sold = zeros
    expect(
      run({
        updatedAt: now,
        startedAt: now - 2 * DAY,
        items: new Map(),
        prices: new Map(),
        probable: new Map(),
        real: new Map(),
      }),
    ).toMatchObject({ salesPerDay: 1, sold: [0, 0, 0] });
    // no tracked data
    expect(run(null)).toMatchObject({ salesPerDay: 1, sold: null });
  });

  it("без даних про продажі сортує за ISK/год спадання й обрізає до limit", () => {
    const lo = mk({
      itemId: 1,
      manufactureCost: 0,
      manufactureTime: 3600,
      materials: [{ id: 9, name: "R", type: "Mineral", quantity: 1 }],
    });
    const hi = mk({
      itemId: 2,
      manufactureCost: 0,
      manufactureTime: 3600,
      materials: [{ id: 9, name: "R", type: "Mineral", quantity: 1 }],
    });
    // both: cost=10, time=3600(1h); profit lo=90, hi=990 → hi is higher
    const data = gameData(
      [lo, hi],
      [
        [1, 100],
        [2, 1000],
        [9, 10],
      ],
    );
    const rows = rankCraftProfits({ data, books: data.books, priceOverrides: noOverrides, levels: noLevels, limit: 1 });
    expect(rows).toHaveLength(1);
    expect(rows[0].itemId).toBe(2);
  });

  it("сортує за прибутком/день: дешевий, але ходовий — вище за дорогий неліквід", () => {
    const DAY = 86_400_000;
    const now = 50 * DAY;
    const mat = [{ id: 9, name: "R", type: "Mineral", quantity: 1 }];
    const data = gameData(
      [mk({ itemId: 1, manufactureTime: 60, materials: mat }), mk({ itemId: 2, manufactureTime: 60, materials: mat })],
      [[9, 10]],
    );
    const listed = (price: number, sold: number) => ({ ...order(price, 1), entered: 1 + sold, issuedAt: now - DAY });
    data.books.set(1, { orders: [listed(10_010, 0)], hasMore: false }); // profit 10 000, never sells
    data.books.set(2, { orders: [listed(110, 50)], hasMore: false }); // profit 100, 50/day
    const rows = rankCraftProfits({
      data,
      books: data.books,
      priceOverrides: noOverrides,
      levels: noLevels,
      asOf: now,
    });
    expect(rows.map((r) => r.itemId)).toEqual([2, 1]);
  });

  it("override ціни перекриває ринкову для матеріалів і предмета", () => {
    const widget = mk({
      itemId: 1,
      manufactureCost: 0,
      manufactureTime: 100,
      materials: [{ id: 2, name: "Raw", type: "Mineral", quantity: 1 }],
    });
    const data = gameData(
      [widget],
      [
        [1, 5000],
        [2, 100],
      ],
    );
    const overrides = new Map<number, number>([[2, 1]]); // make the raw material cheaper
    const [row] = rankCraftProfits({ data, books: data.books, priceOverrides: overrides, levels: noLevels });
    expect(row.craftCost).toBe(1); // (0 + 1×1)/1
  });

  it("додає ціну блюпрінта до вартості крафту (manufacture)", () => {
    const widget = mk({
      itemId: 1,
      blueprintId: 901,
      manufactureCost: 1000,
      manufactureTime: 100,
      materials: [{ id: 2, name: "Raw", type: "Mineral", quantity: 2 }],
    });
    const data = gameData(
      [widget],
      [
        [1, 5000],
        [2, 100],
        [901, 300],
      ],
    );
    const [row] = rankCraftProfits({ data, books: data.books, priceOverrides: noOverrides, levels: noLevels });
    // craftCost = (1000 + 300 + 100×2)/1 = 1500
    expect(row.craftCost).toBe(1500);
  });

  it("реверс-рецепт не додає ціну власного блюпрінта (немає вхідного блюпрінта)", () => {
    const re = mk({
      itemId: 5,
      blueprintId: 905,
      kind: "reverse",
      manufactureCost: 100,
      manufactureTime: 60,
      passRate: 0.5,
      materials: [{ id: 6, name: "Base", type: "Base", quantity: 1 }],
    });
    const data = gameData(
      [re],
      [
        [5, 5000],
        [6, 100],
        [905, 50],
      ],
    );
    const [row] = rankCraftProfits({ data, books: data.books, priceOverrides: noOverrides, levels: noLevels });
    // cost = (100 + 0 + 100×1)/(1×0.5) = 400 — blueprint price 905 is NOT counted for reverse
    expect(row.craftCost).toBe(400);
  });

  it("блюпрінт без ринкової ціни, але з рецептом — береться вартість його крафту", () => {
    const widget = mk({
      itemId: 1,
      blueprintId: 901,
      manufactureCost: 1000,
      materials: [{ id: 2, name: "Raw", type: "Mineral", quantity: 2 }],
    });
    const bp = mk({
      itemId: 901,
      kind: "reverse",
      manufactureCost: 200,
      passRate: 0.5,
      materials: [{ id: 7, name: "Datacore", type: "Datacore", quantity: 2 }],
    });
    const data = gameData(
      [widget, bp],
      [
        [1, 5000],
        [2, 100],
        [7, 50],
      ],
    ); // 901 has no price
    const row = rankCraftProfits({ data, books: data.books, priceOverrides: noOverrides, levels: noLevels }).find(
      (r) => r.itemId === 1,
    )!;
    // blueprint craft = (200 + 50×2)/0.5 = 600 → widget = 1000 + 600 + 100×2 = 1800
    expect(row.craftCost).toBe(1800);
    expect(row.craftCostMarket).toBe(1800);
  });

  it("блюпрінт без ціни й без рецепта — вартість невідома, предмет випадає з рейтингу", () => {
    const widget = mk({
      itemId: 1,
      blueprintId: 901,
      manufactureCost: 1000,
      materials: [{ id: 2, name: "Raw", type: "Mineral", quantity: 2 }],
    });
    const data = gameData(
      [widget],
      [
        [1, 5000],
        [2, 100],
      ],
    ); // 901: no price, no recipe
    expect(rankCraftProfits({ data, books: data.books, priceOverrides: noOverrides, levels: noLevels })).toEqual([]);
  });

  it("рецепт без блюпрінта (blueprintId 0) не вимагає ціни блюпрінта", () => {
    const widget = mk({
      itemId: 1,
      manufactureCost: 1000,
      materials: [{ id: 2, name: "Raw", type: "Mineral", quantity: 2 }],
    });
    const data = gameData(
      [widget],
      [
        [1, 5000],
        [2, 100],
      ],
    );
    const [row] = rankCraftProfits({ data, books: data.books, priceOverrides: noOverrides, levels: noLevels });
    expect(row.craftCost).toBe(1200);
  });

  it("override ціни блюпрінта застосовується; craftCostMarket лишається ринковим", () => {
    const widget = mk({
      itemId: 1,
      blueprintId: 901,
      manufactureCost: 0,
      manufactureTime: 100,
      materials: [{ id: 2, name: "Raw", type: "Mineral", quantity: 1 }],
    });
    const data = gameData(
      [widget],
      [
        [1, 5000],
        [2, 100],
        [901, 300],
      ],
    );
    const overrides = new Map<number, number>([[901, 50]]);
    const [row] = rankCraftProfits({ data, books: data.books, priceOverrides: overrides, levels: noLevels });
    expect(row.craftCost).toBe(150); // (0 + 50 + 100)/1
    expect(row.craftCostMarket).toBe(400); // (0 + 300 + 100)/1 at market
  });

  it("sellPriceMarket і sellIsOverride відображають override продукту", () => {
    const widget = mk({
      itemId: 1,
      manufactureCost: 0,
      materials: [{ id: 2, name: "Raw", type: "Mineral", quantity: 1 }],
    });
    const data = gameData(
      [widget],
      [
        [1, 5000],
        [2, 100],
      ],
    );
    const overrides = new Map<number, number>([[1, 8000]]);
    const [row] = rankCraftProfits({ data, books: data.books, priceOverrides: overrides, levels: noLevels });
    expect(row.sellPrice).toBe(8000);
    expect(row.sellPriceMarket).toBe(5000);
    expect(row.sellIsOverride).toBe(true);
  });

  it("enabledCategories лишає рядки лише ввімкнених категорій (фільтр до limit)", () => {
    const ship = mk({
      itemId: 1,
      categoryName: "Ship",
      manufactureCost: 0,
      manufactureTime: 3600,
      materials: [{ id: 9, name: "R", type: "Mineral", quantity: 1 }],
    });
    // more profitable than ship, but a different category
    const module = mk({
      itemId: 2,
      categoryName: "Module",
      manufactureCost: 0,
      manufactureTime: 3600,
      materials: [{ id: 9, name: "R", type: "Mineral", quantity: 1 }],
    });
    const data = gameData(
      [ship, module],
      [
        [1, 100],
        [2, 1000],
        [9, 10],
      ],
    );
    const rows = rankCraftProfits({
      data,
      books: data.books,
      priceOverrides: noOverrides,
      levels: noLevels,
      enabledCategories: new Set(["Ship"]),
    });
    expect(rows.map((r) => r.itemId)).toEqual([1]);
  });

  it("enabledCategories=undefined повертає всі категорії (стара поведінка)", () => {
    const ship = mk({
      itemId: 1,
      categoryName: "Ship",
      manufactureCost: 0,
      manufactureTime: 3600,
      materials: [{ id: 9, name: "R", type: "Mineral", quantity: 1 }],
    });
    const module = mk({
      itemId: 2,
      categoryName: "Module",
      manufactureCost: 0,
      manufactureTime: 3600,
      materials: [{ id: 9, name: "R", type: "Mineral", quantity: 1 }],
    });
    const data = gameData(
      [ship, module],
      [
        [1, 100],
        [2, 1000],
        [9, 10],
      ],
    );
    const rows = rankCraftProfits({ data, books: data.books, priceOverrides: noOverrides, levels: noLevels });
    expect(rows.map((r) => r.itemId).sort()).toEqual([1, 2]);
  });
});

describe("rankCraftProfits: real sale price", () => {
  const widget = mk({
    itemId: 1,
    manufactureCost: 1000,
    materials: [{ id: 2, name: "Raw", type: "Mineral", quantity: 1 }],
  });
  const sales = (real: [number, number, number][]) => ({
    updatedAt: 0,
    startedAt: 0,
    items: new Map(),
    prices: new Map(),
    probable: new Map(),
    real: new Map(real.map(([id, vwap, units]) => [id, { vwap, units }])),
  });
  const rank = (extra: Partial<Parameters<typeof rankCraftProfits>[0]>, overrides = noOverrides) => {
    const data = gameData(
      [widget],
      [
        [1, 5000],
        [2, 100],
      ],
    );
    return rankCraftProfits({ data, books: data.books, priceOverrides: overrides, levels: noLevels, ...extra })[0];
  };

  it("sells at the lower of the cheapest order and the 7-day VWAP", () => {
    const row = rank({ sellBasis: "real", sales: sales([[1, 4500, 3]]) });
    expect(row.sellPrice).toBe(4500);
    expect(row.sellPriceMarket).toBe(5000);
    expect(row.realBasis).toBe("real");
    expect(row.realVwap7d).toBe(4500);
    expect(row.realUnits7d).toBe(3);
    expect(row.profit).toBe(4500 - 1100);
  });

  it("keeps an item without deals, priced at the cheapest order", () => {
    const row = rank({ sellBasis: "real", sales: sales([]) });
    expect(row.sellPrice).toBe(5000);
    expect(row.realBasis).toBe("ask-fallback");
    expect(row.realVwap7d).toBeNull();
  });

  it("a manual sell price wins over the real one", () => {
    const row = rank({ sellBasis: "real", sales: sales([[1, 4500, 3]]) }, new Map([[1, 6000]]));
    expect(row.sellPrice).toBe(6000);
    expect(row.realBasis).toBeNull();
  });

  it("without sellBasis sells at the cheapest order, as before", () => {
    const row = rank({ sales: sales([[1, 4500, 3]]) });
    expect(row.sellPrice).toBe(5000);
    expect(row.realBasis).toBeNull();
    expect(row.realVwap7d).toBe(4500);
  });
});

describe("recipeCategories", () => {
  it("повертає відсортований унікальний список категорій рецептів", () => {
    const a = mk({ itemId: 1, categoryName: "Ship", materials: [] });
    const b = mk({ itemId: 2, categoryName: "Module", materials: [] });
    const c = mk({ itemId: 3, categoryName: "Ship", materials: [] });
    const data = gameData([a, b, c], []);
    expect(recipeCategories(data)).toEqual(["Module", "Ship"]);
  });
});

describe("rankCraftProfits: market depth", () => {
  const widget = mk({
    itemId: 1,
    manufactureCost: 0,
    manufactureTime: 3600,
    materials: [{ id: 2, name: "Raw", type: "Mineral", quantity: 3 }],
  });
  const rank = (raw: Book) =>
    rankCraftProfits({
      data: gameData([widget], []),
      books: new Map<number, Book>([
        [1, { orders: [order(1000, 1)], hasMore: false }],
        [2, raw],
      ]),
      priceOverrides: noOverrides,
      levels: noLevels,
    });

  it("buys a run's worth of raw material off the book", () => {
    const [row] = rank({ orders: [order(10, 1), order(20, 5)], hasMore: false });
    expect(row.craftCost).toBe(10 + 2 * 20);
    expect(row.sellPrice).toBe(1000);
  });

  it("drops the item when the market cannot supply one run", () => {
    expect(rank({ orders: [order(10, 2)], hasMore: false })).toEqual([]);
  });

  it("first page short but more orders exist → rest estimated at the last price", () => {
    const [row] = rank({ orders: [order(10, 2)], hasMore: true });
    expect(row.craftCost).toBe(30);
  });
});

describe("rankCraftProfits: a raw material shared by sub-recipes", () => {
  // Ship(1) ← CompA(2) + CompB(3); each Comp ← 2× Raw(4). Raw book: 2 @10, then 10 @100.
  // One Ship needs 4 Raw at once: 2×10 + 2×100 = 220 — not 2 × (2×10) = 40 per Comp.
  const ship = mk({
    itemId: 1,
    materials: [
      { id: 2, name: "A", type: "C", quantity: 1 },
      { id: 3, name: "B", type: "C", quantity: 1 },
    ],
  });
  const compA = mk({ itemId: 2, materials: [{ id: 4, name: "Raw", type: "Mineral", quantity: 2 }] });
  const compB = mk({ itemId: 3, materials: [{ id: 4, name: "Raw", type: "Mineral", quantity: 2 }] });
  const data = gameData([ship, compA, compB], [[1, 200]]);
  data.books.set(4, { orders: [order(10, 2), order(100, 10)], hasMore: false } as Book);

  it("prices the raw material for its total quantity across the chain", () => {
    const rows = rankCraftProfits({ data, books: data.books, priceOverrides: noOverrides, levels: noLevels });
    const row = rows.find((r) => r.itemId === 1)!;
    expect(row.craftCost).toBe(220);
    expect(row.profit).toBe(-20); // sells for 200: a loss, as «Вигідно до» («—») says
  });
});

describe("rankCraftProfits: raw materials short for a whole-chain run", () => {
  // Ship(1) ← CompA(2) + CompB(3); each Comp ← 2× Raw(4). Only 2 Raw on the market, but
  // CompB sells for 50: the calculator crafts A (2 Raw = 20) and buys B → 70 per Ship.
  const ship = mk({
    itemId: 1,
    materials: [
      { id: 2, name: "A", type: "C", quantity: 1 },
      { id: 3, name: "B", type: "C", quantity: 1 },
    ],
  });
  const compA = mk({ itemId: 2, materials: [{ id: 4, name: "Raw", type: "Mineral", quantity: 2 }] });
  const compB = mk({ itemId: 3, materials: [{ id: 4, name: "Raw", type: "Mineral", quantity: 2 }] });
  const data = gameData(
    [ship, compA, compB],
    [
      [1, 200],
      [3, 50],
    ],
  );
  data.books.set(4, { orders: [order(10, 2)], hasMore: false } as Book);

  it("falls back to the calculator's auto plan instead of dropping the item", () => {
    const rows = rankCraftProfits({ data, books: data.books, priceOverrides: noOverrides, levels: noLevels });
    const row = rows.find((r) => r.itemId === 1)!;
    expect(row.mixedPlan).toBe(true);
    expect(row.craftCost).toBe(70);
    expect(row.profit).toBe(130);
  });

  it("«Вигідно до» searches with the same plan", () => {
    const r = profitableRuns({
      data,
      books: data.books,
      priceOverrides: noOverrides,
      levels: noLevels,
      itemId: 1,
      netSellPrice: 200,
    });
    expect(r.runs).toBeGreaterThanOrEqual(1);
  });
});

describe("rankCraftProfits: quantities rounded up per run, as in the game", () => {
  it("16 × 95% = 15.2 → 16 per run", () => {
    const widget = mk({
      itemId: 1,
      materialBase: 95,
      materials: [{ id: 2, name: "Raw", type: "Mineral", quantity: 16 }],
    });
    const data = gameData(
      [widget],
      [
        [1, 1000],
        [2, 10],
      ],
    );
    const [row] = rankCraftProfits({ data, books: data.books, priceOverrides: noOverrides, levels: noLevels });
    expect(row.craftCost).toBe(160);
  });

  it("a craftable material is made in whole runs too", () => {
    // Ship ← 1 × 95% = 0.95 → 1 Comp; Comp ← 16 × 95% → 16 Raw @10
    const ship = mk({ itemId: 1, materialBase: 95, materials: [{ id: 2, name: "Comp", type: "C", quantity: 1 }] });
    const comp = mk({
      itemId: 2,
      materialBase: 95,
      materials: [{ id: 3, name: "Raw", type: "Mineral", quantity: 16 }],
    });
    const data = gameData(
      [ship, comp],
      [
        [1, 1000],
        [3, 10],
      ],
    );
    const row = rankCraftProfits({ data, books: data.books, priceOverrides: noOverrides, levels: noLevels }).find(
      (r) => r.itemId === 1,
    )!;
    expect(row.craftCost).toBe(160);
  });
});

describe("rankCraftProfits: infeasibleNow", () => {
  // Widget(1) ← 10× Raw(2). The loaded page has 4 Raw but more pages exist: the rating prices
  // the other 6 at the last order's price, while the calculator cannot make it now.
  const widget = mk({ itemId: 1, materials: [{ id: 2, name: "Raw", type: "Mineral", quantity: 10 }] });

  it("flags a row priced past the loaded orders that the calculator cannot make", () => {
    const data = gameData([widget], [[1, 1000]]);
    data.books.set(2, { orders: [order(10, 4)], hasMore: true } as Book);
    const [row] = rankCraftProfits({ data, books: data.books, priceOverrides: noOverrides, levels: noLevels });
    expect(row.craftCost).toBe(100);
    expect(row.infeasibleNow).toBe(true);
  });

  it("does not flag a row with enough raw material", () => {
    const data = gameData([widget], [[1, 1000]]);
    data.books.set(2, { orders: [order(10, 12)], hasMore: false } as Book);
    const [row] = rankCraftProfits({ data, books: data.books, priceOverrides: noOverrides, levels: noLevels });
    expect(row.infeasibleNow).toBe(false);
  });
});

describe("rankCraftProfits: infeasibleNow for a blueprint to reverse engineer", () => {
  // Widget(1) needs Blueprint(5), not on the market; it is reverse engineered from 10× Relic(6).
  const widget = mk({ itemId: 1, blueprintId: 5, materials: [{ id: 2, name: "Raw", type: "Mineral", quantity: 1 }] });
  const bp = mk({ itemId: 5, kind: "reverse", materials: [{ id: 6, name: "Relic", type: "Relic", quantity: 10 }] });

  it("flags the row when the relics on the loaded page are short", () => {
    const data = gameData(
      [widget, bp],
      [
        [1, 1000],
        [2, 10],
      ],
    );
    data.books.set(6, { orders: [order(5, 4)], hasMore: true } as Book);
    const [row] = rankCraftProfits({ data, books: data.books, priceOverrides: noOverrides, levels: noLevels });
    expect(row.infeasibleNow).toBe(true);
  });

  it("keeps it when the blueprint can be reverse engineered", () => {
    const data = gameData(
      [widget, bp],
      [
        [1, 1000],
        [2, 10],
        [6, 5],
      ],
    );
    const row = rankCraftProfits({ data, books: data.books, priceOverrides: noOverrides, levels: noLevels }).find(
      (r) => r.itemId === 1,
    )!;
    expect(row.infeasibleNow).toBe(false);
  });
});

describe("chainItemIds", () => {
  it("продукт, його блюпрінт і весь ланцюг: матеріали, їхні рецепти й блюпрінти", () => {
    const part = mk({
      itemId: 10,
      blueprintId: 11,
      materials: [{ id: 20, name: "Ore", type: "Mineral", quantity: 1 }],
    });
    const bpCraft = mk({
      itemId: 11,
      kind: "reverse",
      materials: [{ id: 30, name: "Relic", type: "Relic", quantity: 1 }],
    });
    const ship = mk({
      itemId: 1,
      blueprintId: 2,
      materials: [
        { id: 10, name: "Part", type: "Components", quantity: 1 },
        { id: 20, name: "Ore", type: "Mineral", quantity: 1 },
      ],
    });
    const other = mk({ itemId: 5, materials: [{ id: 50, name: "X", type: "Mineral", quantity: 1 }] });
    const data = gameData([ship, part, bpCraft, other], []);
    expect(chainItemIds(data, [1]).sort((a, b) => a - b)).toEqual([1, 2, 10, 11, 20, 30]);
  });
});

describe("rankCraftProfits include", () => {
  it("лишає лише рецепти, які приймає include (фільтр груп)", () => {
    const a = mk({ itemId: 1, groupName: "A", materials: [{ id: 9, name: "R", type: "Mineral", quantity: 1 }] });
    const b = mk({ itemId: 2, groupName: "B", materials: [{ id: 9, name: "R", type: "Mineral", quantity: 1 }] });
    const data = gameData(
      [a, b],
      [
        [1, 100],
        [2, 100],
        [9, 10],
      ],
    );
    const rows = rankCraftProfits({
      data,
      books: data.books,
      priceOverrides: noOverrides,
      levels: noLevels,
      include: (r) => r.groupName === "B",
    });
    expect(rows.map((r) => r.itemId)).toEqual([2]);
  });
});

describe("itemSellPrice", () => {
  const books = unlimitedBooks([[1, 100]]);
  const sales = {
    updatedAt: 0,
    startedAt: 0,
    items: new Map(),
    prices: new Map(),
    probable: new Map(),
    real: new Map([[1, { vwap: 80, units: 3 }]]),
  };
  it("prefers an override", () => {
    const p = itemSellPrice(1, { books, priceOverrides: new Map([[1, 120]]), sales, sellBasis: "real" });
    expect(p).toMatchObject({ price: 120, isOverride: true });
  });
  it("takes the lower of the ask and the 7-day VWAP with the real basis", () => {
    expect(itemSellPrice(1, { books, priceOverrides: new Map(), sales, sellBasis: "real" })).toEqual({
      price: 80,
      market: 100,
      basis: "real",
      isOverride: false,
    });
  });
  it("falls back to the ask without deals", () => {
    const p = itemSellPrice(1, { books, priceOverrides: new Map(), sales: null, sellBasis: "real" });
    expect(p).toMatchObject({ price: 100, basis: "ask-fallback" });
  });
  it("uses the ask with the ask basis", () => {
    const p = itemSellPrice(1, { books, priceOverrides: new Map(), sales, sellBasis: "ask" });
    expect(p).toMatchObject({ price: 100, basis: null });
  });
  it("is null without orders or an override", () => {
    expect(itemSellPrice(2, { books, priceOverrides: new Map(), sales })).toBeNull();
  });
});

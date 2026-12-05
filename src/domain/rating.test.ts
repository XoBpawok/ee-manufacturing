import { describe, expect, it } from "vitest";
import type { Recipe } from "../api/types";
import { order, unlimitedBooks, type TestData } from "./testBooks";
import type { Book } from "./orderbook";
import { rankCraftProfits, recipeCategories } from "./rating";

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
  name: `Item ${over.itemId}`, categoryName: "Cat", groupName: "G", groupId: 0, materialBase: 100, materialFloor: 75, kind: "manufacture",
  outputNumber: 1, manufactureCost: 0, manufactureTime: 0, passRate: 1, blueprintId: 0, skills: [],
  ...over,
});

describe("rankCraftProfits", () => {
  it("рахує вартість, прибуток, маржу й ISK/год для простого рецепту", () => {
    const widget = mk({
      itemId: 1, manufactureCost: 1000, manufactureTime: 100,
      materials: [{ id: 2, name: "Raw", type: "Mineral", quantity: 2 }],
    });
    const data = gameData([widget], [[1, 5000], [2, 100]]);
    const [row] = rankCraftProfits({ data, books: data.books, priceOverrides: noOverrides, levels: noLevels });
    // craftCost = (1000 + 100×2)/1 = 1200
    expect(row.craftCost).toBe(1200);
    expect(row.sellPrice).toBe(5000);
    expect(row.profit).toBe(3800);
    expect(row.margin).toBeCloseTo(3800 / 1200);
    expect(row.craftTime).toBe(100);
    expect(row.profitPerHour).toBeCloseTo(3800 / (100 / 3600));
  });

  it("рекурсивно будує компоненти до сировини (вартість і час)", () => {
    const ship = mk({
      itemId: 1, manufactureCost: 1000, manufactureTime: 100,
      materials: [{ id: 2, name: "Comp", type: "Component", quantity: 2 }],
    });
    const comp = mk({
      itemId: 2, manufactureCost: 50, manufactureTime: 10,
      materials: [{ id: 3, name: "Min", type: "Mineral", quantity: 10 }],
    });
    const data = gameData([ship, comp], [[1, 99999], [2, 777], [3, 5]]);
    const row = rankCraftProfits({ data, books: data.books, priceOverrides: noOverrides, levels: noLevels })
      .find((r) => r.itemId === 1)!;
    // comp = (50 + 5×10)/1 = 100; ship = (1000 + 100×2)/1 = 1200
    expect(row.craftCost).toBe(1200);
    // comp time = (10 + 0×10)/1 = 10; ship time = (100 + 10×2)/1 = 120
    expect(row.craftTime).toBe(120);
  });

  it("враховує pass_rate реверсу (вартість і час діляться на passRate)", () => {
    const re = mk({
      itemId: 5, kind: "reverse", manufactureCost: 100, manufactureTime: 60, passRate: 0.5,
      materials: [{ id: 6, name: "Base", type: "Base", quantity: 1 }],
    });
    const data = gameData([re], [[5, 5000], [6, 100]]);
    const [row] = rankCraftProfits({ data, books: data.books, priceOverrides: noOverrides, levels: noLevels });
    // cost = (100 + 100×1)/(1×0.5) = 400; time = (60 + 0)/0.5 = 120
    expect(row.craftCost).toBe(400);
    expect(row.craftTime).toBe(120);
  });

  it("виключає предмет, якщо в ланцюгу є матеріал без ціни", () => {
    const widget = mk({
      itemId: 1, manufactureCost: 1000,
      materials: [{ id: 2, name: "Raw", type: "Mineral", quantity: 2 }],
    });
    // id2 has neither a recipe nor a price → known=false
    const data = gameData([widget], [[1, 5000]]);
    const rows = rankCraftProfits({ data, books: data.books, priceOverrides: noOverrides, levels: noLevels });
    expect(rows.find((r) => r.itemId === 1)).toBeUndefined();
  });

  it("сортує за ISK/год спадання й обрізає до limit", () => {
    const lo = mk({
      itemId: 1, manufactureCost: 0, manufactureTime: 3600,
      materials: [{ id: 9, name: "R", type: "Mineral", quantity: 1 }],
    });
    const hi = mk({
      itemId: 2, manufactureCost: 0, manufactureTime: 3600,
      materials: [{ id: 9, name: "R", type: "Mineral", quantity: 1 }],
    });
    // both: cost=10, time=3600(1h); profit lo=90, hi=990 → hi is higher
    const data = gameData([lo, hi], [[1, 100], [2, 1000], [9, 10]]);
    const rows = rankCraftProfits({ data, books: data.books, priceOverrides: noOverrides, levels: noLevels, limit: 1 });
    expect(rows).toHaveLength(1);
    expect(rows[0].itemId).toBe(2);
  });

  it("override ціни перекриває ринкову для матеріалів і предмета", () => {
    const widget = mk({
      itemId: 1, manufactureCost: 0, manufactureTime: 100,
      materials: [{ id: 2, name: "Raw", type: "Mineral", quantity: 1 }],
    });
    const data = gameData([widget], [[1, 5000], [2, 100]]);
    const overrides = new Map<number, number>([[2, 1]]); // make the raw material cheaper
    const [row] = rankCraftProfits({ data, books: data.books, priceOverrides: overrides, levels: noLevels });
    expect(row.craftCost).toBe(1); // (0 + 1×1)/1
  });

  it("додає ціну блюпрінта до вартості крафту (manufacture)", () => {
    const widget = mk({
      itemId: 1, blueprintId: 901, manufactureCost: 1000, manufactureTime: 100,
      materials: [{ id: 2, name: "Raw", type: "Mineral", quantity: 2 }],
    });
    const data = gameData([widget], [[1, 5000], [2, 100], [901, 300]]);
    const [row] = rankCraftProfits({ data, books: data.books, priceOverrides: noOverrides, levels: noLevels });
    // craftCost = (1000 + 300 + 100×2)/1 = 1500
    expect(row.craftCost).toBe(1500);
  });

  it("реверс-рецепт не додає ціну власного блюпрінта (немає вхідного блюпрінта)", () => {
    const re = mk({
      itemId: 5, blueprintId: 905, kind: "reverse", manufactureCost: 100, manufactureTime: 60, passRate: 0.5,
      materials: [{ id: 6, name: "Base", type: "Base", quantity: 1 }],
    });
    const data = gameData([re], [[5, 5000], [6, 100], [905, 50]]);
    const [row] = rankCraftProfits({ data, books: data.books, priceOverrides: noOverrides, levels: noLevels });
    // cost = (100 + 0 + 100×1)/(1×0.5) = 400 — blueprint price 905 is NOT counted for reverse
    expect(row.craftCost).toBe(400);
  });

  it("блюпрінт без ринкової ціни, але з рецептом — береться вартість його крафту", () => {
    const widget = mk({
      itemId: 1, blueprintId: 901, manufactureCost: 1000,
      materials: [{ id: 2, name: "Raw", type: "Mineral", quantity: 2 }],
    });
    const bp = mk({
      itemId: 901, kind: "reverse", manufactureCost: 200, passRate: 0.5,
      materials: [{ id: 7, name: "Datacore", type: "Datacore", quantity: 2 }],
    });
    const data = gameData([widget, bp], [[1, 5000], [2, 100], [7, 50]]); // 901 has no price
    const row = rankCraftProfits({ data, books: data.books, priceOverrides: noOverrides, levels: noLevels }).find((r) => r.itemId === 1)!;
    // blueprint craft = (200 + 50×2)/0.5 = 600 → widget = 1000 + 600 + 100×2 = 1800
    expect(row.craftCost).toBe(1800);
    expect(row.craftCostMarket).toBe(1800);
  });

  it("блюпрінт без ціни й без рецепта — вартість невідома, предмет випадає з рейтингу", () => {
    const widget = mk({
      itemId: 1, blueprintId: 901, manufactureCost: 1000,
      materials: [{ id: 2, name: "Raw", type: "Mineral", quantity: 2 }],
    });
    const data = gameData([widget], [[1, 5000], [2, 100]]); // 901: no price, no recipe
    expect(rankCraftProfits({ data, books: data.books, priceOverrides: noOverrides, levels: noLevels })).toEqual([]);
  });

  it("рецепт без блюпрінта (blueprintId 0) не вимагає ціни блюпрінта", () => {
    const widget = mk({
      itemId: 1, manufactureCost: 1000,
      materials: [{ id: 2, name: "Raw", type: "Mineral", quantity: 2 }],
    });
    const data = gameData([widget], [[1, 5000], [2, 100]]);
    const [row] = rankCraftProfits({ data, books: data.books, priceOverrides: noOverrides, levels: noLevels });
    expect(row.craftCost).toBe(1200);
  });

  it("override ціни блюпрінта застосовується; craftCostMarket лишається ринковим", () => {
    const widget = mk({
      itemId: 1, blueprintId: 901, manufactureCost: 0, manufactureTime: 100,
      materials: [{ id: 2, name: "Raw", type: "Mineral", quantity: 1 }],
    });
    const data = gameData([widget], [[1, 5000], [2, 100], [901, 300]]);
    const overrides = new Map<number, number>([[901, 50]]);
    const [row] = rankCraftProfits({ data, books: data.books, priceOverrides: overrides, levels: noLevels });
    expect(row.craftCost).toBe(150); // (0 + 50 + 100)/1
    expect(row.craftCostMarket).toBe(400); // (0 + 300 + 100)/1 at market
  });

  it("sellPriceMarket і sellIsOverride відображають override продукту", () => {
    const widget = mk({
      itemId: 1, manufactureCost: 0,
      materials: [{ id: 2, name: "Raw", type: "Mineral", quantity: 1 }],
    });
    const data = gameData([widget], [[1, 5000], [2, 100]]);
    const overrides = new Map<number, number>([[1, 8000]]);
    const [row] = rankCraftProfits({ data, books: data.books, priceOverrides: overrides, levels: noLevels });
    expect(row.sellPrice).toBe(8000);
    expect(row.sellPriceMarket).toBe(5000);
    expect(row.sellIsOverride).toBe(true);
  });

  it("enabledCategories лишає рядки лише ввімкнених категорій (фільтр до limit)", () => {
    const ship = mk({
      itemId: 1, categoryName: "Ship", manufactureCost: 0, manufactureTime: 3600,
      materials: [{ id: 9, name: "R", type: "Mineral", quantity: 1 }],
    });
    // more profitable than ship, but a different category
    const module = mk({
      itemId: 2, categoryName: "Module", manufactureCost: 0, manufactureTime: 3600,
      materials: [{ id: 9, name: "R", type: "Mineral", quantity: 1 }],
    });
    const data = gameData([ship, module], [[1, 100], [2, 1000], [9, 10]]);
    const rows = rankCraftProfits({
      data, books: data.books, priceOverrides: noOverrides, levels: noLevels,
      enabledCategories: new Set(["Ship"]),
    });
    expect(rows.map((r) => r.itemId)).toEqual([1]);
  });

  it("enabledCategories=undefined повертає всі категорії (стара поведінка)", () => {
    const ship = mk({
      itemId: 1, categoryName: "Ship", manufactureCost: 0, manufactureTime: 3600,
      materials: [{ id: 9, name: "R", type: "Mineral", quantity: 1 }],
    });
    const module = mk({
      itemId: 2, categoryName: "Module", manufactureCost: 0, manufactureTime: 3600,
      materials: [{ id: 9, name: "R", type: "Mineral", quantity: 1 }],
    });
    const data = gameData([ship, module], [[1, 100], [2, 1000], [9, 10]]);
    const rows = rankCraftProfits({ data, books: data.books, priceOverrides: noOverrides, levels: noLevels });
    expect(rows.map((r) => r.itemId).sort()).toEqual([1, 2]);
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
    itemId: 1, manufactureCost: 0, manufactureTime: 3600,
    materials: [{ id: 2, name: "Raw", type: "Mineral", quantity: 3 }],
  });
  const rank = (raw: Book) =>
    rankCraftProfits({
      data: gameData([widget], []),
      books: new Map<number, Book>([[1, { orders: [order(1000, 1)], hasMore: false }], [2, raw]]),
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

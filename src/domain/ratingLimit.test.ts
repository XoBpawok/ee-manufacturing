import { describe, expect, it } from "vitest";
import type { Recipe } from "../api/types";
import { order, type TestData } from "./testBooks";
import type { Books, Book } from "./orderbook";
import { profitableRuns } from "./ratingLimit";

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

function data(recipe: Recipe, books: Books): TestData {
  return {
    craftables: [],
    recipeByItemId: new Map([[recipe.itemId, recipe]]),
    books,
    iconByItemId: new Map(),
    skillByName: new Map(),
  };
}
const raw = { id: 2, name: "Raw", type: "Mineral", quantity: 1 };
const widget = mk({ itemId: 1, materials: [raw] });
const run = (d: TestData, netSellPrice: number, cap?: number) =>
  profitableRuns({
    data: d,
    books: d.books,
    priceOverrides: new Map(),
    levels: new Map(),
    itemId: 1,
    netSellPrice,
    cap,
  });
const book = (orders: Book["orders"], hasMore = false): Book => ({ orders, hasMore });

describe("profitableRuns", () => {
  it("знаходить останній прогін, що ще окупається (ступінчаста книга)", () => {
    // 5 шт по 10, 5 по 20, 5 по 100; дохід 50 → прогони 1..10 окупаються
    const d = data(widget, new Map([[2, book([order(10, 5), order(20, 5), order(100, 5)])]]));
    const r = run(d, 50);
    expect(r.runs).toBe(10);
    expect(r.units).toBe(10);
    expect(r.capped).toBe(false);
    expect(r.approximate).toBe(false);
  });

  it("0, якщо навіть перший прогін збитковий", () => {
    const d = data(widget, new Map([[2, book([order(100, 5)])]]));
    expect(run(d, 50).runs).toBe(0);
  });

  it("обмежується стелею й позначає capped", () => {
    const d = data(widget, new Map([[2, book([order(10, Infinity)])]]));
    const r = run(d, 50, 1000);
    expect(r.runs).toBe(1000);
    expect(r.capped).toBe(true);
  });

  it("зупиняється, коли ринок не може дати більше (немає has_more)", () => {
    const d = data(widget, new Map([[2, book([order(10, 7)])]]));
    expect(run(d, 50).runs).toBe(7);
  });

  it("позначає приблизним, якщо межа залежить від екстраполяції за останнім ордером", () => {
    const d = data(widget, new Map([[2, book([order(10, 5), order(20, 5)], true)]]));
    const r = run(d, 50);
    // за межею першої сторінки ціна 20 → усі прогони до стелі окупаються
    expect(r.capped).toBe(true);
    expect(r.approximate).toBe(true);
  });

  it("множить кількість на вихід за прогін і враховує вартість job", () => {
    const r2 = mk({ itemId: 1, outputNumber: 10, manufactureCost: 100, materials: [raw] });
    const d = data(r2, new Map([[2, book([order(10, 5), order(1000, 5)])]]));
    // дохід за прогін 10×20=200; прогони 1..5 коштують 10+100, далі 1000+100
    const r = run(d, 20);
    expect(r.runs).toBe(5);
    expect(r.units).toBe(50);
  });
});

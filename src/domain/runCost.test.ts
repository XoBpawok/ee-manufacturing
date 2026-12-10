import { describe, expect, it } from "vitest";
import type { GameData, Recipe } from "../api/types";
import { unlimitedBooks } from "./testBooks";
import { flattenRun } from "./runCost";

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

describe("flattenRun free items", () => {
  const raw = { id: 2, name: "Raw", type: "Mineral", quantity: 3 };
  it("skips a free blueprint", () => {
    const d = gameData([mk({ itemId: 1, blueprintId: 9, materials: [raw] })]);
    const books = unlimitedBooks([
      [2, 10],
      [9, 100],
    ]);
    expect(flattenRun(d, books, new Map(), new Map(), 1).buys.get(9)).toBe(1);
    const free = flattenRun(d, books, new Map(), new Map(), 1, new Set([9]));
    expect(free.buys.has(9)).toBe(false);
    expect(free.buys.get(2)).toBe(3);
  });

  it("skips a free relic even when it has its own recipe", () => {
    const relic = { id: 5, name: "BP III", type: "Relic", quantity: 10 };
    const dc = { id: 6, name: "Datacore", type: "Datacore", quantity: 4 };
    const d = gameData([
      mk({ itemId: 7, kind: "reverse", passRate: 0.5, materials: [relic, dc] }),
      mk({ itemId: 5, kind: "reverse", materials: [{ id: 8, name: "Debris", type: "Relic", quantity: 1 }] }),
    ]);
    const books = unlimitedBooks([
      [6, 1],
      [8, 1],
    ]);
    const f = flattenRun(d, books, new Map(), new Map(), 7, new Set([5]));
    expect(f.buys.has(5)).toBe(false);
    expect(f.buys.has(8)).toBe(false);
    expect(f.buys.get(6)).toBe(8); // 4 per attempt, 2 attempts per success
  });
});

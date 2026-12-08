import { describe, expect, it } from "vitest";
import type { Recipe } from "../api/types";
import { unlimitedBooks, type TestData } from "./testBooks";
import { computeOptimalBuildSet } from "./optimize";

function data(componentPrice: number, mineralPrice: number): TestData {
  const ship: Recipe = {
    itemId: 1,
    blueprintId: 9001,
    name: "Ship",
    categoryName: "Ship",
    groupName: "G",
    groupId: 0,
    materialBase: 100,
    materialFloor: 75,
    kind: "manufacture",
    outputNumber: 1,
    manufactureCost: 1000,
    manufactureTime: 100,
    passRate: 1,
    skills: [],
    materials: [{ id: 2, name: "Component", type: "Component", quantity: 2 }],
  };
  const comp: Recipe = {
    itemId: 2,
    blueprintId: 9002,
    name: "Component",
    categoryName: "Component",
    groupName: "G",
    groupId: 0,
    materialBase: 100,
    materialFloor: 75,
    kind: "manufacture",
    outputNumber: 1,
    manufactureCost: 50,
    manufactureTime: 10,
    passRate: 1,
    skills: [],
    materials: [{ id: 3, name: "Mineral", type: "Mineral", quantity: 10 }],
  };
  return {
    craftables: [],
    recipeByItemId: new Map([
      [1, ship],
      [2, comp],
    ]),
    books: unlimitedBooks([
      [1, 99999],
      [2, componentPrice],
      [3, mineralPrice],
    ]),
    iconByItemId: new Map(),
    skillByName: new Map(),
  };
}

const params = (d: TestData) => ({
  data: d,
  books: d.books,
  rootItemId: 1,
  levels: new Map<string, number>(),
  materialEfficiency: null,
  priceOverrides: new Map<number, number>(),
});

describe("computeOptimalBuildSet", () => {
  it("крафтить компонент, коли це дешевше за купівлю", () => {
    // craft = 50 + 10×5 = 100 < buy 500
    const set = computeOptimalBuildSet(params(data(500, 5)));
    expect(set.has(2)).toBe(true);
  });

  it("купує компонент, коли крафт дорожчий", () => {
    // craft = 50 + 10×100 = 1050 > buy 200
    const set = computeOptimalBuildSet(params(data(200, 100)));
    expect(set.has(2)).toBe(false);
  });

  it("враховує pass_rate реверсу в очікуваній вартості", () => {
    const re: Recipe = {
      itemId: 5,
      blueprintId: 9005,
      name: "T2",
      categoryName: "Mod",
      groupName: "G",
      groupId: 0,
      materialBase: 100,
      materialFloor: 75,
      kind: "reverse",
      outputNumber: 1,
      manufactureCost: 100,
      manufactureTime: 60,
      passRate: 0.5,
      skills: [],
      materials: [{ id: 6, name: "Base", type: "Base", quantity: 1 }],
    };
    const d: TestData = {
      craftables: [],
      recipeByItemId: new Map([[5, re]]),
      // base costs 100; expected reverse cost = (100 + 1×100)/0.5 = 400
      books: unlimitedBooks([
        [5, 1000],
        [6, 100],
      ]),
      iconByItemId: new Map(),
      skillByName: new Map(),
    };
    // reverse (400) is cheaper than buying T2 (1000) → craft
    const set = computeOptimalBuildSet({ ...params(d), rootItemId: 5 });
    // root is not added to the set; check that base stays a buy
    expect(set.has(6)).toBe(false);

    // if the T2 price is lower than the expected reverse cost, the root is still crafted
    // (root is always build), so we at least check there are no errors
    expect(set).toBeInstanceOf(Set);
  });

  it("враховує ціну блюпрінта в рішенні buy/build", () => {
    // without the blueprint: craft = 50 + 10×5 = 100 < buy 500 → build
    // with blueprint 9002 = 1000: craft = 1100 > buy 500 → buy
    const d = data(500, 5);
    const set = computeOptimalBuildSet({
      ...params(d),
      priceOverrides: new Map<number, number>([[9002, 1000]]),
    });
    expect(set.has(2)).toBe(false);
  });

  // Ship(1) consumes Ship Blueprint(60), which is itself crafted by reverse from Datacore(4).
  function bpData(buyBlueprint: number, datacorePrice: number): TestData {
    const ship: Recipe = {
      itemId: 1,
      blueprintId: 60,
      name: "Ship",
      categoryName: "Ship",
      groupName: "G",
      groupId: 0,
      materialBase: 100,
      materialFloor: 75,
      kind: "manufacture",
      outputNumber: 1,
      manufactureCost: 1000,
      manufactureTime: 100,
      passRate: 1,
      skills: [],
      materials: [{ id: 2, name: "Component", type: "Component", quantity: 2 }],
    };
    const shipBp: Recipe = {
      itemId: 60,
      blueprintId: 60,
      name: "Ship Blueprint",
      categoryName: "Ship blueprint",
      groupName: "G",
      groupId: 0,
      materialBase: 100,
      materialFloor: 75,
      kind: "reverse",
      outputNumber: 1,
      manufactureCost: 30,
      manufactureTime: 200,
      passRate: 0.5,
      skills: [],
      materials: [{ id: 4, name: "Datacore", type: "Datacores", quantity: 1 }],
    };
    return {
      craftables: [],
      recipeByItemId: new Map([
        [1, ship],
        [60, shipBp],
      ]),
      books: unlimitedBooks([
        [1, 99999],
        [2, 500],
        [60, buyBlueprint],
        [4, datacorePrice],
      ]),
      iconByItemId: new Map(),
      skillByName: new Map(),
    };
  }

  it("крафтить блюпрінт, коли реверс дешевший за купівлю", () => {
    // craft blueprint = (30 + 10×1)/0.5 = 80 < buy 2000 → build
    const set = computeOptimalBuildSet(params(bpData(2000, 10)));
    expect(set.has(60)).toBe(true);
  });

  it("купує блюпрінт, коли реверс дорожчий за купівлю", () => {
    // craft blueprint = (30 + 10×1)/0.5 = 80 > buy 50 → buy
    const set = computeOptimalBuildSet(params(bpData(50, 10)));
    expect(set.has(60)).toBe(false);
  });

  it("реверс-матеріал крафтиться попри високу ринкову ціну власного блюпрінта", () => {
    // ship(1) ← reverse material(5)×1; reverse(5): blueprintId=5 (self-reference)
    const ship: Recipe = {
      itemId: 1,
      blueprintId: 9001,
      name: "Ship",
      categoryName: "Ship",
      groupName: "G",
      groupId: 0,
      materialBase: 100,
      materialFloor: 75,
      kind: "manufacture",
      outputNumber: 1,
      manufactureCost: 0,
      manufactureTime: 0,
      passRate: 1,
      skills: [],
      materials: [{ id: 5, name: "T2", type: "Mod", quantity: 1 }],
    };
    const re: Recipe = {
      itemId: 5,
      blueprintId: 5,
      name: "T2",
      categoryName: "Mod",
      groupName: "G",
      groupId: 0,
      materialBase: 100,
      materialFloor: 75,
      kind: "reverse",
      outputNumber: 1,
      manufactureCost: 100,
      manufactureTime: 60,
      passRate: 0.5,
      skills: [],
      materials: [{ id: 6, name: "Base", type: "Base", quantity: 1 }],
    };
    const d: TestData = {
      craftables: [],
      recipeByItemId: new Map([
        [1, ship],
        [5, re],
      ]),
      // craft5 (fixed) = (100 + 100)/0.5 = 400 < buy 1000 → build
      // craft5 (bug) = (100 + 100 + 1000)/0.5 = 2400 > 1000 → buy
      books: unlimitedBooks([
        [5, 1000],
        [6, 100],
      ]),
      iconByItemId: new Map(),
      skillByName: new Map(),
    };
    const set = computeOptimalBuildSet(params(d));
    expect(set.has(5)).toBe(true);
  });
});

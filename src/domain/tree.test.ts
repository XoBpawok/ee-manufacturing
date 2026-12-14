import { describe, expect, it } from "vitest";
import type { Recipe, Skill } from "../api/types";
import { order, unlimitedBooks, type TestData } from "./testBooks";
import { buildTree, summarizeTree, fullBuildSet, computeCalculation, MAX_PASSES, type TreeParams } from "./tree";
import type { Book } from "./orderbook";

// Tree: Ship(1) ← 2× Component(2) ← 10× Mineral(3, not craftable)
export function makeData(): TestData {
  const skillByName = new Map<string, Skill>([
    ["S", { name: "S", efficiency: [0, 0, 0, 0, 0], time: [0, 0, 0, 0, 0] }],
  ]);
  const shipBp: Recipe = {
    itemId: 1,
    blueprintId: 9001,
    name: "Ship",
    categoryName: "Ship",
    groupName: "Dread",
    groupId: 0,
    materialBase: 100,
    materialFloor: 75,
    kind: "manufacture",
    outputNumber: 1,
    manufactureCost: 1000,
    manufactureTime: 100,
    passRate: 1,
    skills: ["S"],
    materials: [{ id: 2, name: "Component", type: "Component", quantity: 2 }],
  };
  const compBp: Recipe = {
    itemId: 2,
    blueprintId: 9002,
    name: "Component",
    categoryName: "Component",
    groupName: "Cap",
    groupId: 0,
    materialBase: 100,
    materialFloor: 75,
    kind: "manufacture",
    outputNumber: 1,
    manufactureCost: 50,
    manufactureTime: 10,
    passRate: 1,
    skills: ["S"],
    materials: [{ id: 3, name: "Mineral", type: "Mineral", quantity: 10 }],
  };
  return {
    craftables: [
      { id: 1, name: "Ship", groupName: "Dread", categoryName: "Ship" },
      { id: 2, name: "Component", groupName: "Cap", categoryName: "Component" },
    ],
    recipeByItemId: new Map([
      [1, shipBp],
      [2, compBp],
    ]),
    books: unlimitedBooks([
      [2, 500],
      [3, 5],
      [1, 99999],
    ]),
    iconByItemId: new Map(),
    skillByName,
  };
}

function baseParams(data: TestData, buildSet: Set<number>): TreeParams {
  return {
    data,
    books: data.books,
    rootItemId: 1,
    desiredQty: 1,
    levels: new Map(),
    materialEfficiency: null,
    buildSet,
    priceOverrides: new Map(),
  };
}

describe("buildTree + summarizeTree", () => {
  it("дефолт: компонент купується, не розкривається", () => {
    const params = baseParams(makeData(), new Set());
    const tree = buildTree(params);
    expect(tree.mode).toBe("build");
    expect(tree.children.filter((c) => !c.isBlueprint)).toHaveLength(1);
    const comp = tree.children[0];
    expect(comp.mode).toBe("buy");
    expect(comp.quantity).toBe(2);
    expect(comp.buyCost).toBe(2 * 500);

    const sum = summarizeTree(tree, params);
    expect(sum.totalJobCost).toBe(1000); // ship job only
    expect(sum.totalBuyCost).toBe(1000); // 2 components × 500
    expect(sum.grandTotal).toBe(2000);
    expect(sum.buyFinishedCost).toBe(99999);
  });

  it("build компонента розкриває мінерали", () => {
    const params = baseParams(makeData(), new Set([2]));
    const tree = buildTree(params);
    const comp = tree.children[0];
    expect(comp.mode).toBe("build");
    expect(comp.runs).toBe(2); // 2 components, output 1
    expect(comp.children.filter((c) => !c.isBlueprint)).toHaveLength(1); // + unpriced blueprint node
    const mineral = comp.children[0];
    expect(mineral.mode).toBe("buy");
    expect(mineral.craftable).toBe(false);
    expect(mineral.quantity).toBe(20); // 10 × 2 runs

    const sum = summarizeTree(tree, params);
    expect(sum.totalBuyCost).toBe(20 * 5); // minerals only
    expect(sum.totalJobCost).toBe(1000 + 50 * 2); // ship + 2 component jobs
    expect(sum.shoppingList).toHaveLength(1);
    expect(sum.shoppingList[0].name).toBe("Mineral");
  });

  it("desiredQty масштабує дерево", () => {
    const params = { ...baseParams(makeData(), new Set([2])), desiredQty: 3 };
    const tree = buildTree(params);
    expect(tree.runs).toBe(3);
    expect(tree.children[0].quantity).toBe(6); // 2 × 3
    const sum = summarizeTree(tree, params);
    expect(sum.buyFinishedCost).toBe(99999 * 3);
    expect(sum.producedQty).toBe(3);
    expect(sum.unitCraftCost).toBeCloseTo(sum.grandTotal / 3);
  });

  it("рецепт з output > 1: прогін дає більше, ніж просили — ціна крафту за шт. ділиться на вихід", () => {
    const data = makeData();
    data.recipeByItemId.set(1, { ...data.recipeByItemId.get(1)!, outputNumber: 10 });
    const books = unlimitedBooks([
      [2, 500],
      [3, 5],
      [1, 99999],
      [9001, 3000],
    ]);
    const params = { ...baseParams(data, new Set()), books, desiredQty: 1 };
    const tree = buildTree(params);
    expect(tree.runs).toBe(1);
    const sum = summarizeTree(tree, params);
    expect(sum.feasible).toBe(true);
    expect(sum.grandTotal).toBe(1000 + 1000 + 3000); // job + 2 components + blueprint
    expect(sum.producedQty).toBe(10);
    expect(sum.unitCraftCost).toBeCloseTo(sum.grandTotal / 10);
    // 1 unit bought at 99999 vs 1 unit's share of the run, not the whole run.
    expect(sum.savings).toBeCloseTo(99999 - sum.grandTotal / 10);

    const sum12 = summarizeTree(buildTree({ ...params, desiredQty: 12 }), { ...params, desiredQty: 12 });
    expect(sum12.producedQty).toBe(20); // 2 runs × 10
  });

  it("relevantSkills збирає скіли лише з build-вузлів", () => {
    const buy = summarizeTree(buildTree(baseParams(makeData(), new Set())), baseParams(makeData(), new Set()));
    expect(buy.relevantSkills).toEqual(["S"]);
  });
});

describe("округлення кількості матеріалів по прогону (як у грі)", () => {
  // Ship(1) ← 5× Part(2) per run. Amend 131% (ручне ME): ceil(5×1.31)=7 на прогін,
  // 3 прогони = 21 (а не ceil(3×5×1.31)=20) — так рахує echoes.mobi /estimate.
  it("manufacture rounds materials per run", () => {
    const shipBp: Recipe = {
      itemId: 1,
      blueprintId: 9001,
      name: "Ship",
      categoryName: "Ship",
      groupName: "Dread",
      groupId: 0,
      materialBase: 150,
      materialFloor: 75,
      kind: "manufacture",
      outputNumber: 1,
      manufactureCost: 0,
      manufactureTime: 0,
      passRate: 1,
      skills: [],
      materials: [{ id: 2, name: "Part", type: "Part", quantity: 5 }],
    };
    const params: TreeParams = {
      data: {
        craftables: [],
        recipeByItemId: new Map([[1, shipBp]]),
        iconByItemId: new Map(),
        skillByName: new Map(),
      },
      books: unlimitedBooks([[2, 1]]),
      rootItemId: 1,
      desiredQty: 3,
      levels: new Map(),
      materialEfficiency: 131,
      buildSet: new Set(),
      priceOverrides: new Map(),
    };
    const tree = buildTree(params);
    expect(tree.runs).toBe(3);
    expect(tree.children[0].quantity).toBe(21);
  });
});

describe("job-cost skills (Capital Ship Components)", () => {
  // Ship(1) ← 2× CapComp(2, job cost cut by "Opt" skills) ← 10× Mineral(3)
  // Opt tiers: −2% per level each, as in the game data; factor = max(0.5, 1 − Σ).
  const optLevels = [0.02, 0.04, 0.06, 0.08, 0.1];
  function makeCapData(): TestData {
    const skillByName = new Map<string, Skill>([
      ["S", { name: "S", efficiency: [0, 0, 0, 0, 0], time: [0, 0, 0, 0, 0] }],
      ["Opt", { name: "Opt", efficiency: [], time: [], money: optLevels }],
      ["Advanced Opt", { name: "Advanced Opt", efficiency: [], time: [], money: optLevels }],
      ["Expert Opt", { name: "Expert Opt", efficiency: [], time: [], money: optLevels }],
    ]);
    const shipBp: Recipe = {
      itemId: 1,
      blueprintId: 9001,
      name: "Ship",
      categoryName: "Ship",
      groupName: "Dread",
      groupId: 0,
      materialBase: 100,
      materialFloor: 75,
      kind: "manufacture",
      outputNumber: 1,
      manufactureCost: 1000,
      manufactureTime: 100,
      passRate: 1,
      skills: ["S"],
      materials: [{ id: 2, name: "CapComp", type: "Components", quantity: 2 }],
    };
    const compBp: Recipe = {
      itemId: 2,
      blueprintId: 9002,
      name: "CapComp",
      categoryName: "Material",
      groupName: "Components",
      groupId: 1200050,
      materialBase: 100,
      materialFloor: 75,
      kind: "manufacture",
      outputNumber: 1,
      manufactureCost: 50,
      manufactureTime: 10,
      passRate: 1,
      skills: ["S"],
      materials: [{ id: 3, name: "Mineral", type: "Mineral", quantity: 10 }],
      moneySkills: ["Opt", "Advanced Opt", "Expert Opt"],
      moneyBase: 1,
      moneyFloor: 0.5,
    };
    return {
      craftables: [],
      recipeByItemId: new Map([
        [1, shipBp],
        [2, compBp],
      ]),
      books: unlimitedBooks([
        [2, 500],
        [3, 5],
        [1, 99999],
      ]),
      iconByItemId: new Map(),
      skillByName,
    };
  }

  function capParams(levels: Map<string, number>): TreeParams {
    const data = makeCapData();
    return {
      data,
      books: data.books,
      rootItemId: 1,
      desiredQty: 1,
      levels,
      materialEfficiency: null,
      buildSet: new Set([2]), // build the capital component
      priceOverrides: new Map(),
    };
  }

  it("макс. скіли: −30% вартості job компонента, root без змін", () => {
    const tree = buildTree(capParams(new Map()));
    const comp = tree.children[0];
    expect(comp.jobCost).toBeCloseTo(50 * 2 * 0.7);
    expect(tree.jobCost).toBe(1000); // the ship recipe has no job-cost skills
    expect(summarizeTree(tree, capParams(new Map())).totalJobCost).toBeCloseTo(1000 + 70);
  });

  it("рівні 0 → повна вартість; тири складаються", () => {
    const zero = new Map([
      ["Opt", 0],
      ["Advanced Opt", 0],
      ["Expert Opt", 0],
    ]);
    expect(buildTree(capParams(zero)).children[0].jobCost).toBe(50 * 2);
    const some = new Map([
      ["Opt", 5],
      ["Advanced Opt", 2],
      ["Expert Opt", 0],
    ]);
    expect(buildTree(capParams(some)).children[0].jobCost).toBeCloseTo(50 * 2 * (1 - 0.1 - 0.04));
  });

  it("Advanced без базового на 4 не діє (передумова тиру)", () => {
    const levels = new Map([
      ["Opt", 3],
      ["Advanced Opt", 5],
      ["Expert Opt", 5],
    ]);
    expect(buildTree(capParams(levels)).children[0].jobCost).toBeCloseTo(50 * 2 * (1 - 0.06));
  });

  it("знижка не зачіпає вартість блюпрінта", () => {
    const params = { ...capParams(new Map()), priceOverrides: new Map<number, number>([[9002, 100]]) };
    const comp = buildTree(params).children[0];
    const compBp = comp.children.find((c) => c.isBlueprint)!;
    expect(compBp.buyCost).toBe(100 * 2);
  });

  it("job-cost скіли потрапляють у relevantSkills", () => {
    const params = capParams(new Map());
    const sum = summarizeTree(buildTree(params), params);
    expect(sum.relevantSkills).toEqual(expect.arrayContaining(["Opt", "Advanced Opt", "Expert Opt"]));
  });
});

describe("blueprint cost (некрафтований блюпрінт)", () => {
  it("блюпрінт із відомою ціною → дочірній buy-вузол у totalBlueprintCost", () => {
    const data = makeData();
    const params = {
      ...baseParams(data, new Set([2])),
      priceOverrides: new Map<number, number>([
        [9001, 1000],
        [9002, 100],
      ]),
    };
    const tree = buildTree(params);
    const rootBp = tree.children.find((c) => c.isBlueprint)!;
    expect(rootBp.itemId).toBe(9001);
    expect(rootBp.mode).toBe("buy");
    expect(rootBp.craftable).toBe(false);
    expect(rootBp.buyCost).toBe(1000); // attempts = 1
    const comp = tree.children.find((c) => c.itemId === 2)!;
    const compBp = comp.children.find((c) => c.isBlueprint)!;
    expect(compBp.buyCost).toBe(100 * 2); // 2 runs
    // root nodeTotal = all children (including the blueprint) + jobCost
    const childrenTotal = tree.children.reduce((s, c) => s + c.nodeTotal, 0);
    expect(tree.nodeTotal).toBe(childrenTotal + tree.jobCost);

    const sum = summarizeTree(tree, params);
    expect(sum.totalBlueprintCost).toBe(1000 + 200);
    expect(sum.grandTotal).toBe(sum.totalBuyCost + sum.totalJobCost + sum.totalBlueprintCost);
    // bought blueprints do not appear in the material list
    expect(sum.shoppingList.some((m) => m.itemId === 9001 || m.itemId === 9002)).toBe(false);
  });

  it("блюпрінт без ціни й без рецепту — вузол «немає на ринку», вартість невідома", () => {
    const params = baseParams(makeData(), new Set([2]));
    const tree = buildTree(params);
    const bp = tree.children.find((c) => c.isBlueprint)!;
    expect(bp.itemId).toBe(9001);
    expect(bp.mode).toBe("buy");
    expect(bp.priceKnown).toBe(false);
    expect(bp.buyCost).toBe(0);
    const sum = summarizeTree(tree, params);
    expect(sum.unpricedItems.map((u) => u.itemId).sort()).toEqual([9001, 9002]);
  });

  it("fullBuildSet збирає всі craftable у піддереві (без блюпрінтів)", () => {
    const set = fullBuildSet(makeData(), 1);
    expect(set.has(2)).toBe(true); // component is craftable
    expect(set.has(3)).toBe(false); // mineral is not craftable
  });
});

describe("blueprint craft (craftable блюпрінт через реверс)", () => {
  // Ship(1) ← 2× Component(2); Ship consumes Ship Blueprint(60), which is itself
  // produced by reverse from Datacore(4). Component blueprint(9002) is not craftable.
  function makeBpData(): TestData {
    const skillByName = new Map<string, Skill>();
    const shipBp: Recipe = {
      itemId: 1,
      blueprintId: 60,
      name: "Ship",
      categoryName: "Ship",
      groupName: "Dread",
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
    const compBp: Recipe = {
      itemId: 2,
      blueprintId: 9002,
      name: "Component",
      categoryName: "Component",
      groupName: "Cap",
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
    const shipBpRecipe: Recipe = {
      itemId: 60,
      blueprintId: 60,
      name: "Ship Blueprint",
      categoryName: "Ship blueprint",
      groupName: "Dread Blueprints",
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
        [1, shipBp],
        [2, compBp],
        [60, shipBpRecipe],
      ]),
      books: unlimitedBooks([
        [2, 500],
        [3, 5],
        [1, 99999],
        [60, 2000],
        [4, 10],
      ]),
      iconByItemId: new Map(),
      skillByName,
    };
  }

  function bpParams(buildSet: Set<number>): TreeParams {
    return { ...baseParams(makeBpData(), buildSet) };
  }

  it("craftable блюпрінт за дефолтом — дочірній buy-вузол", () => {
    const params = bpParams(new Set());
    const tree = buildTree(params);
    const bp = tree.children.find((c) => c.isBlueprint)!;
    expect(bp.itemId).toBe(60);
    expect(bp.craftable).toBe(true);
    expect(bp.mode).toBe("buy");
    expect(bp.quantity).toBe(1); // attempts = runs = 1
    expect(bp.buyCost).toBe(2000);

    const sum = summarizeTree(tree, params);
    expect(sum.totalBlueprintCost).toBe(2000);
    expect(sum.totalBuyCost).toBe(2 * 500); // component only, without the blueprint
    expect(sum.totalJobCost).toBe(1000);
    expect(sum.grandTotal).toBe(1000 + 2000 + 1000);
  });

  it("блюпрінт у режимі build рекурсує в реверс-рецепт", () => {
    const params = bpParams(new Set([60]));
    const tree = buildTree(params);
    const bp = tree.children.find((c) => c.isBlueprint)!;
    expect(bp.mode).toBe("build");
    expect(bp.recipeKind).toBe("reverse");
    expect(bp.runs).toBe(1);
    expect(bp.attempts).toBe(2); // 1 / 0.5
    expect(bp.jobCost).toBe(30 * 2); // 60
    // the blueprint's reverse node has no blueprint child of its own
    expect(bp.children.some((c) => c.isBlueprint)).toBe(false);
    const datacore = bp.children[0];
    expect(datacore.itemId).toBe(4);
    expect(datacore.quantity).toBe(2); // ceil(1 × 2 attempts)
    expect(datacore.buyCost).toBe(20);
    expect(bp.nodeTotal).toBe(20 + 60);

    const sum = summarizeTree(tree, params);
    expect(sum.totalBlueprintCost).toBe(0); // the blueprint is built, not bought
    expect(sum.totalBuyCost).toBe(2 * 500 + 20); // component + datacore
    expect(sum.totalJobCost).toBe(1000 + 60); // ship + blueprint reverse
    expect(sum.grandTotal).toBe(sum.totalBuyCost + sum.totalJobCost + sum.totalBlueprintCost);
  });

  it("splits job time by recipe kind", () => {
    const params = bpParams(new Set([60, 2]));
    const s = summarizeTree(buildTree(params), params);
    expect(s.manufactureTime + s.reverseTime).toBe(s.totalTime);
    expect(s.reverseTime).toBeGreaterThan(0);
    expect(s.manufactureTime).toBeGreaterThan(0);
  });

  it("реверс-рецепт не нараховує вартість власного блюпрінта", () => {
    const params = { ...bpParams(new Set()), rootItemId: 60 };
    const tree = buildTree(params);
    expect(tree.recipeKind).toBe("reverse");
    expect(tree.children.every((c) => !c.isBlueprint)).toBe(true);
    // nodeTotal = datacore (buy) + jobCost; the blueprint's market price (2000) is NOT added
    expect(tree.nodeTotal).toBe(tree.children[0].buyCost + tree.jobCost);
  });
});

describe("немає на ринку", () => {
  it("craftable предмет без ціни крафтиться навіть у ручному режимі «купити»", () => {
    const data = makeData();
    data.books.delete(2); // component not on the market
    const params = baseParams(data, new Set()); // user did not choose to build it
    const comp = buildTree(params).children.find((c) => c.itemId === 2)!;
    expect(comp.mode).toBe("build");
    expect(comp.forcedBuild).toBe(true);
    expect(comp.priceKnown).toBe(false);
    expect(comp.nodeTotal).toBe(50 * 2 + 10 * 2 * 5); // job + minerals = own production cost
  });

  it("предмет із ціною на ринку не крафтиться примусово", () => {
    const comp = buildTree(baseParams(makeData(), new Set())).children.find((c) => c.itemId === 2)!;
    expect(comp.mode).toBe("buy");
    expect(comp.forcedBuild).toBe(false);
    expect(comp.priceKnown).toBe(true);
  });

  it("ручний override ціни робить предмет купівельним", () => {
    const data = makeData();
    data.books.delete(2);
    const params = { ...baseParams(data, new Set<number>()), priceOverrides: new Map([[2, 7]]) };
    const comp = buildTree(params).children.find((c) => c.itemId === 2)!;
    expect(comp.mode).toBe("buy");
    expect(comp.buyCost).toBe(14);
  });

  it("сировина без ціни — у списку unpricedItems, вартість не 0-ціна, а невідома", () => {
    const data = makeData();
    data.books.delete(3); // mineral not on the market, no recipe
    const params = {
      ...baseParams(data, new Set([2])),
      priceOverrides: new Map([
        [9001, 1],
        [9002, 1],
      ]),
    };
    const tree = buildTree(params);
    const mineral = tree.children.find((c) => c.itemId === 2)!.children.find((c) => c.itemId === 3)!;
    expect(mineral.priceKnown).toBe(false);
    const sum = summarizeTree(tree, params);
    expect(sum.unpricedItems).toEqual([{ itemId: 3, name: "Mineral", quantity: 20, available: 0 }]);
    expect(sum.feasible).toBe(false);
    expect(sum.shoppingList.find((m) => m.itemId === 3)!.priceKnown).toBe(false);
  });
});

describe("computeCalculation: market depth", () => {
  // Root(1) ← A(2) + B(3); A and B are each crafted from 2× Mineral(4).
  // Blueprints 91/92/93 are unlimited at 0-cost-ish prices so they don't matter.
  const mk = (itemId: number, bp: number, materials: Recipe["materials"]): Recipe => ({
    itemId,
    blueprintId: bp,
    name: `I${itemId}`,
    categoryName: "C",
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
    materials,
  });
  const recipes = new Map<number, Recipe>([
    [
      1,
      mk(1, 91, [
        { id: 2, name: "A", type: "P", quantity: 1 },
        { id: 3, name: "B", type: "P", quantity: 1 },
      ]),
    ],
    [2, mk(2, 92, [{ id: 4, name: "M", type: "Mineral", quantity: 2 }])],
    [3, mk(3, 93, [{ id: 4, name: "M", type: "Mineral", quantity: 2 }])],
  ]);
  const data = { craftables: [], recipeByItemId: recipes, iconByItemId: new Map(), skillByName: new Map() };
  const bpBooks = unlimitedBooks([
    [91, 1],
    [92, 1],
    [93, 1],
  ]);
  const calc = (mineral: { price: number; qty: number }[], extra: [number, Book][] = [], hasMore = false) => {
    const books = new Map(bpBooks);
    books.set(4, { orders: mineral.map((o) => order(o.price, o.qty)), hasMore });
    for (const [id, b] of extra) books.set(id, b);
    return computeCalculation({
      data,
      rootItemId: 1,
      desiredQty: 1,
      levels: new Map(),
      materialEfficiency: null,
      books,
      priceOverrides: new Map(),
      auto: false,
      manualBuildSet: new Set([2, 3]),
    });
  };

  it("prices the TOTAL quantity across the tree off the book, cheapest first", () => {
    // need 2 + 2 = 4: 2 @10 + 2 @20 = 60 (not 4 × 10)
    const { summary, tree } = calc([
      { price: 20, qty: 3 },
      { price: 10, qty: 2 },
    ]);
    expect(summary.feasible).toBe(true);
    expect(summary.totalBuyCost).toBe(60);
    const minerals = tree.children.flatMap((c) => c.children).filter((c) => c.itemId === 4);
    expect(minerals.map((m) => m.unitPrice)).toEqual([15, 15]);
  });

  it("not enough on the market and no recipe → the recipe is infeasible", () => {
    const { summary } = calc([{ price: 10, qty: 3 }]);
    expect(summary.feasible).toBe(false);
    expect(summary.unpricedItems).toEqual([{ itemId: 4, name: "M", quantity: 4, available: 3 }]);
  });

  it("an item the market cannot supply in full is crafted instead of bought", () => {
    // A is on the market, but only 0 units… 1 needed → crafted although "buy" was chosen
    const books = new Map(bpBooks);
    books.set(4, { orders: [order(1, Infinity)], hasMore: false });
    books.set(2, { orders: [order(5, 0)], hasMore: false });
    books.set(3, { orders: [order(5, 1)], hasMore: false });
    const { tree } = computeCalculation({
      data,
      rootItemId: 1,
      desiredQty: 1,
      levels: new Map(),
      materialEfficiency: null,
      books,
      priceOverrides: new Map(),
      auto: false,
      manualBuildSet: new Set(),
    });
    const a = tree.children.find((c) => c.itemId === 2)!;
    const b = tree.children.find((c) => c.itemId === 3)!;
    expect(a.mode).toBe("build");
    expect(a.forcedBuild).toBe(true);
    expect(b.mode).toBe("buy");
    expect(b.buyCost).toBe(5);
  });

  it("asks for deeper pages when the loaded ones don't cover the quantity", () => {
    const { needsMore, summary } = calc([{ price: 10, qty: 1 }], [], true);
    expect(needsMore.has(4)).toBe(true);
    expect(summary.feasible).toBe(false);
  });

  it("finished item: buying walks its book, sell price = cheapest order", () => {
    const { summary } = calc(
      [{ price: 1, qty: 10 }],
      [[1, { orders: [order(100, 1), order(300, 5)], hasMore: false }]],
    );
    expect(summary.sellPrice).toBe(100);
    expect(summary.buyFinishedCost).toBe(100);
  });

  it("auto mode never picks 'buy' for an item the market cannot supply", () => {
    const books = new Map(bpBooks);
    books.set(4, { orders: [order(100, Infinity)], hasMore: false });
    books.set(2, { orders: [order(1, 0)], hasMore: false }); // listed, nothing left
    books.set(3, { orders: [order(1, 5)], hasMore: false });
    const { buildSet, summary } = computeCalculation({
      data,
      rootItemId: 1,
      desiredQty: 1,
      levels: new Map(),
      materialEfficiency: null,
      books,
      priceOverrides: new Map(),
      auto: true,
      manualBuildSet: new Set(),
    });
    expect(buildSet.has(2)).toBe(true);
    expect(buildSet.has(3)).toBe(false); // 1 ISK on the market vs 200 to craft
    expect(summary.feasible).toBe(true);
  });
});

describe("market short: buy what it has, craft the rest", () => {
  // Root(1) ← 1× A(2); A ← 2× M(4); blueprints 91 (root) and 92 (A).
  // 91 can be reverse-engineered from 1× datacore D(5); 92 has no recipe.
  const mk = (itemId: number, bp: number, materials: Recipe["materials"], extra: Partial<Recipe> = {}): Recipe => ({
    itemId,
    blueprintId: bp,
    name: `I${itemId}`,
    categoryName: "C",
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
    materials,
    ...extra,
  });
  const recipes = new Map<number, Recipe>([
    [1, mk(1, 91, [{ id: 2, name: "A", type: "P", quantity: 1 }])],
    [2, mk(2, 92, [{ id: 4, name: "M", type: "Mineral", quantity: 2 }])],
    [91, mk(91, 0, [{ id: 5, name: "D", type: "Datacore", quantity: 1 }], { kind: "reverse", manufactureCost: 10 })],
  ]);
  const data = { craftables: [], recipeByItemId: recipes, iconByItemId: new Map(), skillByName: new Map() };
  const run = (books: Map<number, Book>, desiredQty: number, auto = false, build: number[] = []) =>
    computeCalculation({
      data,
      rootItemId: 1,
      desiredQty,
      levels: new Map(),
      materialEfficiency: null,
      books,
      priceOverrides: new Map(),
      auto,
      manualBuildSet: new Set(build),
    });
  const base = () =>
    unlimitedBooks([
      [91, 1],
      [92, 1],
      [4, 3],
      [5, 7],
    ]);

  it("buys the units on the market and crafts only the remainder", () => {
    const books = base();
    books.set(2, { orders: [order(5, 1)], hasMore: false }); // 1 A on the market, 3 needed
    const { tree, summary } = run(books, 3);
    const a = tree.children.find((c) => c.itemId === 2)!;
    expect(a.mode).toBe("build");
    expect(a.forcedBuild).toBe(true);
    expect(a.partialBuyQty).toBe(1);
    expect(a.runs).toBe(2);
    expect(a.buyCost).toBe(5);
    // 1 × 5 bought + 2 runs × (2 M × 3 + blueprint 1)
    expect(a.nodeTotal).toBe(5 + 2 * (6 + 1));
    expect(summary.feasible).toBe(true);
    expect(summary.shoppingList.find((m) => m.itemId === 2)).toMatchObject({ quantity: 1, total: 5 });
    expect(summary.jobs.find((j) => j.itemId === 2)!.runs).toBe(2);
    expect(summary.grandTotal).toBe(tree.nodeTotal);
  });

  it("auto mode buys the short item's units when they are cheaper than crafting", () => {
    const books = base();
    books.set(2, { orders: [order(5, 1)], hasMore: false }); // 5 < 7 to craft
    const { tree, buildSet } = run(books, 3, true);
    expect(buildSet.has(2)).toBe(false);
    expect(tree.children.find((c) => c.itemId === 2)!.partialBuyQty).toBe(1);
  });

  it("a short blueprint: buy the ones on sale, reverse-engineer the rest", () => {
    const books = base();
    books.set(91, { orders: [order(100, 2)], hasMore: false }); // 2 blueprints, 3 needed
    books.set(2, { orders: [order(1, Infinity)], hasMore: false });
    const { tree, summary } = run(books, 3);
    const bp = tree.children.find((c) => c.isBlueprint)!;
    expect(bp.mode).toBe("build");
    expect(bp.recipeKind).toBe("reverse");
    expect(bp.partialBuyQty).toBe(2);
    expect(bp.runs).toBe(1);
    expect(summary.totalBlueprintCost).toBe(200); // bought part only
    expect(summary.totalJobCost).toBe(10); // one reverse job
    expect(summary.shoppingList.some((m) => m.itemId === 91)).toBe(false);
    expect(summary.feasible).toBe(true);
  });

  it("an item without a recipe stays infeasible when short", () => {
    const books = base();
    books.set(92, { orders: [order(1, 1)], hasMore: false }); // A's blueprint: no recipe, 1 of 3
    const { tree, summary } = run(books, 3, false, [2]);
    const bp92 = tree.children[0].children.find((c) => c.isBlueprint)!;
    expect(bp92.mode).toBe("buy");
    expect(bp92.priceKnown).toBe(false);
    expect(summary.feasible).toBe(false);
    expect(summary.unpricedItems).toMatchObject([{ itemId: 92, quantity: 3, available: 1 }]);
  });

  it("several positions share the market units; Σ bought = one walk", () => {
    // Root(1) ← A(2) + B(3); each needs 2× X(6) (craftable from 1× M), 3 X on the market.
    const r = new Map<number, Recipe>([
      [
        1,
        mk(1, 0, [
          { id: 2, name: "A", type: "P", quantity: 1 },
          { id: 3, name: "B", type: "P", quantity: 1 },
        ]),
      ],
      [2, mk(2, 0, [{ id: 6, name: "X", type: "P", quantity: 2 }])],
      [3, mk(3, 0, [{ id: 6, name: "X", type: "P", quantity: 2 }])],
      [6, mk(6, 0, [{ id: 4, name: "M", type: "Mineral", quantity: 1 }])],
    ]);
    const books = unlimitedBooks([[4, 50]]);
    books.set(6, { orders: [order(10, 2), order(20, 1)], hasMore: false });
    const { tree, summary } = computeCalculation({
      data: { ...data, recipeByItemId: r },
      rootItemId: 1,
      desiredQty: 1,
      levels: new Map(),
      materialEfficiency: null,
      books,
      priceOverrides: new Map(),
      auto: false,
      manualBuildSet: new Set([2, 3]),
    });
    const xs = tree.children.map((c) => c.children.find((x) => x.itemId === 6)!);
    const bought = xs.reduce((s, x) => s + (x.mode === "buy" ? x.quantity : x.partialBuyQty), 0);
    expect(bought).toBe(3);
    expect(summary.shoppingList.find((m) => m.itemId === 6)).toMatchObject({ quantity: 3, total: 40 });
    expect(summary.grandTotal).toBe(40 + 50); // 3 X bought (10+10+20), 1 X crafted from 1 M
  });
});

describe("computeCalculation: an item short only for an earlier plan", () => {
  // Ship(1) ← 2× Comp(2) + 5× Raw(3); Comp ← 10× Raw. Raw: only 10 on the market.
  // Crafting Comp (100 < 500) needs 25 Raw → short; the optimizer then buys Comp and
  // the tree needs just 5 Raw, which the market has: feasible, Raw bought.
  function data(): TestData {
    const base = {
      groupName: "G",
      groupId: 0,
      materialBase: 100,
      materialFloor: 75,
      kind: "manufacture" as const,
      outputNumber: 1,
      manufactureTime: 10,
      passRate: 1,
      skills: [],
      blueprintId: 0,
    };
    const ship: Recipe = {
      ...base,
      itemId: 1,
      name: "Ship",
      categoryName: "Ship",
      manufactureCost: 1000,
      materials: [
        { id: 2, name: "Comp", type: "Component", quantity: 2 },
        { id: 3, name: "Raw", type: "Mineral", quantity: 5 },
      ],
    };
    const comp: Recipe = {
      ...base,
      itemId: 2,
      name: "Comp",
      categoryName: "Component",
      manufactureCost: 50,
      materials: [{ id: 3, name: "Raw", type: "Mineral", quantity: 10 }],
    };
    const books = unlimitedBooks([
      [2, 500],
      [1, 99999],
    ]);
    books.set(3, { orders: [order(5, 10)], hasMore: false });
    return {
      craftables: [],
      recipeByItemId: new Map([
        [1, ship],
        [2, comp],
      ]),
      books,
      iconByItemId: new Map(),
      skillByName: new Map(),
    };
  }

  it("auto mode buys the item again once the plan needs less than the market has", () => {
    const d = data();
    const r = computeCalculation({
      data: d,
      rootItemId: 1,
      desiredQty: 1,
      levels: new Map(),
      materialEfficiency: null,
      books: d.books,
      priceOverrides: new Map(),
      auto: true,
      manualBuildSet: new Set(),
    });
    expect(r.summary.feasible).toBe(true);
    expect(r.buildSet.has(2)).toBe(false);
    const raw = r.summary.shoppingList.find((m) => m.itemId === 3)!;
    expect(raw.quantity).toBe(5);
    expect(r.summary.grandTotal).toBe(1000 + 2 * 500 + 5 * 5);
  });
});

describe("computeCalculation: auto mode oscillating between two plans", () => {
  // Ship(1) ← 10× Comp(2); Comp ← 3× Raw(3) @10 (NPC) = 30 per unit when crafted.
  // Comp book: 1 @10, then 100 @100. With nothing bought the optimizer prices Comp for one
  // unit (10 < 30 → buy); bought for 10 it averages 91 (> 30 → craft); crafted, it is priced
  // for one unit again → buy… The calculation must settle on the cheaper plan (craft).
  function data(): TestData {
    const base = {
      groupName: "G",
      groupId: 0,
      materialBase: 100,
      materialFloor: 75,
      kind: "manufacture" as const,
      outputNumber: 1,
      manufactureTime: 10,
      passRate: 1,
      skills: [],
      blueprintId: 0,
      manufactureCost: 0,
    };
    const ship: Recipe = {
      ...base,
      itemId: 1,
      name: "Ship",
      categoryName: "Ship",
      materials: [{ id: 2, name: "Comp", type: "Component", quantity: 10 }],
    };
    const comp: Recipe = {
      ...base,
      itemId: 2,
      name: "Comp",
      categoryName: "Component",
      materials: [{ id: 3, name: "Raw", type: "Mineral", quantity: 3 }],
    };
    const books = unlimitedBooks([
      [3, 10],
      [1, 99999],
    ]);
    books.set(2, { orders: [order(10, 1), order(100, 100)], hasMore: false });
    return {
      craftables: [],
      recipeByItemId: new Map([
        [1, ship],
        [2, comp],
      ]),
      books,
      iconByItemId: new Map(),
      skillByName: new Map(),
    };
  }

  it("picks the cheaper of the plans it cycles between", () => {
    const d = data();
    const r = computeCalculation({
      data: d,
      rootItemId: 1,
      desiredQty: 1,
      levels: new Map(),
      materialEfficiency: null,
      books: d.books,
      priceOverrides: new Map(),
      auto: true,
      manualBuildSet: new Set(),
    });
    expect(r.buildSet.has(2)).toBe(true);
    expect(r.summary.grandTotal).toBe(300);
  });

  it("stops at the cycle instead of running out of passes, priced as that plan alone", () => {
    const d = data();
    const params = {
      data: d,
      rootItemId: 1,
      desiredQty: 2,
      levels: new Map(),
      materialEfficiency: null,
      books: d.books,
      priceOverrides: new Map(),
    };
    const r = computeCalculation({ ...params, auto: true, manualBuildSet: new Set() });
    expect(r.passes).toBeLessThan(MAX_PASSES);
    const alone = computeCalculation({ ...params, auto: false, manualBuildSet: r.buildSet });
    expect(r.summary.grandTotal).toBe(alone.summary.grandTotal);
    expect(r.summary.grandTotal).toBe(600);
  });
});

describe("computeCalculation: a raw material without a recipe is short", () => {
  // Ship(1) ← 2× CompA(2) + 2× CompB(3); each Comp ← 10× Raw(4). Only 30 Raw on the market
  // (40 needed) @1. CompA sells for 100, CompB for 50 (10 of each).
  // Avoiding Raw entirely buys all four Comps (2×100 + 2×50 = 300). Better: craft three
  // Comps from the 30 Raw and buy one CompB (the cheapest per Raw freed): 30 + 50 = 80.
  function data(): TestData {
    const base = {
      groupName: "G",
      groupId: 0,
      materialBase: 100,
      materialFloor: 75,
      kind: "manufacture" as const,
      outputNumber: 1,
      manufactureTime: 10,
      passRate: 1,
      skills: [],
      blueprintId: 0,
      manufactureCost: 0,
    };
    const raw = { id: 4, name: "Raw", type: "Mineral", quantity: 10 };
    const ship: Recipe = {
      ...base,
      itemId: 1,
      name: "Ship",
      categoryName: "Ship",
      materials: [
        { id: 2, name: "CompA", type: "Component", quantity: 2 },
        { id: 3, name: "CompB", type: "Component", quantity: 2 },
      ],
    };
    const compA: Recipe = { ...base, itemId: 2, name: "CompA", categoryName: "Component", materials: [raw] };
    const compB: Recipe = { ...base, itemId: 3, name: "CompB", categoryName: "Component", materials: [raw] };
    const books = unlimitedBooks([[1, 99999]]);
    books.set(2, { orders: [order(100, 10)], hasMore: false });
    books.set(3, { orders: [order(50, 10)], hasMore: false });
    books.set(4, { orders: [order(1, 30)], hasMore: false });
    return {
      craftables: [],
      recipeByItemId: new Map([
        [1, ship],
        [2, compA],
        [3, compB],
      ]),
      books,
      iconByItemId: new Map(),
      skillByName: new Map(),
    };
  }

  it("crafts what the raw material allows and buys the rest of the cheapest consumer", () => {
    const d = data();
    const r = computeCalculation({
      data: d,
      rootItemId: 1,
      desiredQty: 1,
      levels: new Map(),
      materialEfficiency: null,
      books: d.books,
      priceOverrides: new Map(),
      auto: true,
      manualBuildSet: new Set(),
    });
    expect(r.summary.feasible).toBe(true);
    expect(r.summary.grandTotal).toBe(80);
    const compB = r.tree.children.find((c) => c.itemId === 3)!;
    expect(compB.mode).toBe("build");
    expect(compB.partialBuyQty).toBe(1);
    expect(r.summary.shoppingList.find((m) => m.itemId === 4)!.quantity).toBe(30);
  });

  it("manual mode keeps the user's plan (crafting both → infeasible)", () => {
    const d = data();
    const r = computeCalculation({
      data: d,
      rootItemId: 1,
      desiredQty: 1,
      levels: new Map(),
      materialEfficiency: null,
      books: d.books,
      priceOverrides: new Map(),
      auto: false,
      manualBuildSet: new Set([2, 3]),
    });
    expect(r.summary.feasible).toBe(false);
  });
});

describe("reverse: no-failure quantities", () => {
  // Core(1) — reverse, 40% — from 4× Relic(2) and 1× Part(3); Part is crafted from 10× Ore(4).
  const mk = (itemId: number, materials: Recipe["materials"], extra: Partial<Recipe> = {}): Recipe => ({
    itemId,
    blueprintId: 0,
    name: `I${itemId}`,
    categoryName: "C",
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
    materials,
    ...extra,
  });
  const recipes = new Map<number, Recipe>([
    [
      1,
      mk(
        1,
        [
          { id: 2, name: "Relic", type: "Relic", quantity: 4 },
          { id: 3, name: "Part", type: "P", quantity: 1 },
        ],
        { kind: "reverse", passRate: 0.4 },
      ),
    ],
    [3, mk(3, [{ id: 4, name: "Ore", type: "Mineral", quantity: 10 }])],
  ]);
  const data = { craftables: [], recipeByItemId: recipes, iconByItemId: new Map(), skillByName: new Map() };
  const { tree, summary } = computeCalculation({
    data,
    rootItemId: 1,
    desiredQty: 2,
    levels: new Map(),
    materialEfficiency: null,
    books: unlimitedBooks([
      [2, 1],
      [3, 1000],
      [4, 1],
    ]),
    priceOverrides: new Map(),
    auto: false,
    manualBuildSet: new Set([3]),
  });

  it("the reverse job's own materials: expected (× 2/0.4 = 5 attempts) and if every attempt succeeds (× 2)", () => {
    const relic = tree.children.find((c) => c.itemId === 2)!;
    expect(relic.quantity).toBe(20);
    expect(relic.noFailQty).toBe(8);
    const part = tree.children.find((c) => c.itemId === 3)!;
    expect(part.noFailQty).toBe(2);
    // deeper nodes carry no own value
    expect(part.children[0].noFailQty).toBeUndefined();
  });

  it("shopping list: exact for the job's materials, scaled by runs/attempts deeper down", () => {
    const line = (id: number) => summary.shoppingList.find((m) => m.itemId === id)!;
    expect(line(2)).toMatchObject({ quantity: 20, noFailQuantity: 8 });
    expect(line(4)).toMatchObject({ quantity: 50, noFailQuantity: 20 });
  });
});

describe("owned items", () => {
  // makeData: Ship(1, bp 9001) ← 2× Component(2, bp 9002) ← 10× Mineral(3)
  const data = makeData();
  const calc = (owned: [number, number][], build: number[] = [2], d: TestData = data) =>
    computeCalculation({
      data: d,
      rootItemId: 1,
      desiredQty: 1,
      levels: new Map(),
      materialEfficiency: null,
      books: d.books,
      priceOverrides: new Map(),
      auto: false,
      manualBuildSet: new Set(build),
      owned: new Map(owned),
    });
  const comp = (tree: ReturnType<typeof calc>["tree"]) => tree.children.find((c) => c.itemId === 2)!;

  it("повністю наявний craftable — лист без дітей і job", () => {
    const { tree, summary } = calc([[2, 2]]);
    expect(comp(tree)).toMatchObject({ ownedQty: 2, quantity: 0, nodeTotal: 0 });
    expect(comp(tree).children).toHaveLength(0);
    expect(summary.jobs.some((j) => j.itemId === 2)).toBe(false);
    expect(summary.shoppingList.some((m) => m.itemId === 2 || m.itemId === 3)).toBe(false);
    expect(summary.ownedUsed.get(2)).toBe(2);
  });

  it("частково наявний — крафт лише нестачі", () => {
    const { tree } = calc([[2, 1]]);
    expect(comp(tree)).toMatchObject({ ownedQty: 1, quantity: 1, runs: 1, mode: "build" });
    expect(comp(tree).children.find((c) => c.itemId === 3)!.quantity).toBe(10);
  });

  it("наявна сировина зменшує покупку", () => {
    const { summary } = calc([[3, 15]]);
    expect(summary.shoppingList.find((m) => m.itemId === 3)!.quantity).toBe(5);
  });

  it("наявне > потрібного — решта не використана, рядка з 0 немає", () => {
    const { summary } = calc([[3, 100]]);
    expect(summary.shoppingList.some((m) => m.itemId === 3)).toBe(false);
    expect(summary.ownedUsed.get(3)).toBe(20);
  });

  it("одна позиція за іншою: Σ взятого ≤ наявного", () => {
    const mk = (itemId: number, materials: Recipe["materials"]): Recipe => ({
      ...data.recipeByItemId.get(2)!,
      itemId,
      blueprintId: 0,
      name: `I${itemId}`,
      materials,
    });
    const d: TestData = {
      ...data,
      recipeByItemId: new Map([
        [
          1,
          mk(1, [
            { id: 2, name: "A", type: "P", quantity: 1 },
            { id: 5, name: "B", type: "P", quantity: 1 },
          ]),
        ],
        [2, mk(2, [{ id: 3, name: "M", type: "Mineral", quantity: 10 }])],
        [5, mk(5, [{ id: 3, name: "M", type: "Mineral", quantity: 7 }])],
      ]),
    };
    const { tree, summary } = calc([[3, 12]], [2, 5], d);
    const ms = tree.children.map((c) => c.children.find((x) => x.itemId === 3)!);
    expect(ms.map((m) => m.ownedQty)).toEqual([10, 2]);
    expect(ms.reduce((s, m) => s + m.quantity, 0)).toBe(5);
    expect(summary.shoppingList.find((m) => m.itemId === 3)!.quantity).toBe(5);
  });

  it("корінь не бере з наявного", () => {
    const { tree } = calc([[1, 5]]);
    expect(tree).toMatchObject({ ownedQty: 0, mode: "build", quantity: 1 });
  });

  it("наявний блюпрінт", () => {
    const { tree, summary } = calc([[9001, 1]]);
    const bp = tree.children.find((c) => c.isBlueprint)!;
    expect(bp).toMatchObject({ itemId: 9001, ownedQty: 1, quantity: 0 });
    expect(summary.totalBlueprintCost).toBe(0);
    expect(summary.unpricedItems.some((u) => u.itemId === 9001)).toBe(false);
  });

  it("реверс: noFailQty не більше нестачі", () => {
    const mk = (itemId: number, materials: Recipe["materials"], extra: Partial<Recipe> = {}): Recipe => ({
      ...data.recipeByItemId.get(2)!,
      itemId,
      blueprintId: 0,
      materials,
      skills: [],
      ...extra,
    });
    // Core(1) — reverse 40% — from 4× Relic(2); 2 runs → 5 attempts → 20 relics, 8 without failures.
    const d: TestData = {
      ...data,
      recipeByItemId: new Map([
        [1, mk(1, [{ id: 2, name: "Relic", type: "Relic", quantity: 4 }], { kind: "reverse", passRate: 0.4 })],
      ]),
      books: unlimitedBooks([[2, 1]]),
    };
    const { tree } = computeCalculation({
      data: d,
      rootItemId: 1,
      desiredQty: 2,
      levels: new Map(),
      materialEfficiency: null,
      books: d.books,
      priceOverrides: new Map(),
      auto: false,
      manualBuildSet: new Set(),
      owned: new Map([[2, 3]]),
    });
    expect(tree.children[0]).toMatchObject({ ownedQty: 3, quantity: 17, noFailQty: 5 });
  });

  it("предмет зник із дерева — ownedUsed без нього", () => {
    const { summary } = calc([
      [2, 2],
      [3, 10],
    ]);
    expect(summary.ownedUsed.has(3)).toBe(false);
  });
});

describe("owned items in auto mode", () => {
  it("crafts an item from owned materials when buying it would otherwise be cheaper", () => {
    // Component: buy 500; craft = 50 job + 10 Mineral × 100 = 1050 → bought. With 20 Mineral owned, crafting costs 50.
    const data = {
      ...makeData(),
      books: unlimitedBooks([
        [2, 500],
        [3, 100],
        [1, 99999],
      ]),
    };
    const run = (owned: Map<number, number>) =>
      computeCalculation({
        data,
        rootItemId: 1,
        desiredQty: 1,
        levels: new Map(),
        materialEfficiency: null,
        books: data.books,
        priceOverrides: new Map(),
        auto: true,
        manualBuildSet: new Set(),
        owned,
      });
    expect(run(new Map()).buildSet.has(2)).toBe(false);
    const r = run(new Map([[3, 20]]));
    expect(r.buildSet.has(2)).toBe(true);
    expect(r.summary.ownedUsed.get(3)).toBe(20);
    expect(r.summary.shoppingList.some((m) => m.itemId === 2 || m.itemId === 3)).toBe(false);
  });

  it("owned units run out: the rest is priced at the market again", () => {
    // Only 5 Mineral owned of the 20 needed: crafting = 50 + 15 × 100 per… still dearer than buying at 500.
    const data = {
      ...makeData(),
      books: unlimitedBooks([
        [2, 500],
        [3, 100],
        [1, 99999],
      ]),
    };
    const r = computeCalculation({
      data,
      rootItemId: 1,
      desiredQty: 1,
      levels: new Map(),
      materialEfficiency: null,
      books: data.books,
      priceOverrides: new Map(),
      auto: true,
      manualBuildSet: new Set(),
      owned: new Map([[3, 5]]),
    });
    expect(r.summary.grandTotal).toBeLessThanOrEqual(2 * 500 + 1000);
  });
});

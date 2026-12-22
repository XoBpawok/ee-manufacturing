import { describe, expect, it } from "vitest";
import type { GameData, Recipe, Skill } from "../api/types";
import type { SkillMeta } from "../api/skillMeta";
import type { SalesData } from "./sales";
import { currentLevels, planSkillTraining, type SkillPlanInput } from "./skillPlan";
import { skillPointsAt } from "./skillPoints";
import { evaluateSkillsValue } from "./skillsValue";
import { unlimitedBooks } from "./testBooks";

const PREFIX = ["", "Advanced ", "Expert "];
const RANKS = [0.5, 2, 8];
const family = (base: string) => PREFIX.map((p) => p + base);
const RIG = family("Rig Manufacture");
const SHIP = family("Ship Manufacture");
const ALL = [...RIG, ...SHIP];

const skill = (name: string): [string, Skill] => [
  name,
  { name, efficiency: [4, 8, 12, 16, 20], time: [-0.05, -0.1, -0.15, -0.2, -0.25] },
];
const recipe = (itemId: number, skills: string[], quantity: number): [number, Recipe] => [
  itemId,
  {
    itemId,
    kind: "manufacture",
    blueprintId: 0,
    name: `#${itemId}`,
    categoryName: "",
    groupName: "",
    groupId: 0,
    outputNumber: 1,
    manufactureCost: 0,
    manufactureTime: 3600,
    passRate: 1,
    materialBase: 150,
    materialFloor: 75,
    skills,
    materials: [{ id: 3, name: "Mineral", type: "Mineral", quantity }],
  },
];

const sales: SalesData = {
  updatedAt: Date.UTC(2026, 11, 14),
  startedAt: Date.UTC(2026, 11, 1),
  items: new Map([
    [1, [2, 14, 14]],
    [2, [1, 7, 7]],
  ]),
  prices: new Map(),
  probable: new Map(),
  real: new Map([
    [1, { vwap: 3000, units: 14 }],
    [2, { vwap: 9000, units: 7 }],
  ]),
};
const meta: SkillMeta = {
  rankByName: new Map([RIG, SHIP].flatMap((f) => f.map((n, i): [string, number] => [n, RANKS[i]]))),
  jobsByName: new Map(),
};

function input(budget: number, over: Partial<SkillPlanInput> = {}): SkillPlanInput {
  const data: GameData = {
    craftables: [],
    iconByItemId: new Map(),
    skillByName: new Map(ALL.map(skill)),
    recipeByItemId: new Map([recipe(1, RIG, 100), recipe(2, SHIP, 500)]),
  };
  return {
    data,
    books: unlimitedBooks([
      [1, 3000],
      [2, 9000],
      [3, 10],
    ]),
    priceOverrides: new Map(),
    sales,
    levels: new Map(ALL.map((n) => [n, 0])),
    saleFee: 0,
    sellBasis: "ask",
    manLines: 1,
    revLines: 1,
    meta,
    asOf: sales.updatedAt,
    budget,
    ...over,
  };
}

/** Profit/day at the given levels, by the skills value page's own calculation. */
const profitAt = (levels: Map<string, number>) => evaluateSkillsValue({ ...input(0), levels }).baseline.perDay;

describe("currentLevels", () => {
  it("a locked tier counts as 0, a skill never set as 5", () => {
    const levels = new Map([
      [RIG[0], 3],
      [RIG[1], 5],
    ]);
    expect([...currentLevels([...RIG, SHIP[0]], levels).values()]).toEqual([3, 0, 0, 5]);
  });
});

describe("planSkillTraining", () => {
  it("stays within the budget and its totals add up", () => {
    const r = planSkillTraining(input(200_000));
    expect(r.steps.length).toBeGreaterThan(0);
    expect(r.spUsed).toBe(r.steps.reduce((s, x) => s + x.sp, 0));
    expect(r.spUsed).toBeLessThanOrEqual(200_000);
    expect(r.spLeft).toBe(200_000 - r.spUsed);
    expect(r.after - r.before).toBeCloseTo(
      r.steps.reduce((s, x) => s + x.gain, 0),
      4,
    );
  });

  it("the profit after the plan matches the skills value page at the trained levels", () => {
    const r = planSkillTraining(input(200_000));
    const levels = new Map(ALL.map((n) => [n, 0]));
    for (const c of r.steps.flatMap((s) => s.changes)) {
      expect(levels.get(c.name)).toBe(c.from); // steps continue from one another
      levels.set(c.name, c.to);
      expect(currentLevels(ALL, levels).get(c.name)).toBe(c.to); // and never train a locked tier
    }
    expect(r.after).toBeCloseTo(profitAt(levels), 4);
  });

  it("comes within 5% of the best gain found by trying every combination", () => {
    // Every state of one family that can be trained.
    const states: number[][] = [];
    for (let b = 0; b <= 5; b++)
      for (let a = 0; a <= (b >= 4 ? 5 : 0); a++) for (let e = 0; e <= (a === 5 ? 5 : 0); e++) states.push([b, a, e]);
    const cost = (s: number[]) => s.reduce((sum, l, i) => sum + skillPointsAt(RANKS[i], l), 0);
    const all = states.flatMap((x) =>
      states.map((y) => {
        const levels = new Map([...RIG.map((n, i) => [n, x[i]]), ...SHIP.map((n, i) => [n, y[i]])] as [
          string,
          number,
        ][]);
        return { sp: cost(x) + cost(y), profit: profitAt(levels) };
      }),
    );
    const before = profitAt(new Map(ALL.map((n) => [n, 0])));
    for (const budget of [5_000, 50_000, 300_000, 1_500_000]) {
      const best = Math.max(...all.filter((o) => o.sp <= budget).map((o) => o.profit)) - before;
      const r = planSkillTraining(input(budget));
      expect(best).toBeGreaterThan(0);
      expect(r.after - r.before).toBeGreaterThanOrEqual(best * 0.95);
      expect(r.after - r.before).toBeLessThanOrEqual(best + 1e-3);
    }
  });

  it("nothing affordable: no steps, only what to save for", () => {
    const r = planSkillTraining(input(10));
    expect(r.steps).toEqual([]);
    expect(r.spLeft).toBe(10);
    expect(r.next!.sp).toBeGreaterThan(10);
  });

  it("everything trained: no steps and nothing to save for", () => {
    const r = planSkillTraining(input(1_000_000, { levels: new Map() }));
    expect(r.steps).toEqual([]);
    expect(r.next).toBeNull();
  });

  it("never offers a skill whose rank is unknown", () => {
    const rankByName = new Map([...meta.rankByName].filter(([n]) => !SHIP.includes(n)));
    const r = planSkillTraining(input(10_000_000, { meta: { ...meta, rankByName } }));
    const names = r.steps.flatMap((s) => s.changes.map((c) => c.name));
    expect(names.length).toBeGreaterThan(0);
    expect(names.some((n) => SHIP.includes(n))).toBe(false);
  });
});

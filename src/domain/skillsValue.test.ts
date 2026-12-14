import { describe, expect, it } from "vitest";
import type { GameData, Recipe, Skill } from "../api/types";
import { EMPTY_SKILL_META, type SkillMeta } from "../api/skillMeta";
import type { SalesData } from "./sales";
import { unlimitedBooks } from "./testBooks";
import { upgradePoints } from "./skillPoints";
import {
  evaluateSkillsValue,
  familyReach,
  levelsForTarget,
  lineBonus,
  skillKits,
  type SkillsValueInput,
} from "./skillsValue";

const tiers = (base: string, eff: number[]): [string, Skill][] =>
  ["", "Advanced ", "Expert "].map((p, i) => [
    p + base,
    { name: p + base, efficiency: eff.map((v) => v / (i + 1)), time: [-0.05, -0.1, -0.15, -0.2, -0.25], rate: eff },
  ]);
const RIG = ["Rig Manufacture", "Advanced Rig Manufacture", "Expert Rig Manufacture"];
const MIN = [
  "Minmatar Invention Principles",
  "Advanced Minmatar Invention Principles",
  "Expert Minmatar Invention Principles",
];

function recipe(p: Partial<Recipe> & Pick<Recipe, "itemId" | "kind" | "skills" | "materials">): Recipe {
  return {
    blueprintId: 0,
    name: `#${p.itemId}`,
    categoryName: "Rig",
    groupName: "Rig",
    groupId: 0,
    outputNumber: 1,
    manufactureCost: 10,
    manufactureTime: 3600,
    passRate: 1,
    materialBase: 150,
    materialFloor: 75,
    ...p,
  };
}

// Rig(1) ← 100 × Mineral(3); its blueprint (60) is reverse engineered from a Datacore (4).
function makeData(): GameData {
  return {
    craftables: [],
    iconByItemId: new Map(),
    skillByName: new Map([
      ...tiers("Rig Manufacture", [10, 20, 30, 40, 50]),
      ...tiers("Minmatar Invention Principles", [10, 20, 30, 40, 50]),
    ]),
    recipeByItemId: new Map([
      [
        1,
        recipe({
          itemId: 1,
          kind: "manufacture",
          blueprintId: 60,
          skills: RIG,
          materials: [{ id: 3, name: "Mineral", type: "Mineral", quantity: 100 }],
        }),
      ],
      [
        60,
        recipe({
          itemId: 60,
          kind: "reverse",
          blueprintId: 60,
          passRate: 0.25,
          skills: MIN,
          materials: [{ id: 4, name: "Datacore", type: "Datacore", quantity: 1 }],
        }),
      ],
    ]),
  };
}

const sales: SalesData = {
  updatedAt: Date.UTC(2026, 11, 14),
  startedAt: Date.UTC(2026, 11, 1),
  items: new Map([[1, [2, 10, 10]]]),
  prices: new Map(),
  probable: new Map(),
  real: new Map([[1, { vwap: 3000, units: 10 }]]),
};

function input(levels: Map<string, number>, meta: SkillMeta = EMPTY_SKILL_META): SkillsValueInput {
  return {
    data: makeData(),
    books: unlimitedBooks([
      [1, 3000],
      [3, 10],
      [4, 100],
      [60, 5000],
    ]),
    priceOverrides: new Map(),
    sales,
    levels,
    saleFee: 0,
    sellBasis: "ask",
    manLines: 1,
    revLines: 1,
    meta,
    asOf: sales.updatedAt,
  };
}

const allZero = () => new Map([...RIG, ...MIN].map((n) => [n, 0]));

describe("levelsForTarget", () => {
  it("raises every tier to the target digits", () => {
    const cur = new Map([
      ["Rig Manufacture", 5],
      ["Advanced Rig Manufacture", 4],
      ["Expert Rig Manufacture", 5],
    ]);
    const next = levelsForTarget(cur, RIG, "553")!;
    expect(RIG.map((n) => next.get(n))).toEqual([5, 5, 5]);
  });
  it("null when already at or above the target", () => {
    const cur = new Map([
      ["Rig Manufacture", 5],
      ["Advanced Rig Manufacture", 5],
      ["Expert Rig Manufacture", 4],
    ]);
    expect(levelsForTarget(cur, RIG, "553")).toBeNull();
    expect(levelsForTarget(new Map(), RIG, "555")).toBeNull();
  });
});

describe("lineBonus", () => {
  const jobs = new Map([["Rig Manufacture", { m: [0, 0, 0, 0, 2], r: [0, 0, 0, 0, 0] }]]);
  it("counts the slots gained", () => {
    expect(lineBonus(jobs, RIG, new Map([["Rig Manufacture", 4]]), new Map([["Rig Manufacture", 5]]))).toEqual({
      m: 2,
      r: 0,
    });
  });
  it("nothing when the level does not change", () => {
    expect(lineBonus(jobs, RIG, new Map(), new Map())).toEqual({ m: 0, r: 0 });
  });
});

describe("chains and kits", () => {
  it("a kit pairs a manufacture family with the reverse family of its blueprints", () => {
    expect(skillKits(makeData())).toEqual([
      { manufacture: "Rig Manufacture", reverse: ["Minmatar Invention Principles"] },
    ]);
  });
  it("the reach includes the blueprint's reverse family even when the blueprint is on the market", () => {
    expect([...familyReach(makeData()).get(1)!].sort()).toEqual(["Minmatar Invention Principles", "Rig Manufacture"]);
  });
});

describe("evaluateSkillsValue", () => {
  it("from zero, training Rig Manufacture gains profit and costs SP", () => {
    const meta: SkillMeta = { rankByName: new Map(RIG.map((n, i) => [n, [0.5, 2, 8][i]])), jobsByName: new Map() };
    const r = evaluateSkillsValue(input(allZero(), meta));
    const opt = r.options.find(
      (o) => o.kind === "single" && o.families[0] === "Rig Manufacture" && o.target === "553",
    )!;
    expect(opt.gain.perDay).toBeGreaterThan(0);
    expect(opt.sp).toBeGreaterThan(0);
    expect(r.soldItems).toBe(1);
  });
  it("without skill meta: no SP, no line bonus; without a PLEX book: no Omega price", () => {
    const r = evaluateSkillsValue(input(allZero()));
    const opt = r.options.find((o) => o.families[0] === "Rig Manufacture")!;
    expect(opt.sp).toBeNull();
    expect(opt.lines).toEqual({ m: 0, r: 0 });
    expect(r.omegaIsk).toBeNull();
  });
  it("Omega costs 170 PLEX at the given PLEX price", () => {
    const r = evaluateSkillsValue({ ...input(allZero()), plexPrice: 1000 });
    expect(r.omegaIsk).toBe(170000);
  });
  it("a hole in the tiers: SP counts only the tier trained", () => {
    const ranks = new Map(RIG.map((n, i) => [n, [0.5, 2, 8][i]]));
    const levels = new Map([
      ...allZero(),
      ["Rig Manufacture", 5],
      ["Advanced Rig Manufacture", 4],
      ["Expert Rig Manufacture", 5],
    ]);
    const r = evaluateSkillsValue(input(levels, { rankByName: ranks, jobsByName: new Map() }));
    const opt = r.options.find(
      (o) => o.kind === "single" && o.families[0] === "Rig Manufacture" && o.target === "553",
    )!;
    expect(opt.sp).toBe(upgradePoints([{ rank: 2, from: 4, to: 5 }]));
    // Advanced 5 unlocks the stored Expert 5: the gain equals training everything from 540 to 555.
    const from540 = evaluateSkillsValue(
      input(new Map([...levels, ["Expert Rig Manufacture", 0]]), { rankByName: ranks, jobsByName: new Map() }),
    );
    const full = from540.options.find(
      (o) => o.kind === "single" && o.families[0] === "Rig Manufacture" && o.target === "555",
    )!;
    expect(opt.gain.perDay).toBeGreaterThan(0);
    expect(opt.gain.perDay).toBeCloseTo(full.gain.perDay, 6);
  });
  it("a kit reports synergy over its families alone", () => {
    const r = evaluateSkillsValue(input(allZero()));
    const kit = r.options.find((o) => o.kind === "kit" && o.target === "555")!;
    expect(kit.families).toEqual(["Rig Manufacture", "Minmatar Invention Principles"]);
    const alone = (f: string) =>
      r.options.find((o) => o.kind === "single" && o.families[0] === f && o.target === "555")?.gain.perDay ?? 0;
    expect(kit.synergy).toBeCloseTo(
      kit.gain.perDay - alone("Rig Manufacture") - alone("Minmatar Invention Principles"),
      6,
    );
  });
  it("kit synergy uses the family's gain alone even when that option was a duplicate", () => {
    // Rig 545: 553 already reaches 555 (Expert unlocks), so Rig 554/555 are duplicates and not listed.
    const levels = new Map([
      ...allZero(),
      ["Rig Manufacture", 5],
      ["Advanced Rig Manufacture", 4],
      ["Expert Rig Manufacture", 5],
    ]);
    const r = evaluateSkillsValue(input(levels));
    const single = (f: string, t: string) =>
      r.options.find((o) => o.kind === "single" && o.families[0] === f && o.target === t);
    expect(single("Rig Manufacture", "554")).toBeUndefined();
    const rigAlone = single("Rig Manufacture", "553")!.gain.perDay;
    expect(rigAlone).toBeGreaterThan(0);
    const kit = r.options.find((o) => o.kind === "kit" && o.target === "554")!;
    const invAlone = single("Minmatar Invention Principles", "554")?.gain.perDay ?? 0;
    expect(kit.synergy).toBeCloseTo(kit.gain.perDay - rigAlone - invAlone, 6);
  });
});

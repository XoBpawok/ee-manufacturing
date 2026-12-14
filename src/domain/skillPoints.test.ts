import { describe, expect, it } from "vitest";
import { skillPointsAt, upgradePoints } from "./skillPoints";

describe("skillPointsAt", () => {
  it("matches the in-game totals for a rank 0.22 skill", () => {
    expect([1, 2, 3, 4, 5].map((l) => skillPointsAt(0.22, l))).toEqual([55, 312, 1760, 9957, 56320]);
  });
  it("advanced and expert tiers at level 5", () => {
    expect(skillPointsAt(1.5, 5)).toBe(384000);
    expect(skillPointsAt(6, 5)).toBe(1536000);
  });
  it("level 0 costs nothing", () => {
    expect(skillPointsAt(0.22, 0)).toBe(0);
  });
});

describe("upgradePoints", () => {
  it("counts only the levels trained", () => {
    expect(upgradePoints([{ rank: 1.5, from: 4, to: 5 }])).toBe(384000 - 67883);
  });
  it("unknown rank of a tier to train → null", () => {
    expect(upgradePoints([{ rank: undefined, from: 0, to: 5 }])).toBeNull();
  });
  it("unknown rank of a tier already trained → 0", () => {
    expect(upgradePoints([{ rank: undefined, from: 5, to: 5 }])).toBe(0);
  });
});

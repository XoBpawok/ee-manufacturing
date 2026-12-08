import { describe, expect, it } from "vitest";
import type { Recipe, Skill } from "../api/types";
import {
  combineEfficiency,
  effectiveQuantity,
  effectiveSkillLevel,
  effectiveTime,
  isSkillUnlocked,
  materialAmend,
  materialFactor,
  skillPrerequisite,
  MAX_SKILL_LEVEL,
  type SkillLevels,
} from "./skills";

// Real Naglfar data (echoes.mobi /data + /api/v1/blueprints/60701000201/estimate).
const DN = "Dreadnought Manufacture";
const ADN = "Advanced Dreadnought Manufacture";
const EDN = "Expert Dreadnought Manufacture";
const CAP = "Capital Ship Manufacture";
const ACAP = "Advanced Capital Ship Manufacture";
const ECAP = "Expert Capital Ship Manufacture";
const dnTime = [0, -0.05, -0.1, -0.15, -0.2];
const capTime = [0, 0, -0.03, -0.06, -0.1];
const skillByName = new Map<string, Skill>([
  [DN, { name: DN, efficiency: [4, 8, 12, 16, 20], time: dnTime }],
  [ADN, { name: ADN, efficiency: [3, 6, 9, 12, 15], time: dnTime }],
  [EDN, { name: EDN, efficiency: [1, 2, 3, 4, 5], time: dnTime }],
  [CAP, { name: CAP, efficiency: [1, 2, 3, 4, 5], time: capTime }],
  [ACAP, { name: ACAP, efficiency: [1, 2, 3, 4, 5], time: capTime }],
  [ECAP, { name: ECAP, efficiency: [1, 2, 3, 4, 5], time: capTime }],
]);
const ALL = [DN, ADN, EDN, CAP, ACAP, ECAP];

const naglfar: Recipe = {
  itemId: 10701000201,
  blueprintId: 60701000201,
  name: "Naglfar",
  categoryName: "Ships",
  groupName: "Dreadnoughts",
  groupId: 1000070,
  kind: "manufacture",
  outputNumber: 1,
  manufactureCost: 2500000000,
  manufactureTime: 2400000,
  passRate: 1,
  skills: ALL,
  materialBase: 150,
  materialFloor: 75,
  materials: [{ id: 27011000000, name: "Capital Ship Maintenance Bay", type: "Components", quantity: 5 }],
};

const all = (lvl: number): SkillLevels => new Map(ALL.map((n) => [n, lvl]));
// Valid in-game combination (Advanced needs base ≥4); verified via /estimate: amend 127.
const partial: SkillLevels = new Map([
  [DN, 4],
  [ADN, 1],
  [EDN, 0],
  [CAP, 4],
  [ACAP, 0],
  [ECAP, 0],
]);

describe("materialAmend / effectiveQuantity / effectiveTime (game formula)", () => {
  it("untrained: amend 150, qty 8, base time", () => {
    expect(materialAmend(naglfar, all(0), skillByName)).toBe(150);
    expect(effectiveQuantity(5, naglfar, all(0), skillByName)).toBe(8);
    expect(effectiveTime(naglfar, all(0), skillByName)).toBe(2400000);
  });
  it("max skills (default empty map): amend 95, qty 5, time 895796", () => {
    expect(materialAmend(naglfar, new Map(), skillByName)).toBe(95);
    expect(effectiveQuantity(5, naglfar, new Map(), skillByName)).toBe(5);
    expect(effectiveTime(naglfar, new Map(), skillByName)).toBe(895796);
  });
  it("partial skills: amend 127, qty 7 per run, time 1917600", () => {
    expect(materialAmend(naglfar, partial, skillByName)).toBe(127);
    expect(effectiveQuantity(5, naglfar, partial, skillByName)).toBe(7);
    expect(effectiveTime(naglfar, partial, skillByName)).toBe(1917600);
  });
  it("float noise does not round up an exact result (100 × 109% = 109)", () => {
    expect(effectiveQuantity(100, naglfar, all(0), skillByName, 109)).toBe(109);
  });
  it("amend never drops below the floor", () => {
    expect(materialAmend({ ...naglfar, materialBase: 80 }, new Map(), skillByName)).toBe(75);
  });
  it("manual override replaces skills", () => {
    expect(materialFactor(naglfar, all(0), skillByName, 120)).toBeCloseTo(1.2);
    expect(effectiveQuantity(5, naglfar, all(5), skillByName, 120)).toBe(6);
  });
  it("unknown skill names (in levels or recipe) have no effect", () => {
    const levels: SkillLevels = new Map([...all(0), ["Old Removed Skill", 5]]);
    expect(materialAmend({ ...naglfar, skills: [...ALL, "Nope"] }, levels, skillByName)).toBe(150);
  });
  it("combineEfficiency sums reduction points", () => {
    expect(combineEfficiency(ALL, new Map(), skillByName)).toBe(55);
  });
});

describe("skillPrerequisite / isSkillUnlocked / effectiveSkillLevel", () => {
  const names = ["Dreadnought Manufacture", "Advanced Dreadnought Manufacture", "Expert Dreadnought Manufacture"];

  it("базовий скіл не має передумов", () => {
    expect(skillPrerequisite(names[0])).toBeNull();
  });
  it("адвансед вимагає базовий ≥4", () => {
    expect(skillPrerequisite(names[1])).toEqual({ name: names[0], minLevel: 4 });
  });
  it("експерт вимагає адвансед ≥5", () => {
    expect(skillPrerequisite(names[2])).toEqual({ name: names[1], minLevel: 5 });
  });

  it("адвансед заблокований, якщо базовий <4", () => {
    const levels: SkillLevels = new Map([[names[0], 3]]);
    expect(isSkillUnlocked(names[1], levels)).toBe(false);
    expect(effectiveSkillLevel(names[1], levels)).toBe(0);
  });
  it("адвансед розблокований, якщо базовий =4", () => {
    const levels: SkillLevels = new Map([
      [names[0], 4],
      [names[1], 3],
    ]);
    expect(isSkillUnlocked(names[1], levels)).toBe(true);
    expect(effectiveSkillLevel(names[1], levels)).toBe(3);
  });
  it("експерт заблокований, якщо адвансед <5, навіть якщо явно заданий рівень", () => {
    const levels: SkillLevels = new Map([
      [names[0], 5],
      [names[1], 4],
      [names[2], 5],
    ]);
    expect(isSkillUnlocked(names[2], levels)).toBe(false);
    expect(effectiveSkillLevel(names[2], levels)).toBe(0);
  });
  it("експерт розблокований лише коли адвансед =5", () => {
    const levels: SkillLevels = new Map([
      [names[0], 5],
      [names[1], 5],
      [names[2], 2],
    ]);
    expect(isSkillUnlocked(names[2], levels)).toBe(true);
    expect(effectiveSkillLevel(names[2], levels)).toBe(2);
  });
  it("без записів у мапі (дефолт = макс) усе розблоковано", () => {
    expect(effectiveSkillLevel(names[2], new Map())).toBe(MAX_SKILL_LEVEL);
  });
});

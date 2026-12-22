import type { Recipe, Skill } from "../api/types";

export const MAX_SKILL_LEVEL = 5;

export type SkillLevels = Map<string, number>; // skill name → level 0..5

/** `{skill name: level}` → levels; anything malformed is dropped. */
export function levelsFrom(obj: unknown): SkillLevels {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return new Map();
  return new Map(Object.entries(obj).filter(([, v]) => Number.isInteger(v) && v >= 0 && v <= MAX_SKILL_LEVEL));
}

/**
 * Total material-amend reduction (points) for a set of skills at the given levels.
 * The points of each skill are summed. Level 0 → no contribution.
 */
export function combineEfficiency(skillNames: string[], levels: SkillLevels, skillByName: Map<string, Skill>): number {
  let total = 0;
  for (const name of skillNames) {
    const skill = skillByName.get(name);
    if (!skill) continue;
    const level = effectiveSkillLevel(name, levels);
    if (level <= 0) continue;
    const value = skill.efficiency[level - 1];
    if (typeof value === "number") total += value;
  }
  return total;
}

/**
 * Total job-time multiplier for a set of skills at the given levels.
 * The `time` factors (negative) are added to 1: Π(1 + factor).
 */
export function combineTimeMultiplier(
  skillNames: string[],
  levels: SkillLevels,
  skillByName: Map<string, Skill>,
): number {
  let multiplier = 1;
  for (const name of skillNames) {
    const skill = skillByName.get(name);
    if (!skill) continue;
    const level = effectiveSkillLevel(name, levels);
    if (level <= 0) continue;
    const factor = skill.time[level - 1];
    if (typeof factor === "number") multiplier *= 1 + factor;
  }
  return multiplier;
}

/**
 * Prerequisite for a skill tier, derived from its name ("Advanced X" / "Expert X").
 * In-game, the Advanced tier can only be trained once the base skill is at least
 * level 4, and the Expert tier only once Advanced is at level 5.
 */
export function skillPrerequisite(name: string): { name: string; minLevel: number } | null {
  if (name.startsWith("Expert ")) {
    return { name: `Advanced ${name.slice("Expert ".length)}`, minLevel: MAX_SKILL_LEVEL };
  }
  if (name.startsWith("Advanced ")) {
    return { name: name.slice("Advanced ".length), minLevel: 4 };
  }
  return null;
}

/** Base skill name without an "Advanced "/"Expert " tier prefix. */
export function baseSkillName(name: string): string {
  if (name.startsWith("Expert ")) return name.slice("Expert ".length);
  if (name.startsWith("Advanced ")) return name.slice("Advanced ".length);
  return name;
}

/** Tier rank within a skill family: base (0) < Advanced (1) < Expert (2). */
function tierRank(name: string): number {
  if (name.startsWith("Expert ")) return 2;
  if (name.startsWith("Advanced ")) return 1;
  return 0;
}

/**
 * Sorts skill names so that the base, Advanced and Expert tiers of the same
 * skill family stay together, in that order (e.g. "Dreadnought Manufacture",
 * "Advanced Dreadnought Manufacture", "Expert Dreadnought Manufacture"),
 * with families themselves ordered alphabetically.
 */
export function sortSkillsByTier(names: string[]): string[] {
  return [...names].sort((a, b) => {
    const baseCompare = baseSkillName(a).localeCompare(baseSkillName(b));
    if (baseCompare !== 0) return baseCompare;
    return tierRank(a) - tierRank(b);
  });
}

/**
 * Effective level of a skill: 0 if its prerequisite tier isn't met (the skill
 * couldn't actually be trained), otherwise the stored/defaulted level.
 */
export function effectiveSkillLevel(name: string, levels: SkillLevels): number {
  const prereq = skillPrerequisite(name);
  if (prereq && effectiveSkillLevel(prereq.name, levels) < prereq.minLevel) return 0;
  return levels.get(name) ?? MAX_SKILL_LEVEL;
}

/** Whether a skill's tier is unlocked (its prerequisite, if any, is satisfied). */
export function isSkillUnlocked(name: string, levels: SkillLevels): boolean {
  const prereq = skillPrerequisite(name);
  if (!prereq) return true;
  return effectiveSkillLevel(prereq.name, levels) >= prereq.minLevel;
}

/**
 * In-game material amend % (as echoes.mobi /estimate reports it):
 *   max(floor, materialBase − Σ reduction points of the recipe's skills)
 * Untrained = materialBase (150); e.g. Naglfar at max skills = 95.
 */
export function materialAmend(recipe: Recipe, levels: SkillLevels, skillByName: Map<string, Skill>): number {
  const reduction = combineEfficiency(recipe.skills, levels, skillByName);
  return Math.max(recipe.materialFloor, recipe.materialBase - reduction);
}

/**
 * Continuous scaling factor applied to a material's untrained base quantity.
 * `meOverride` (in-game amend %, 75–150) replaces the skill-based amend.
 */
export function materialFactor(
  recipe: Recipe,
  levels: SkillLevels,
  skillByName: Map<string, Skill>,
  meOverride: number | null,
): number {
  return (meOverride ?? materialAmend(recipe, levels, skillByName)) / 100;
}

/** ceil that ignores floating-point noise (100 × 1.09 = 109.00000000000001 → 109). */
function ceilClean(x: number): number {
  return Math.ceil(x - 1e-9);
}

/**
 * Material quantity for ONE run: ceil(baseQty × amend/100). The game rounds per
 * run, so a job of N runs needs N × this value.
 */
export function effectiveQuantity(
  baseQuantity: number,
  recipe: Recipe,
  levels: SkillLevels,
  skillByName: Map<string, Skill>,
  meOverride: number | null = null,
): number {
  return ceilClean(baseQuantity * materialFactor(recipe, levels, skillByName, meOverride));
}

/**
 * Job ISK cost for one run (attempt), as the game / echoes.mobi /estimate compute it:
 *   base_money × max(money_floor, money_base − Σ reduction)
 * Only Capital Ship Components have job-cost skills ("… System Production Optimization",
 * −2% per level, three tiers → −30% at max); other recipes cost base_money.
 */
export function effectiveJobCost(recipe: Recipe, levels: SkillLevels, skillByName: Map<string, Skill>): number {
  const names = recipe.moneySkills;
  if (!names || names.length === 0) return recipe.manufactureCost;
  let reduction = 0;
  for (const name of names) {
    const level = effectiveSkillLevel(name, levels);
    const value = level > 0 ? skillByName.get(name)?.money?.[level - 1] : undefined;
    if (typeof value === "number") reduction += value;
  }
  const factor = Math.max(recipe.moneyFloor ?? 0.5, (recipe.moneyBase ?? 1) - reduction);
  return recipe.manufactureCost * factor;
}

/** Job time (seconds) for one run: ceil(untrained base time × Π(1 + time factor)). */
export function effectiveTime(recipe: Recipe, levels: SkillLevels, skillByName: Map<string, Skill>): number {
  return ceilClean(recipe.manufactureTime * combineTimeMultiplier(recipe.skills, levels, skillByName));
}

/** Σ success-rate points of a recipe's reverse skills at the given levels. */
export function combineRate(skillNames: string[], levels: SkillLevels, skillByName: Map<string, Skill>): number {
  let total = 0;
  for (const name of skillNames) {
    const rate = skillByName.get(name)?.rate;
    if (!rate) continue;
    const level = effectiveSkillLevel(name, levels);
    if (level > 0 && typeof rate[level - 1] === "number") total += rate[level - 1];
  }
  return total;
}

/**
 * Reverse-engineering success chance as the game shows it (echoes.mobi /estimate):
 *   min(1, pass_rate × (1 + (Σ skill points + facility points) / 100))
 * The points add up, then scale the base rate (0.25 with +50 skills +10 facility → 0.4).
 * Manufacturing → passRate (1).
 */
export function effectivePassRate(recipe: Recipe, levels: SkillLevels, skillByName: Map<string, Skill>): number {
  if (recipe.kind !== "reverse") return recipe.passRate;
  const points = combineRate(recipe.skills, levels, skillByName) + (recipe.facilityRatePoints ?? 0);
  return Math.min(1, recipe.passRate * (1 + points / 100));
}

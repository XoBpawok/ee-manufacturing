import type { Facilities, FacilityChannel } from "../domain/facility";

export type { Facilities };

// Normalized domain types (after parsing string→number from the API).

export interface Material {
  id: number;
  name: string;
  type: string;
  quantity: number;
}

export type RecipeKind = "manufacture" | "reverse";

/**
 * Item production recipe. The two recipe sources (manufacturing and reverse
 * engineering) do not overlap — each item has at most one recipe.
 */
export interface Recipe {
  itemId: number;
  blueprintId: number; // own id of the blueprint recipe (for the blueprint price)
  name: string;
  categoryName: string;
  groupName: string;
  groupId: number; // echoes.mobi group_id (1200050 = Capital Ship Components)
  kind: RecipeKind;
  outputNumber: number;
  manufactureCost: number;
  manufactureTime: number; // seconds, UNTRAINED base (skills reduce it)
  passRate: number; // BASE success probability (1 for manufacturing, <1 for reverse); see effectivePassRate
  skills: string[]; // names of relevant skills (reverse: success-rate/time skills)
  materialBase: number; // material amend % with no skills (150)
  materialFloor: number; // lowest possible material amend % (75)
  materials: Material[]; // quantity = UNTRAINED base per run (amend 100%)
  /** Skills that cut the job's ISK cost (Capital Ship Components: "… Production Optimization"). */
  moneySkills?: string[];
  moneyBase?: number; // job-cost factor with no skills (1)
  moneyFloor?: number; // lowest job-cost factor (0.5)
  /** Facility bonus channel (structure, modules, corp tech); none → no facility bonus. */
  facilityChannel?: FacilityChannel;
  /** Reverse only: facility success-rate points, added to the skills' points (applyFacility). */
  facilityRatePoints?: number;
}

export interface Skill {
  id?: number; // echoes.mobi skill_id (absent in hand-built test data)
  name: string;
  efficiency: number[]; // % quantity reduction, index 0..4 = level 1..5
  time: number[]; // time-reduction multiplier, index 0..4 = level 1..5
  money?: number[]; // job ISK cost reduction (fraction), index 0..4 = level 1..5
  rate?: number[]; // reverse success-rate points (relative %), index 0..4 = level 1..5
}

/** Item for the selector — a craftable item (derived from recipes). */
export interface CraftableItem {
  id: number;
  name: string;
  groupName: string;
  categoryName: string;
}

export interface GameData {
  craftables: CraftableItem[];
  recipeByItemId: Map<number, Recipe>;
  iconByItemId: Map<number, number>; // itemId → iconId
  skillByName: Map<string, Skill>; // industry skills (efficiency/time)
  /** Names of every item the recipes touch (products, materials, blueprints). */
  nameByItemId?: Map<number, string>;
  /** Structures, facility modules and corp tech (echoes.mobi facilities.json). */
  facilities?: Facilities;
}

/** URL of the item's small icon on echoes.mobi. */
export function iconUrl(iconId: number | undefined): string | undefined {
  return iconId != null ? `https://echoes.mobi/api/icons/${iconId}.webp` : undefined;
}

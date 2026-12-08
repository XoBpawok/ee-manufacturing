import type { GameData, Recipe } from "../api/types";

// Where the job runs: a structure (NPC station, corp outpost … Keepstar), its facility
// modules and the corporation's technology. Data: echoes.mobi /data/facilities.json
// (/api/v1/facilities). Each contributes points to one channel; a recipe's channel is
// its blueprint's `facility_buff_type` (manufacturing) or the RE recipe's `channel`.
//
// Formulas (checked against echoes.mobi /estimate, 2026-12-08):
// - manufacturing: material amend = max(floor, base 150 − skill points − facility points)
//   (Naglfar, max skills: 95 → 85 with 10 points; floor 75 holds);
// - reverse engineering: success = min(1, pass_rate × (1 + points / 100))
//   (0.25 with 15 points → 0.2875). Time and job cost are not affected.

export type FacilityChannel =
  "ship" | "cap" | "intermediate" | "chip" | "structure" | "reverse_blueprint" | "reverse_module";

export const MANUFACTURE_CHANNELS: FacilityChannel[] = ["ship", "cap", "intermediate", "chip", "structure"];
export const REVERSE_CHANNELS: FacilityChannel[] = ["reverse_blueprint", "reverse_module"];

/** Localized names as echoes.mobi gives them (en, de, fr, ja, kr, por, ru, spa, zhcn, zh). */
export type FacilityNames = Record<string, string>;

export interface FacilityBuilding {
  key: string;
  names: FacilityNames;
  npc: boolean;
  /** The building's own points per channel. */
  base: Partial<Record<FacilityChannel, number>>;
}

export interface FacilityUpgrade {
  key: string;
  names: FacilityNames;
  kind: "module" | "corptech";
  channel: FacilityChannel;
  /** Points per tier/level: values[0] = tier 1. */
  values: number[];
}

export interface Facilities {
  defaultBuilding: string;
  buildings: FacilityBuilding[];
  upgrades: FacilityUpgrade[];
}

/** The player's setup: building key + tier/level of each module and corp tech (0 = none). */
export interface FacilitySetup {
  building: string;
  levels: Record<string, number>;
}

export const NPC_STATION = "npc_station";
/** No bonus at all — the calculator's behaviour before facilities were modelled. */
export const NO_FACILITY: FacilitySetup = { building: NPC_STATION, levels: {} };
/**
 * Default: the user's Keepstar (screenshot 2026-12-01): every factory/lab module at its top
 * tier except Chip Precision Machining (not fitted); corp tech unknown → 0.
 */
export const DEFAULT_FACILITY_SETUP: FacilitySetup = {
  building: "keepstar",
  levels: {
    assembly_workshop: 4,
    parts_factory: 4,
    intermediate_factory: 3,
    structure_factory: 3,
    analytical_computer: 4,
    space_lab: 4,
  },
};

export type FacilityBonuses = Map<FacilityChannel, number>;

/** Points per channel for a setup: building base + every installed module / corp tech level. */
export function facilityBonuses(facilities: Facilities | undefined, setup: FacilitySetup): FacilityBonuses {
  const out: FacilityBonuses = new Map();
  if (!facilities) return out;
  const add = (ch: FacilityChannel, v: number) => {
    if (Number.isFinite(v) && v !== 0) out.set(ch, (out.get(ch) ?? 0) + v);
  };
  const building = facilities.buildings.find((b) => b.key === setup.building);
  if (building) for (const [ch, v] of Object.entries(building.base)) add(ch as FacilityChannel, v ?? 0);
  for (const u of facilities.upgrades) {
    const level = Math.min(setup.levels[u.key] ?? 0, u.values.length);
    if (level > 0) add(u.channel, u.values[level - 1]);
  }
  return out;
}

/** One source of a channel's bonus: the building itself, or a module / corp tech at its level. */
export interface FacilityBonusPart {
  key: string;
  names: FacilityNames;
  kind: "building" | "module" | "corptech";
  level: number; // 0 for the building
  points: number;
}

/** What a channel's bonus is made of (non-zero parts only, building first). Sums to `facilityBonuses`. */
export function facilityBreakdown(
  facilities: Facilities | undefined,
  setup: FacilitySetup,
  channel: FacilityChannel,
): FacilityBonusPart[] {
  if (!facilities) return [];
  const parts: FacilityBonusPart[] = [];
  const building = facilities.buildings.find((b) => b.key === setup.building);
  const base = building?.base[channel] ?? 0;
  if (building && base !== 0)
    parts.push({ key: building.key, names: building.names, kind: "building", level: 0, points: base });
  for (const u of facilities.upgrades) {
    if (u.channel !== channel) continue;
    const level = Math.min(setup.levels[u.key] ?? 0, u.values.length);
    if (level > 0 && u.values[level - 1] !== 0) {
      parts.push({ key: u.key, names: u.names, kind: u.kind, level, points: u.values[level - 1] });
    }
  }
  return parts;
}

/** Reverse-engineering success with the facility: relative boost, capped at 100%. */
export function boostedPassRate(passRate: number, points: number): number {
  return Math.min(1, passRate * (1 + points / 100));
}

/** Most common base pass_rate of each reverse channel (for the "40% → 54%" example). */
export function typicalPassRates(data: GameData): Partial<Record<FacilityChannel, number>> {
  const counts = new Map<FacilityChannel, Map<number, number>>();
  for (const r of data.recipeByItemId.values()) {
    if (r.kind !== "reverse" || !r.facilityChannel) continue;
    const m = counts.get(r.facilityChannel) ?? new Map<number, number>();
    m.set(r.passRate, (m.get(r.passRate) ?? 0) + 1);
    counts.set(r.facilityChannel, m);
  }
  const out: Partial<Record<FacilityChannel, number>> = {};
  for (const [ch, m] of counts) out[ch] = [...m].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0];
  return out;
}

/** Recipe as it runs in the facility: amend base lowered (manufacturing) or success rate raised (RE). */
export function applyFacilityToRecipe(recipe: Recipe, bonuses: FacilityBonuses): Recipe {
  const points = recipe.facilityChannel ? (bonuses.get(recipe.facilityChannel) ?? 0) : 0;
  if (points === 0) return recipe;
  if (recipe.kind === "reverse") {
    // Added to the skills' points in effectivePassRate (the game sums them before scaling).
    return { ...recipe, facilityRatePoints: (recipe.facilityRatePoints ?? 0) + points };
  }
  return { ...recipe, materialBase: recipe.materialBase - points };
}

/**
 * Game data with every recipe adjusted for the facility. Everything downstream (tree,
 * optimizer, rating, limits) reads `materialBase` / `facilityRatePoints` (via effectivePassRate), so nothing else changes.
 * Returns `data` itself when the setup gives no bonus.
 */
export function applyFacility(data: GameData, setup: FacilitySetup): GameData {
  const bonuses = facilityBonuses(data.facilities, setup);
  if (bonuses.size === 0) return data;
  const recipeByItemId = new Map<number, Recipe>();
  for (const [id, r] of data.recipeByItemId) recipeByItemId.set(id, applyFacilityToRecipe(r, bonuses));
  return { ...data, recipeByItemId };
}

/** echoes.mobi language code for an app language code. */
const ECHOES_LANG: Record<string, string> = { ko: "kr", pt: "por", es: "spa", zh: "zhcn" };

export function facilityName(names: FacilityNames, lang: string): string {
  return names[ECHOES_LANG[lang] ?? lang] ?? names.en ?? Object.values(names)[0] ?? "";
}

/** Stable content key of a setup (memo deps). Levels of 0 are dropped. */
export function facilitySetupKey(setup: FacilitySetup): string {
  const levels = Object.entries(setup.levels)
    .filter(([, v]) => v > 0)
    .sort((a, b) => a[0].localeCompare(b[0]));
  return JSON.stringify([setup.building, levels]);
}

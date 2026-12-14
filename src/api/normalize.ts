import type { CraftableItem, GameData, Material, Recipe, Skill } from "./types";
import type { Facilities, FacilityBuilding, FacilityChannel, FacilityUpgrade } from "../domain/facility";

// ---- Raw shapes of the echoes.mobi static files (https://echoes.mobi/data/*.json) ----
// Only the fields the calculator uses are declared.

interface RawBlueprintMaterial {
  type_id: number;
  icon_id?: number | null;
  base_qty: number;
}

interface RawBlueprint {
  blueprint_type_id: number;
  product_type_id: number;
  icon_id?: number | null;
  category_id: number;
  group_id: number;
  output_num: number;
  base_money: number;
  base_time: number;
  material_amend_att: number;
  money_amend_att?: number;
  /** Facility channel: 1 ship, 2 capital, 28 intermediate, 29 chip, 30 structure; null = none. */
  facility_buff_type?: number | null;
  groups: Array<{ key: string; materials: RawBlueprintMaterial[] }>;
}

interface RawReInput {
  type_id: number;
  num: number;
  icon_id?: number | null;
}

interface RawReRecipe {
  product_type_id: number;
  icon_id?: number | null;
  category_id: number;
  group_id: number;
  relic_type_id: number;
  relic_num: number;
  modules: RawReInput[];
  components: RawReInput[];
  datacores: RawReInput[];
  pass_rate: number;
  /** Facility channel: "blueprint" or "module". */
  channel?: string;
  output_num: number;
  base_money: number;
  base_time: number;
  /** Key into re-skills.json by_rate_attr (success-rate and time skills). */
  rate_amend_att?: number;
}

interface RawReSkillDef {
  skill_id: number;
  tier?: string;
  rate_per_level: number[];
  time_fraction_per_level: number[];
}

interface RawSkillDef {
  skill_id: number;
  material_reduction_per_level: number[];
  time_fraction_per_level: number[];
  money_reduction_per_level?: number[];
}

export interface RawBundle {
  blueprints: { blueprints: RawBlueprint[] };
  reRecipes: { recipes: RawReRecipe[] };
  skills: {
    material_floor?: number;
    by_material_attr: Record<string, { material_base?: number; skills: RawSkillDef[] }>;
    money_floor?: number;
    by_money_attr?: Record<string, { money_base?: number; skills: RawSkillDef[] }>;
  };
  names: {
    items: Record<string, string>;
    categories: Record<string, string>;
    groups: Record<string, string>;
    species: Record<string, string>;
  };
  items: Record<string, { icon_id?: number | null }>;
  /** Reverse-engineering skills (re-skills.json); optional: without it reverse has no skills. */
  reSkills?: { by_rate_attr: Record<string, { skills: RawReSkillDef[] }> };
  /** Optional: without it no facility bonus can be chosen. */
  facilities?: RawFacilities;
}

type RawNames = Record<string, string>;

export interface RawFacilities {
  default_building?: string;
  buildings: Array<{
    key: string;
    names: RawNames;
    npc?: boolean;
    base_ship?: number;
    base_cap?: number;
    base_intermediate?: number;
    base_chip?: number;
    base_structure?: number;
    base_re_bp?: number;
    base_re_mod?: number;
  }>;
  modules?: RawFacilityUpgrade[];
  corptech?: RawFacilityUpgrade[];
  re_modules?: RawFacilityUpgrade[];
  re_corptech?: RawFacilityUpgrade[];
}

interface RawFacilityUpgrade {
  key: string;
  names: RawNames;
  channel: string;
  values: number[];
}

const BUFF_TYPE_CHANNEL: Record<number, FacilityChannel> = {
  1: "ship",
  2: "cap",
  28: "intermediate",
  29: "chip",
  30: "structure",
};

const MANUFACTURE_CHANNEL = new Set<string>(["ship", "cap", "intermediate", "chip", "structure"]);
const REVERSE_CHANNEL: Record<string, FacilityChannel> = { blueprint: "reverse_blueprint", module: "reverse_module" };

/** facilities.json → domain; unknown channels are dropped (no bonus rather than a wrong one). */
export function normalizeFacilities(raw: RawFacilities): Facilities {
  const buildings: FacilityBuilding[] = raw.buildings.map((b) => ({
    key: b.key,
    names: b.names,
    npc: b.npc === true,
    base: {
      ship: b.base_ship ?? 0,
      cap: b.base_cap ?? 0,
      intermediate: b.base_intermediate ?? 0,
      chip: b.base_chip ?? 0,
      structure: b.base_structure ?? 0,
      reverse_blueprint: b.base_re_bp ?? 0,
      reverse_module: b.base_re_mod ?? 0,
    },
  }));
  const upgrades: FacilityUpgrade[] = [];
  const add = (list: RawFacilityUpgrade[] | undefined, kind: FacilityUpgrade["kind"], reverse: boolean) => {
    for (const u of list ?? []) {
      const channel = reverse
        ? REVERSE_CHANNEL[u.channel]
        : MANUFACTURE_CHANNEL.has(u.channel)
          ? (u.channel as FacilityChannel)
          : undefined;
      if (!channel || !Array.isArray(u.values)) continue;
      upgrades.push({ key: u.key, names: u.names, kind, channel, values: u.values });
    }
  };
  add(raw.modules, "module", false);
  add(raw.corptech, "corptech", false);
  add(raw.re_modules, "module", true);
  add(raw.re_corptech, "corptech", true);
  return { defaultBuilding: raw.default_building ?? buildings[0]?.key ?? "", buildings, upgrades };
}

/** Material amend % without skills, for recipes whose amend attribute has no skill data. */
const DEFAULT_MATERIAL_BASE = 150;
const DEFAULT_MATERIAL_FLOOR = 75;
const DEFAULT_MONEY_FLOOR = 0.5;

/** Converts the echoes.mobi static dataset into the calculator's domain model. */
export function normalizeGameData(raw: RawBundle): GameData {
  const { names } = raw;
  const nameOf = (id: number) => names.items[String(id)] ?? `#${id}`;
  const categoryOf = (id: number) => names.categories[String(id)] ?? `#${id}`;
  const groupOf = (id: number) => names.groups[String(id)] ?? `#${id}`;
  const materialFloor = raw.skills.material_floor ?? DEFAULT_MATERIAL_FLOOR;

  const iconByItemId = new Map<number, number>();
  for (const [id, v] of Object.entries(raw.items)) {
    if (v?.icon_id != null) iconByItemId.set(Number(id), v.icon_id);
  }
  const noteIcon = (id: number, iconId: number | null | undefined) => {
    if (iconId != null && !iconByItemId.has(id)) iconByItemId.set(id, iconId);
  };

  // Skills: one entry per name (echoes.mobi defines each skill identically in every attr).
  const skillByName = new Map<string, Skill>();
  const skillNamesByAttr = new Map<string, string[]>();
  for (const [attr, def] of Object.entries(raw.skills.by_material_attr)) {
    const list: string[] = [];
    for (const s of def.skills) {
      const name = names.items[String(s.skill_id)];
      if (!name) continue;
      list.push(name);
      if (!skillByName.has(name)) {
        skillByName.set(name, {
          id: s.skill_id,
          name,
          efficiency: s.material_reduction_per_level,
          time: s.time_fraction_per_level,
        });
      }
    }
    skillNamesByAttr.set(attr, list);
  }
  // Job-cost skills (Capital Ship Components only): cost × max(money_floor, money_base − Σ reduction).
  const moneyFloor = raw.skills.money_floor ?? DEFAULT_MONEY_FLOOR;
  const moneySkillsByAttr = new Map<string, string[]>();
  for (const [attr, def] of Object.entries(raw.skills.by_money_attr ?? {})) {
    const list: string[] = [];
    for (const s of def.skills) {
      const name = names.items[String(s.skill_id)];
      const money = s.money_reduction_per_level ?? [];
      if (!name || money.length === 0) continue;
      list.push(name);
      const known = skillByName.get(name);
      if (!known) skillByName.set(name, { id: s.skill_id, name, efficiency: [], time: [], money });
      else if (!known.money) known.money = money;
    }
    moneySkillsByAttr.set(attr, list);
  }
  // Reverse-engineering skills: success rate (relative points) and job time.
  // echoes.mobi names a few higher tiers inconsistently ("Advanced SoE …" under "SOE …",
  // "Expert Blood Raiders …" under "Blood Raider …"); tiers are named after their basic
  // skill so that the name-based prerequisites and families hold.
  const rateSkillsByAttr = new Map<string, string[]>();
  for (const [attr, def] of Object.entries(raw.reSkills?.by_rate_attr ?? {})) {
    const list: string[] = [];
    let basic: string | null = null;
    for (const s of def.skills) {
      let name = names.items[String(s.skill_id)];
      if (!name) continue;
      if (s.tier === "basic") basic = name;
      else if (basic && (s.tier === "advanced" || s.tier === "expert")) {
        name = `${s.tier === "advanced" ? "Advanced" : "Expert"} ${basic}`;
      }
      list.push(name);
      if (!skillByName.has(name)) {
        skillByName.set(name, {
          id: s.skill_id,
          name,
          efficiency: [],
          time: s.time_fraction_per_level,
          rate: s.rate_per_level,
        });
      }
    }
    rateSkillsByAttr.set(attr, list);
  }

  const recipeByItemId = new Map<number, Recipe>();
  const craftables: CraftableItem[] = [];
  const addRecipe = (recipe: Recipe, iconId: number | null | undefined) => {
    if (recipeByItemId.has(recipe.itemId)) return; // sources do not overlap; keep the first
    recipeByItemId.set(recipe.itemId, recipe);
    noteIcon(recipe.itemId, iconId);
    craftables.push({
      id: recipe.itemId,
      name: recipe.name,
      groupName: recipe.groupName,
      categoryName: recipe.categoryName,
    });
  };

  for (const b of raw.blueprints.blueprints) {
    const attr = raw.skills.by_material_attr[String(b.material_amend_att)];
    const moneyAttr = b.money_amend_att != null ? String(b.money_amend_att) : null;
    const moneySkills = moneyAttr ? (moneySkillsByAttr.get(moneyAttr) ?? []) : [];
    const materials: Material[] = b.groups.flatMap((g) =>
      g.materials.map((m) => {
        noteIcon(m.type_id, m.icon_id);
        return {
          id: m.type_id,
          name: nameOf(m.type_id),
          type: names.species[g.key] ?? g.key,
          quantity: m.base_qty,
        };
      }),
    );
    addRecipe(
      {
        itemId: b.product_type_id,
        blueprintId: b.blueprint_type_id,
        name: nameOf(b.product_type_id),
        categoryName: categoryOf(b.category_id),
        groupName: groupOf(b.group_id),
        groupId: b.group_id,
        kind: "manufacture",
        outputNumber: b.output_num || 1,
        manufactureCost: b.base_money,
        manufactureTime: b.base_time,
        passRate: 1,
        skills: skillNamesByAttr.get(String(b.material_amend_att)) ?? [],
        materialBase: attr?.material_base ?? DEFAULT_MATERIAL_BASE,
        materialFloor,
        materials,
        ...(b.facility_buff_type != null &&
          BUFF_TYPE_CHANNEL[b.facility_buff_type] && { facilityChannel: BUFF_TYPE_CHANNEL[b.facility_buff_type] }),
        ...(moneySkills.length > 0 && {
          moneySkills,
          moneyBase: raw.skills.by_money_attr?.[moneyAttr!]?.money_base ?? 1,
          moneyFloor,
        }),
      },
      b.icon_id,
    );
  }

  for (const r of raw.reRecipes.recipes) {
    const input =
      (type: string) =>
      (m: RawReInput): Material => {
        noteIcon(m.type_id, m.icon_id);
        return { id: m.type_id, name: nameOf(m.type_id), type, quantity: m.num };
      };
    const materials: Material[] = [
      { id: r.relic_type_id, name: nameOf(r.relic_type_id), type: "Relic", quantity: r.relic_num },
      ...r.modules.map(input(names.species.module ?? "Module")),
      ...r.components.map(input(names.species.component ?? "Components")),
      ...r.datacores.map(input("Datacore")),
    ];
    addRecipe(
      {
        itemId: r.product_type_id,
        blueprintId: 0, // reverse engineering consumes no blueprint
        name: nameOf(r.product_type_id),
        categoryName: categoryOf(r.category_id),
        groupName: groupOf(r.group_id),
        groupId: r.group_id,
        kind: "reverse",
        outputNumber: r.output_num || 1,
        manufactureCost: r.base_money,
        manufactureTime: r.base_time,
        passRate: r.pass_rate || 1,
        skills: r.rate_amend_att != null ? (rateSkillsByAttr.get(String(r.rate_amend_att)) ?? []) : [],
        materialBase: 100, // RE inputs are not scaled by skills
        materialFloor,
        materials,
        ...(r.channel && REVERSE_CHANNEL[r.channel] && { facilityChannel: REVERSE_CHANNEL[r.channel] }),
      },
      r.icon_id,
    );
  }
  craftables.sort((a, b) => a.name.localeCompare(b.name));

  const nameByItemId = new Map<number, string>();
  const noteName = (id: number) => {
    if (id > 0 && !nameByItemId.has(id)) nameByItemId.set(id, nameOf(id));
  };
  for (const r of recipeByItemId.values()) {
    noteName(r.itemId);
    noteName(r.blueprintId);
    for (const m of r.materials) noteName(m.id);
  }

  return {
    craftables,
    recipeByItemId,
    iconByItemId,
    skillByName,
    nameByItemId,
    ...(raw.facilities && { facilities: normalizeFacilities(raw.facilities) }),
  };
}

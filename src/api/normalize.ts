import type { CraftableItem, GameData, Material, Recipe, Skill } from "./types";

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
  output_num: number;
  base_money: number;
  base_time: number;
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
      if (!known) skillByName.set(name, { name, efficiency: [], time: [], money });
      else if (!known.money) known.money = money;
    }
    moneySkillsByAttr.set(attr, list);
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
    const input = (type: string) => (m: RawReInput): Material => {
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
        skills: [],
        materialBase: 100, // RE inputs are not scaled by skills
        materialFloor,
        materials,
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

  return { craftables, recipeByItemId, iconByItemId, skillByName, nameByItemId };
}

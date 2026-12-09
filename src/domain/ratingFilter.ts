import type { GameData, Recipe } from "../api/types";

// Rating filter by category and subcategory (recipe group). Stored as a set of DISABLED keys:
// a category name hides the whole category, `category\tgroup` hides one group of it. New
// categories and groups from updated data therefore show up enabled; the old storage (category
// names only) reads as is.

export type Disabled = Set<string>;

/** Category → its groups (sorted), for the recipes in the data. */
export type CategoryGroups = Map<string, string[]>;

export const groupKey = (category: string, group: string) => `${category}\t${group}`;

export function categoryGroups(data: GameData): CategoryGroups {
  const sets = new Map<string, Set<string>>();
  for (const r of data.recipeByItemId.values()) {
    let s = sets.get(r.categoryName);
    if (!s) sets.set(r.categoryName, (s = new Set()));
    s.add(r.groupName);
  }
  return new Map([...sets].sort((a, b) => a[0].localeCompare(b[0])).map(([c, s]) => [c, [...s].sort()]));
}

export function isShown(disabled: Disabled, recipe: Pick<Recipe, "categoryName" | "groupName">): boolean {
  return !disabled.has(recipe.categoryName) && !disabled.has(groupKey(recipe.categoryName, recipe.groupName));
}

export type CheckState = "on" | "off" | "partial";

export function categoryState(disabled: Disabled, category: string, groups: string[]): CheckState {
  if (disabled.has(category)) return "off";
  const off = groups.filter((g) => disabled.has(groupKey(category, g))).length;
  return off === 0 ? "on" : off === groups.length ? "off" : "partial";
}

/** Without the category's own key and its groups' keys. */
function cleared(disabled: Disabled, category: string, groups: string[]): Disabled {
  const next = new Set(disabled);
  next.delete(category);
  for (const g of groups) next.delete(groupKey(category, g));
  return next;
}

/** Fully enabled → all off; otherwise (off or partial) → all on. */
export function toggleCategory(disabled: Disabled, category: string, groups: string[]): Disabled {
  const next = cleared(disabled, category, groups);
  if (categoryState(disabled, category, groups) === "on") next.add(category);
  return next;
}

/** Flips one group; a category left with no group enabled is stored as the category itself. */
export function toggleGroup(disabled: Disabled, category: string, group: string, groups: string[]): Disabled {
  const offNow = new Set(groups.filter((g) => disabled.has(category) || disabled.has(groupKey(category, g))));
  if (offNow.has(group)) offNow.delete(group);
  else offNow.add(group);
  const next = cleared(disabled, category, groups);
  if (offNow.size === groups.length) next.add(category);
  else for (const g of offNow) next.add(groupKey(category, g));
  return next;
}

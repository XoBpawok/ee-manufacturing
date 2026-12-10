import type { GameData } from "../api/types";
import { effectiveJobCost, effectivePassRate, effectiveQuantity, type SkillLevels } from "./skills";
import { fillFromOrders, quote, type Books } from "./orderbook";

/**
 * What k runs of an item cost when the whole craft chain is built down to raw materials
 * (the rating's model): the chain is flattened into raw quantities per run, and those are
 * bought off the books for all k runs at once, so a raw material shared by several
 * sub-recipes is priced for its total quantity. Used by the rating (k = 1) and by
 * «Вигідно до» (the largest k that still pays).
 */

/**
 * Buys `qty` units off the book. The rating snapshot holds only the first page of each
 * book, so when it runs out but more orders exist, the rest is priced at the last
 * (dearest) loaded order — an estimate. Without more orders the item is not buyable.
 */
export function buyCost(
  books: Books,
  overrides: Map<number, number>,
  itemId: number,
  qty: number,
): { cost: number; known: boolean; extrapolated?: boolean } {
  const q = quote(books, overrides, itemId, qty);
  if (q.known) return { cost: q.cost, known: true };
  const book = books.get(itemId);
  if (q.needsMore && book && book.orders.length > 0) {
    const fill = fillFromOrders(book.orders, qty);
    const last = book.orders[book.orders.length - 1].price;
    return { cost: fill.cost + (qty - fill.filled) * last, known: true, extrapolated: true };
  }
  return { cost: 0, known: false };
}

export interface Flat {
  /** Items bought off the books, with the quantity needed per top-level run. */
  buys: Map<number, number>;
  /** ISK of jobs per top-level run. */
  jobs: number;
  known: boolean;
}

/**
 * Flattens the craft chain of one run the way the rating prices it (every craftable
 * material is built, raw ones bought; a manufacture blueprint is bought if the market has
 * one, else crafted) into raw quantities plus job costs per run, so k runs can be priced
 * off the books in one go. Items in `free` (owned blueprints) are neither bought nor crafted:
 * they cost nothing wherever they appear in the chain.
 */
export function flattenRun(
  data: GameData,
  books: Books,
  overrides: Map<number, number>,
  levels: SkillLevels,
  rootId: number,
  free: ReadonlySet<number> = new Set(),
): Flat {
  const flat: Flat = { buys: new Map(), jobs: 0, known: true };
  const inProgress = new Set<number>();
  const addBuy = (id: number, qty: number) => flat.buys.set(id, (flat.buys.get(id) ?? 0) + qty);

  // `units` of the item are needed; they take units / (output × pass rate) attempts.
  const visit = (itemId: number, units: number) => {
    const recipe = data.recipeByItemId.get(itemId)!;
    const attempts = units / (recipe.outputNumber * effectivePassRate(recipe, levels, data.skillByName));
    inProgress.add(itemId);
    flat.jobs += effectiveJobCost(recipe, levels, data.skillByName) * attempts;
    for (const m of recipe.materials) {
      const perRun =
        recipe.kind === "manufacture"
          ? effectiveQuantity(m.quantity, recipe, levels, data.skillByName, null)
          : m.quantity;
      if (free.has(m.id)) continue;
      if (data.recipeByItemId.has(m.id) && !inProgress.has(m.id)) visit(m.id, perRun * attempts);
      else addBuy(m.id, perRun * attempts);
    }
    if (recipe.kind === "manufacture" && recipe.blueprintId !== 0) {
      const bpId = recipe.blueprintId;
      if (free.has(bpId)) {
        // owned: costs nothing
      } else if (buyCost(books, overrides, bpId, 1).known) addBuy(bpId, attempts);
      else if (data.recipeByItemId.has(bpId) && !inProgress.has(bpId)) visit(bpId, attempts);
      else flat.known = false;
    }
    inProgress.delete(itemId);
  };
  const root = data.recipeByItemId.get(rootId)!;
  visit(rootId, root.outputNumber);
  return flat;
}

/**
 * Total cost of k top-level runs: jobs plus every bought item for k runs, bought off the
 * books in one go (cheapest orders first). Infinity when the market cannot supply them;
 * `extrapolated` when past the loaded orders the price was taken at the last one.
 */
export function costOfRuns(
  flat: Flat,
  books: Books,
  overrides: Map<number, number>,
  k: number,
): { cost: number; extrapolated: boolean } {
  if (!flat.known) return { cost: Infinity, extrapolated: false };
  let cost = flat.jobs * k;
  let extrapolated = false;
  for (const [id, perRun] of flat.buys) {
    const total = perRun * k;
    if (total <= 0) continue;
    const need = Math.max(1, Math.ceil(total - 1e-9));
    const b = buyCost(books, overrides, id, need);
    if (!b.known) return { cost: Infinity, extrapolated };
    if (b.extrapolated) extrapolated = true;
    cost += (b.cost / need) * total;
  }
  return { cost, extrapolated };
}

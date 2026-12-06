import type { GameData } from "../api/types";
import { materialFactor, type SkillLevels } from "./skills";
import type { Books } from "./orderbook";
import { buyCost } from "./rating";

/** Never search beyond this many runs; reaching it is shown as "≥". */
export const RUN_LIMIT_CAP = 10_000;

export interface RunLimit {
  /** Largest number of runs whose last run still pays off (0 = not even one). */
  runs: number;
  /** Units those runs make (runs × output per run). */
  units: number;
  /** The search stopped at the cap — the real limit is at least this. */
  capped: boolean;
  /** The limit depends on prices extrapolated past the loaded orders. */
  approximate: boolean;
}

interface Flat {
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
 * off the books in one go.
 */
function flatten(
  data: GameData,
  books: Books,
  overrides: Map<number, number>,
  levels: SkillLevels,
  rootId: number,
): Flat {
  const flat: Flat = { buys: new Map(), jobs: 0, known: true };
  const inProgress = new Set<number>();
  const addBuy = (id: number, qty: number) => flat.buys.set(id, (flat.buys.get(id) ?? 0) + qty);

  // `units` of the item are needed; they take units / (output × pass rate) attempts.
  const visit = (itemId: number, units: number) => {
    const recipe = data.recipeByItemId.get(itemId)!;
    const attempts = units / (recipe.outputNumber * recipe.passRate);
    inProgress.add(itemId);
    flat.jobs += recipe.manufactureCost * attempts;
    for (const m of recipe.materials) {
      const perRun =
        recipe.kind === "manufacture"
          ? m.quantity * materialFactor(recipe, levels, data.skillByName, null)
          : m.quantity;
      if (data.recipeByItemId.has(m.id) && !inProgress.has(m.id)) visit(m.id, perRun * attempts);
      else addBuy(m.id, perRun * attempts);
    }
    if (recipe.kind === "manufacture" && recipe.blueprintId !== 0) {
      const bpId = recipe.blueprintId;
      if (buyCost(books, overrides, bpId, 1).known) addBuy(bpId, attempts);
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
 * How many runs of an item are still worth making before rising ingredient prices eat the
 * profit: the largest k whose k-th run costs no more than it earns. Materials for k runs
 * are bought off the books in one go (the cheap orders go to the first runs), priced like
 * the rating prices one run; the sell price is taken as fixed (`netSellPrice` — after
 * fees — per unit). Since only the first page of orders is loaded, past it the price is
 * extrapolated at the last order (`approximate`). Doubling + bisection over k.
 */
export function profitableRuns(params: {
  data: GameData;
  books: Books;
  priceOverrides: Map<number, number>;
  levels: SkillLevels;
  itemId: number;
  netSellPrice: number;
  cap?: number;
}): RunLimit {
  const { data, books, priceOverrides, levels, itemId, netSellPrice, cap = RUN_LIMIT_CAP } = params;
  const none: RunLimit = { runs: 0, units: 0, capped: false, approximate: false };
  const recipe = data.recipeByItemId.get(itemId);
  if (!recipe) return none;
  const flat = flatten(data, books, priceOverrides, levels, itemId);
  if (!flat.known) return none;
  const income = netSellPrice * recipe.outputNumber;

  // Total cost of k runs; Infinity when the market cannot supply them.
  const costOf = (k: number): { cost: number; extrapolated: boolean } => {
    let cost = flat.jobs * k;
    let extrapolated = false;
    for (const [id, perRun] of flat.buys) {
      const total = perRun * k;
      if (total <= 0) continue;
      const need = Math.max(1, Math.ceil(total - 1e-9));
      const b = buyCost(books, priceOverrides, id, need);
      if (!b.known) return { cost: Infinity, extrapolated };
      if (b.extrapolated) extrapolated = true;
      cost += (b.cost / need) * total;
    }
    return { cost, extrapolated };
  };
  const worth = (k: number): boolean => costOf(k).cost - costOf(k - 1).cost <= income + 1e-9;

  if (!worth(1)) return none;
  let lo = 1; // known to pay off
  let hi = 2; // first candidate not yet known to pay off
  while (hi <= cap && worth(hi)) {
    lo = hi;
    hi *= 2;
  }
  let capped = false;
  if (hi > cap) {
    if (worth(cap)) {
      lo = cap;
      capped = true;
    } else hi = cap;
  }
  if (!capped) {
    while (hi - lo > 1) {
      const mid = Math.floor((lo + hi) / 2);
      if (worth(mid)) lo = mid;
      else hi = mid;
    }
  }
  const approximate = costOf(lo).extrapolated || (!capped && costOf(lo + 1).extrapolated);
  return { runs: lo, units: lo * recipe.outputNumber, capped, approximate };
}

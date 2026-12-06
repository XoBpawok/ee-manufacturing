import type { GameData } from "../api/types";
import type { SkillLevels } from "./skills";
import type { Books } from "./orderbook";
import { costOfRuns, flattenRun } from "./runCost";
import { findProfitLimit } from "./limit";
import { ratingCalcParams } from "./rating";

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
  const flat = flattenRun(data, books, priceOverrides, levels, itemId);
  const income = netSellPrice * recipe.outputNumber;
  const costOf = (k: number) => costOfRuns(flat, books, priceOverrides, k);

  if (!Number.isFinite(costOf(1).cost)) {
    // Not even one run of the whole chain is on the market: the rating priced this row with
    // the calculator's auto plan (mixedPlan), so search with it too.
    const lim = findProfitLimit({
      ...ratingCalcParams(data, books, priceOverrides, levels, itemId),
      netSellPrice,
      maxRuns: cap,
      curveSamples: 0,
    });
    if (!lim || lim.status === "none") return none;
    return { runs: lim.runs, units: lim.qty, capped: lim.status === "capped", approximate: lim.needsMore.size > 0 };
  }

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

import type { GameData } from "../api/types";
import { effectiveJobCost, effectivePassRate, effectiveQuantity, type SkillLevels } from "./skills";
import { quote, type Books } from "./orderbook";

export interface OptimizeParams {
  data: GameData;
  rootItemId: number;
  levels: SkillLevels;
  materialEfficiency: number | null; // manual ME (%), null = by skills
  books: Books;
  priceOverrides: Map<number, number>; // manual prices (empty when manual pricing is off)
  /** Total quantity the tree buys per item (from the previous pass); absent → priced for 1 unit. */
  demand?: Map<number, number>;
  /** Items the market cannot supply in the needed quantity (never "buy"). */
  unbuyable?: Set<number>;
  /**
   * Items the player owns more of than the tree took (TreeParams.owned): their next unit costs
   * nothing, so a consumer may be worth crafting from them.
   */
  free?: Set<number>;
}

interface UnitCost {
  cost: number; // minimum cost per unit
  build: boolean; // whether crafting is cheaper than buying
}

/**
 * Computes the cheapest source for each item (buy vs craft), recursively
 * accounting for sub-material cost, skills and the reverse pass_rate.
 * Returns the set of itemId that are cheaper to craft (for buildSet).
 *
 * Per-run material quantities are rounded up as in the game (effectiveQuantity); a
 * reverse step still counts its expected attempts (÷ passRate).
 */
export function computeOptimalBuildSet(params: OptimizeParams): Set<number> {
  const { data, rootItemId, levels, materialEfficiency, books, priceOverrides } = params;
  const demand = params.demand ?? new Map<number, number>();
  const unbuyable = params.unbuyable ?? new Set<number>();
  const free = params.free ?? new Set<number>();
  const memo = new Map<number, UnitCost>();
  const inProgress = new Set<number>();

  // Average price of buying the needed quantity off the book; Infinity = cannot buy.
  const buyUnit = (itemId: number): number => {
    if (free.has(itemId)) return 0;
    const q = quote(books, priceOverrides, itemId, demand.get(itemId) ?? 1);
    if (!q.override && unbuyable.has(itemId)) return Infinity;
    return q.known ? q.unit : Infinity;
  };

  // A short item's market units (all of them, capped by demand) and their average price;
  // null = nothing on the market.
  const shortBuy = (itemId: number): { qty: number; unit: number } | null => {
    const { available } = quote(books, priceOverrides, itemId, 0);
    if (!(available > 0) || !Number.isFinite(available)) return null;
    const qty = Math.min(available, demand.get(itemId) ?? 1);
    return { qty, unit: quote(books, priceOverrides, itemId, qty).unit };
  };

  const unit = (itemId: number): UnitCost => {
    const cached = memo.get(itemId);
    if (cached) return cached;
    if (inProgress.has(itemId)) {
      // Cycle — in this branch the item can only be bought.
      return { cost: buyUnit(itemId), build: false };
    }

    const buy = buyUnit(itemId);
    const recipe = data.recipeByItemId.get(itemId);
    let craft = Infinity;

    if (recipe) {
      inProgress.add(itemId);
      let materials = 0;
      for (const m of recipe.materials) {
        const childUnit = unit(m.id).cost;
        const perUnit =
          recipe.kind === "manufacture"
            ? effectiveQuantity(m.quantity, recipe, levels, data.skillByName, materialEfficiency)
            : m.quantity;
        materials += childUnit * perUnit;
      }
      inProgress.delete(itemId);
      // Reverse does not consume blueprints (it produces them), so blueprint cost
      // applies only to manufacture. If the blueprint is craftable, take the min of
      // buy/craft; otherwise the market price (unknown → 0).
      let blueprintCost = 0;
      if (recipe.kind === "manufacture") {
        if (data.recipeByItemId.has(recipe.blueprintId)) {
          const u = unit(recipe.blueprintId).cost;
          blueprintCost = Number.isFinite(u) ? u : 0;
        } else {
          // Not craftable: the only option, so an unbuyable blueprint does not change the choice.
          const u = buyUnit(recipe.blueprintId);
          blueprintCost = Number.isFinite(u) ? u : 0;
        }
      }
      // Cost per produced unit. For reverse, divide by pass_rate
      // (expected attempts per success) and by output_number.
      craft =
        (effectiveJobCost(recipe, levels, data.skillByName) + blueprintCost + materials) /
        (recipe.outputNumber * effectivePassRate(recipe, levels, data.skillByName));
    }

    // The market is short but has some: "buy" then means buying what it has and crafting
    // the rest (as the tree does), so it wins when those units are cheaper than crafting;
    // its unit cost is the blend of the two.
    if (!Number.isFinite(buy) && Number.isFinite(craft)) {
      const part = shortBuy(itemId);
      if (part && part.unit < craft) {
        const want = Math.max(demand.get(itemId) ?? 1, part.qty);
        const blended = (part.qty * part.unit + (want - part.qty) * craft) / want;
        const result: UnitCost = { cost: blended, build: false };
        memo.set(itemId, result);
        return result;
      }
    }

    const build = craft < buy;
    const result: UnitCost = { cost: Math.min(buy, craft), build };
    memo.set(itemId, result);
    return result;
  };

  const buildSet = new Set<number>();
  const collect = (itemId: number, visited: Set<number>): void => {
    const recipe = data.recipeByItemId.get(itemId);
    if (!recipe) return;
    for (const m of recipe.materials) {
      if (!data.recipeByItemId.has(m.id)) continue;
      if (unit(m.id).build) {
        buildSet.add(m.id);
        if (!visited.has(m.id)) collect(m.id, new Set(visited).add(itemId));
      }
    }
    // A manufacture recipe's blueprint may also be cheaper to craft (via reverse).
    if (recipe.kind === "manufacture" && data.recipeByItemId.has(recipe.blueprintId)) {
      const bpId = recipe.blueprintId;
      if (unit(bpId).build) {
        buildSet.add(bpId);
        if (!visited.has(bpId)) collect(bpId, new Set(visited).add(itemId));
      }
    }
  };

  // The root is always crafted (it is the target item).
  collect(rootItemId, new Set([rootItemId]));
  return buildSet;
}

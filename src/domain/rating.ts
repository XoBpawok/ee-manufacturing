import type { GameData, Recipe, RecipeKind } from "../api/types";
import { iconUrl } from "../api/types";
import { effectivePassRate, effectiveQuantity, effectiveTime, type SkillLevels } from "./skills";
import { lowestAsk, salesPerDay, type Books } from "./orderbook";
import { buyCost, costOfRuns, flattenRun } from "./runCost";
import { computeCalculation, type CalcParams } from "./tree";

export { buyCost } from "./runCost";
import { netSale } from "./fees";
import { bookSupply, supplyDays, type SupplyInfo } from "./supply";
import { observedPerDay, realSellPrice, soldPrices, soldUnits, type SalePrices, type SalesData } from "./sales";

export interface CraftProfit {
  itemId: number;
  name: string;
  categoryName: string;
  groupName: string;
  kind: RecipeKind;
  iconUrl?: string;
  sellPrice: number; // override, else the real price (sellBasis "real") or the cheapest sell order
  sellPriceMarket: number; // the cheapest sell order (falls back to sellPrice)
  sellIsOverride: boolean; // whether the sell price is a user override
  /** How sellPrice was set with sellBasis "real": from deals, or the cheapest order for want of them; null otherwise. */
  realBasis: "real" | "ask-fallback" | null;
  realVwap7d: number | null; // VWAP of every tracked deal over 7 days (null: none)
  realUnits7d: number; // units of those deals
  netSellPrice: number; // sellPrice after selling fees (= sellPrice when fees are off)
  craftCost: number; // full craft cost down to raw materials, per unit
  craftCostMarket: number; // craft cost using market orders only (no overrides)
  /**
   * The market lacks the raw materials for one run of the whole chain, so the cost is the
   * calculator's auto plan instead (some intermediates bought). «Вигідно до» uses it too.
   */
  mixedPlan: boolean;
  /**
   * The calculator cannot make it now: some raw material without a recipe is short on the
   * loaded orders (also for a blueprint that is not on the market and must be reverse engineered). The rating still prices it (past the first page at the last order's
   * price), but opening it in the calculator says «неможливо». Hidden by default on the page.
   */
  infeasibleNow: boolean;
  profit: number; // netSellPrice − craftCost
  margin: number; // profit / craftCost (fraction; craftCost>0)
  craftTime: number; // seconds, recursively the whole chain, per unit
  profitPerHour: number; // profit / (craftTime/3600); craftTime>0
  /**
   * Units sold per day — the larger of two lower bounds: the estimate from the loaded orders
   * and the tracked sales of the last 7 days. null = unknown.
   */
  salesPerDay: number | null;
  /** Units listed for sale (all pages when known); null without a book. */
  supply: SupplyInfo | null;
  /** Days the market needs to absorb `supply` at `salesPerDay`; null when unknown. */
  supplyDays: number | null;
  /** Tracked units sold over the last [24 h, 7 d, 30 d]; null without tracked history. */
  sold: [number, number, number] | null;
  /** Prices those units sold at, per window; null when none is known. */
  soldPrices: (SalePrices | null)[] | null;
  /**
   * Profit the market can absorb per day: profit × min(sales/day, units one production
   * line makes per day). null when sales are unknown.
   */
  profitPerDay: number | null;
}

export interface RatingParams {
  data: GameData;
  books: Books; // order-book snapshot (first page per item)
  priceOverrides: Map<number, number>; // manual prices (empty when manual pricing is off)
  levels: SkillLevels; // skill basis (empty map = max levels)
  limit?: number; // how many to return (default: all — the page paginates)
  enabledCategories?: Set<string>; // if set — only these categories (undefined = all)
  include?: (recipe: Recipe) => boolean; // if set — only recipes it accepts (category/group filter)
  asOf?: number; // when the books were fetched (ms), for order ages (default: now)
  sales?: SalesData | null; // tracked sales (CI), if available
  saleFee?: number; // share of the sell price lost to fees, 0..1 (default 0 — see domain/fees.ts)
  /** Sell at the real price (lower of the cheapest order and the 7-day VWAP) or the cheapest order (default). */
  sellBasis?: "real" | "ask";
}

/** Sorted unique list of categories across all recipes (for the filter toggles). */
export function recipeCategories(data: GameData): string[] {
  const set = new Set<string>();
  for (const recipe of data.recipeByItemId.values()) set.add(recipe.categoryName);
  return [...set].sort();
}

/** Every item a rating needs a book for: products, their materials and blueprints. */
export function ratingItemIds(data: GameData): number[] {
  const ids = new Set<number>();
  for (const r of data.recipeByItemId.values()) {
    ids.add(r.itemId);
    for (const m of r.materials) ids.add(m.id);
    if (r.kind === "manufacture" && r.blueprintId !== 0) ids.add(r.blueprintId);
  }
  return [...ids];
}

/**
 * The books ranking `products` needs: each product, its blueprint and its whole craft chain
 * (materials, their recipes' materials and blueprints, …) — what "refresh selected" fetches.
 */
export function chainItemIds(data: GameData, products: Iterable<number>): number[] {
  const ids = new Set<number>();
  const stack = [...products];
  while (stack.length) {
    const id = stack.pop()!;
    if (ids.has(id)) continue;
    ids.add(id);
    const r = data.recipeByItemId.get(id);
    if (!r) continue;
    for (const m of r.materials) stack.push(m.id);
    if (r.kind === "manufacture" && r.blueprintId !== 0) stack.push(r.blueprintId);
  }
  return [...ids];
}

type MixedUnit = { cost: number; time: number };

/**
 * Per-unit cost/time of `mixedPlan` rows: a full calculator run each (the slow part of the
 * rating), and independent of fees and categories — so kept per books snapshot, overrides
 * and skill levels, across rankings.
 */
const mixedCaches = new WeakMap<Books, Map<string, Map<number, MixedUnit | null>>>();
function mixedCache(books: Books, overrides: Map<number, number>, levels: SkillLevels): Map<number, MixedUnit | null> {
  let byInputs = mixedCaches.get(books);
  if (!byInputs) mixedCaches.set(books, (byInputs = new Map()));
  const key = JSON.stringify([[...overrides].sort((a, b) => a[0] - b[0]), [...levels].sort()]);
  let cache = byInputs.get(key);
  if (!cache) byInputs.set(key, (cache = new Map()));
  return cache;
}

/** Calculator inputs for an item priced like the rating: auto mode, no job discount. */
export function ratingCalcParams(
  data: GameData,
  books: Books,
  overrides: Map<number, number>,
  levels: SkillLevels,
  itemId: number,
): Omit<CalcParams, "desiredQty"> {
  return {
    data,
    rootItemId: itemId,
    levels,
    materialEfficiency: null,
    books,
    priceOverrides: overrides,
    auto: true,
    manualBuildSet: new Set(),
  };
}

/**
 * Per-unit craft time of every recipe, the whole chain down to raw materials (craftable
 * materials are built; a manufacture blueprint is bought if the market has one, else crafted
 * — the same choices as flattenRun, which prices them).
 */
function makeTime(data: GameData, books: Books, overrides: Map<number, number>, levels: SkillLevels) {
  const memo = new Map<number, number>();
  const inProgress = new Set<number>();

  const time = (itemId: number): number => {
    const cached = memo.get(itemId);
    if (cached != null) return cached;
    const recipe = data.recipeByItemId.get(itemId)!;
    inProgress.add(itemId);
    let materialsTime = 0;
    for (const m of recipe.materials) {
      if (!data.recipeByItemId.has(m.id) || inProgress.has(m.id)) continue; // bought
      const perRun =
        recipe.kind === "manufacture"
          ? effectiveQuantity(m.quantity, recipe, levels, data.skillByName, null)
          : m.quantity;
      materialsTime += time(m.id) * perRun;
    }
    // Reverse does not consume blueprints (it produces them).
    if (recipe.kind === "manufacture" && recipe.blueprintId !== 0) {
      const bpId = recipe.blueprintId;
      const bought = buyCost(books, overrides, bpId, 1).known;
      if (!bought && data.recipeByItemId.has(bpId) && !inProgress.has(bpId)) materialsTime += time(bpId);
    }
    inProgress.delete(itemId);
    const result =
      (effectiveTime(recipe, levels, data.skillByName) + materialsTime) /
      (recipe.outputNumber * effectivePassRate(recipe, levels, data.skillByName));
    memo.set(itemId, result);
    return result;
  };
  return time;
}

/**
 * Sell price of an item as the rating takes it: override, else (sellBasis "real") the lower of
 * the cheapest order and the 7-day VWAP of tracked deals, or the cheapest order. null when
 * there is neither an override nor a sell order.
 */
export function itemSellPrice(
  itemId: number,
  p: { books: Books; priceOverrides: Map<number, number>; sales?: SalesData | null; sellBasis?: "real" | "ask" },
): { price: number; market: number | undefined; basis: "real" | "ask-fallback" | null; isOverride: boolean } | null {
  const market = lowestAsk(p.books, itemId);
  const override = p.priceOverrides.get(itemId);
  if (override != null) return { price: override, market, basis: null, isOverride: true };
  if (market == null) return null;
  if (p.sellBasis === "real") {
    const real = realSellPrice(market, p.sales?.real.get(itemId))!;
    return { price: real.price, market, basis: real.basis, isOverride: false };
  }
  return { price: market, market, basis: null, isOverride: false };
}

/**
 * Ranks craftable items by craft profitability "down to raw materials".
 *
 * Cost = one run of the whole chain (runCost.ts): every craftable material is built, only
 * raw materials without a recipe are bought — off the order book, each for its TOTAL
 * quantity across the chain's sub-recipes, so a market too thin to supply a run drops the
 * item. Divided by outputNumber; jobs and materials of a reverse step count its expected
 * attempts (÷ passRate). This is exactly «Вигідно до»'s first run, so a profitable row
 * always pays for at least one run. Time per unit is summed recursively the same way.
 * When the market lacks the raw materials for such a run, the row falls back to the
 * calculator's auto plan for one run (`mixedPlan`: some intermediates bought); only an
 * item the calculator cannot make either drops out.
 * The skill basis is max levels (empty level map → every skill at 5).
 * Sell price = override, else the real price (sellBasis "real": the lower of the cheapest
 * order and the 7-day VWAP of tracked deals; no deals → the cheapest order) or the cheapest
 * sell order (no sell orders → not ranked either way); profit is
 * counted from it after selling fees (saleFee).
 * Sales/day and profit/day come from the sell orders' sold counts (see salesPerDay).
 */
export function rankCraftProfits(params: RatingParams): CraftProfit[] {
  const {
    data,
    books,
    priceOverrides,
    levels,
    limit,
    enabledCategories,
    include,
    asOf = Date.now(),
    sales,
    saleFee = 0,
    sellBasis = "ask",
  } = params;
  const time = makeTime(data, books, priceOverrides, levels);
  // Cost per unit of one run: the chain flattened to raw materials, each bought off the
  // book for its total quantity (as «Вигідно до» prices run 1); null = cannot be made.
  const unitCost = (itemId: number, overrides: Map<number, number>): number | null => {
    const flat = flattenRun(data, books, overrides, levels, itemId);
    const { cost } = costOfRuns(flat, books, overrides, 1);
    return Number.isFinite(cost) ? cost / data.recipeByItemId.get(itemId)!.outputNumber : null;
  };
  // Not every raw material of the chain is on the market: one run with the calculator's
  // auto plan (it buys intermediates instead), per unit; null = cannot be made at all.
  const mixedUnit = (itemId: number, overrides: Map<number, number>): MixedUnit | null => {
    const cache = mixedCache(books, overrides, levels);
    if (cache.has(itemId)) return cache.get(itemId)!;
    const r = computeMixedUnit(itemId, overrides);
    cache.set(itemId, r);
    return r;
  };
  const computeMixedUnit = (itemId: number, overrides: Map<number, number>): MixedUnit | null => {
    const { summary } = computeCalculation({
      ...ratingCalcParams(data, books, overrides, levels, itemId),
      desiredQty: data.recipeByItemId.get(itemId)!.outputNumber,
    });
    if (!summary.feasible) return null;
    return { cost: summary.grandTotal / summary.producedQty, time: summary.totalTime / summary.producedQty };
  };

  // A manufacture blueprint somewhere in the chain is not on the market, so it has to be
  // reverse engineered — which the market may not supply either.
  const craftsBlueprint = (itemId: number, seen = new Set<number>()): boolean => {
    if (seen.has(itemId)) return false;
    seen.add(itemId);
    const recipe = data.recipeByItemId.get(itemId)!;
    if (
      recipe.kind === "manufacture" &&
      recipe.blueprintId !== 0 &&
      !buyCost(books, priceOverrides, recipe.blueprintId, 1).known
    )
      return true;
    return recipe.materials.some((m) => data.recipeByItemId.has(m.id) && craftsBlueprint(m.id, seen));
  };
  // The cases the calculator may fail where the rating does not: a blueprint to reverse
  // engineer, or a raw material with less than twice the needed quantity on the loaded
  // orders (no NPC seller, no override; the rating prices the rest at the last order).
  const rawsTight = (itemId: number): boolean => {
    if (craftsBlueprint(itemId)) return true;
    for (const [id, qty] of flattenRun(data, books, priceOverrides, levels, itemId).buys) {
      if (priceOverrides.has(id)) continue;
      const orders = books.get(id)?.orders ?? [];
      if (orders.some((o) => o.npc)) continue;
      const volume = orders.reduce((sum, o) => sum + o.remaining, 0);
      if (volume < 2 * Math.ceil(qty) + 10) return true;
    }
    return false;
  };

  const out: CraftProfit[] = [];
  for (const [itemId, recipe] of data.recipeByItemId) {
    if (enabledCategories && !enabledCategories.has(recipe.categoryName)) continue;
    if (include && !include(recipe)) continue;
    const sellInfo = itemSellPrice(itemId, { books, priceOverrides, sales, sellBasis });
    if (!sellInfo) continue;
    const market = sellInfo.market;
    const real = sales?.real.get(itemId);
    const sell = sellInfo.price;
    let cost = unitCost(itemId, priceOverrides);
    let craftTime = 0;
    let costMarket: number | null = null;
    const mixedPlan = cost == null;
    let infeasibleNow = false;
    if (cost != null) {
      craftTime = time(itemId);
      costMarket = priceOverrides.size > 0 ? unitCost(itemId, new Map()) : cost;
      // A thin raw market (priced past its loaded orders, or nearly used up): ask the calculator.
      if (rawsTight(itemId)) infeasibleNow = mixedUnit(itemId, priceOverrides) == null;
    } else {
      const mixed = mixedUnit(itemId, priceOverrides);
      if (!mixed) continue;
      cost = mixed.cost;
      craftTime = mixed.time;
      costMarket = priceOverrides.size > 0 ? (mixedUnit(itemId, new Map())?.cost ?? null) : cost;
    }
    const netSell = netSale(sell, saleFee);
    const profit = netSell - cost;
    const estimated = salesPerDay(books.get(itemId), asOf);
    const observed = observedPerDay(sales, itemId);
    const perDay = estimated == null ? observed : observed == null ? estimated : Math.max(estimated, observed);
    const perDayCapacity = craftTime > 0 ? 86_400 / craftTime : Infinity;
    const supply = bookSupply(books.get(itemId));
    out.push({
      itemId,
      name: recipe.name,
      categoryName: recipe.categoryName,
      groupName: recipe.groupName,
      kind: recipe.kind,
      iconUrl: iconUrl(data.iconByItemId.get(itemId)),
      sellPrice: sell,
      sellPriceMarket: market ?? sell,
      sellIsOverride: priceOverrides.has(itemId),
      realBasis: sellInfo.basis,
      realVwap7d: real?.vwap ?? null,
      realUnits7d: real?.units ?? 0,
      netSellPrice: netSell,
      craftCost: cost,
      craftCostMarket: costMarket ?? cost,
      mixedPlan,
      infeasibleNow,
      profit,
      margin: cost > 0 ? profit / cost : 0,
      craftTime,
      profitPerHour: craftTime > 0 ? profit / (craftTime / 3600) : 0,
      salesPerDay: perDay,
      supply,
      supplyDays: supplyDays(supply, perDay),
      sold: soldUnits(sales, itemId),
      soldPrices: soldPrices(sales, itemId),
      profitPerDay: perDay == null ? null : profit * Math.min(perDay, perDayCapacity),
    });
  }
  // Profit/day first (what the market actually pays), unknown sales last, then ISK/h.
  out.sort(
    (a, b) => (b.profitPerDay ?? -Infinity) - (a.profitPerDay ?? -Infinity) || b.profitPerHour - a.profitPerHour,
  );
  return limit == null ? out : out.slice(0, limit);
}

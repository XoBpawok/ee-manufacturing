import type { GameData, RecipeKind } from "../api/types";
import { iconUrl } from "../api/types";
import { effectiveTime, materialFactor, type SkillLevels } from "./skills";
import { fillFromOrders, lowestAsk, quote, salesPerDay, type Books } from "./orderbook";
import { netSale } from "./fees";
import { observedPerDay, soldUnits, type SalesData } from "./sales";

export interface CraftProfit {
  itemId: number;
  name: string;
  categoryName: string;
  groupName: string;
  kind: RecipeKind;
  iconUrl?: string;
  sellPrice: number; // override, else the cheapest sell order
  sellPriceMarket: number; // the cheapest sell order (falls back to sellPrice)
  sellIsOverride: boolean; // whether the sell price is a user override
  netSellPrice: number; // sellPrice after selling fees (= sellPrice when fees are off)
  craftCost: number; // full craft cost down to raw materials, per unit
  craftCostMarket: number; // craft cost using market orders only (no overrides)
  profit: number; // netSellPrice − craftCost
  margin: number; // profit / craftCost (fraction; craftCost>0)
  craftTime: number; // seconds, recursively the whole chain, per unit
  profitPerHour: number; // profit / (craftTime/3600); craftTime>0
  /**
   * Units sold per day — the larger of two lower bounds: the estimate from the loaded orders
   * and the tracked sales of the last 7 days. null = unknown.
   */
  salesPerDay: number | null;
  /** Tracked units sold over the last [24 h, 7 d, 30 d]; null without tracked history. */
  sold: [number, number, number] | null;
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
  asOf?: number; // when the books were fetched (ms), for order ages (default: now)
  sales?: SalesData | null; // tracked sales (CI), if available
  saleFee?: number; // share of the sell price lost to fees, 0..1 (default 0 — see domain/fees.ts)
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

interface UnitCT {
  cost: number; // cost per unit
  time: number; // seconds per unit
  known: boolean; // whether every input in the chain can be obtained
}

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

/** Per-unit craft cost/time of every recipe, priced with the given overrides. */
function makeUnit(data: GameData, books: Books, overrides: Map<number, number>, levels: SkillLevels) {
  const memo = new Map<number, UnitCT>();
  const inProgress = new Set<number>();

  const unit = (itemId: number): UnitCT => {
    const cached = memo.get(itemId);
    if (cached) return cached;
    const recipe = data.recipeByItemId.get(itemId)!;
    inProgress.add(itemId);
    let materialsCost = 0;
    let materialsTime = 0;
    let known = true;
    for (const m of recipe.materials) {
      // Quantity per run (manufacture, skills applied) or per attempt (reverse).
      const perRun =
        recipe.kind === "manufacture"
          ? m.quantity * materialFactor(recipe, levels, data.skillByName, null)
          : m.quantity;
      if (data.recipeByItemId.has(m.id) && !inProgress.has(m.id)) {
        // Craftable materials are always built (down to raw materials).
        const child = unit(m.id);
        if (!child.known) known = false;
        materialsCost += child.cost * perRun;
        materialsTime += child.time * perRun;
      } else {
        // Raw material (or a cycle): bought for one run — the market must have that many.
        const need = Math.max(1, Math.ceil(perRun - 1e-9));
        const b = buyCost(books, overrides, m.id, need);
        if (!b.known) known = false;
        materialsCost += (b.cost / need) * perRun;
      }
    }
    // Reverse does not consume blueprints (it produces them). A manufacture blueprint is
    // bought (one per run) if the market has one; otherwise it is crafted (reverse recipe);
    // with neither, the item cannot be made and drops out of the rating.
    let blueprintCost = 0;
    if (recipe.kind === "manufacture" && recipe.blueprintId !== 0) {
      const bpId = recipe.blueprintId;
      const b = buyCost(books, overrides, bpId, 1);
      if (b.known) blueprintCost = b.cost;
      else if (data.recipeByItemId.has(bpId) && !inProgress.has(bpId)) {
        const bp = unit(bpId);
        blueprintCost = bp.cost;
        if (!bp.known) known = false;
      } else known = false;
    }
    inProgress.delete(itemId);
    const denom = recipe.outputNumber * recipe.passRate;
    const result: UnitCT = {
      cost: (recipe.manufactureCost + blueprintCost + materialsCost) / denom,
      time: (effectiveTime(recipe, levels, data.skillByName) + materialsTime) / denom,
      known,
    };
    memo.set(itemId, result);
    return result;
  };
  return unit;
}

/**
 * Ranks craftable items by craft profitability "down to raw materials".
 *
 * Cost/time are computed recursively: any craftable material is always built,
 * only raw materials without a recipe are bought — off the order book, for the
 * quantity of one run, so a market too thin to supply a run drops the item.
 * The per-unit formula mirrors domain/optimize.ts: (manufactureCost + Σ child×qty) /
 * (outputNumber × passRate). The skill basis is max levels (empty level map → every skill at 5).
 * Sell price = override, else the cheapest sell order (no orders → not ranked); profit is
 * counted from it after selling fees (saleFee).
 * Sales/day and profit/day come from the sell orders' sold counts (see salesPerDay).
 */
export function rankCraftProfits(params: RatingParams): CraftProfit[] {
  const { data, books, priceOverrides, levels, limit, enabledCategories, asOf = Date.now(), sales, saleFee = 0 } = params;
  const unit = makeUnit(data, books, priceOverrides, levels);
  const unitMarket = priceOverrides.size > 0 ? makeUnit(data, books, new Map(), levels) : unit;

  const out: CraftProfit[] = [];
  for (const [itemId, recipe] of data.recipeByItemId) {
    if (enabledCategories && !enabledCategories.has(recipe.categoryName)) continue;
    const market = lowestAsk(books, itemId);
    const sell = priceOverrides.get(itemId) ?? market;
    if (sell == null) continue;
    const { cost, time, known } = unit(itemId);
    if (!known) continue;
    const m = unitMarket(itemId);
    const netSell = netSale(sell, saleFee);
    const profit = netSell - cost;
    const estimated = salesPerDay(books.get(itemId), asOf);
    const observed = observedPerDay(sales, itemId);
    const perDay = estimated == null ? observed : observed == null ? estimated : Math.max(estimated, observed);
    const perDayCapacity = time > 0 ? 86_400 / time : Infinity;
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
      netSellPrice: netSell,
      craftCost: cost,
      craftCostMarket: m.known ? m.cost : cost,
      profit,
      margin: cost > 0 ? profit / cost : 0,
      craftTime: time,
      profitPerHour: time > 0 ? profit / (time / 3600) : 0,
      salesPerDay: perDay,
      sold: soldUnits(sales, itemId),
      profitPerDay: perDay == null ? null : profit * Math.min(perDay, perDayCapacity),
    });
  }
  // Profit/day first (what the market actually pays), unknown sales last, then ISK/h.
  out.sort(
    (a, b) =>
      (b.profitPerDay ?? -Infinity) - (a.profitPerDay ?? -Infinity) || b.profitPerHour - a.profitPerHour,
  );
  return limit == null ? out : out.slice(0, limit);
}

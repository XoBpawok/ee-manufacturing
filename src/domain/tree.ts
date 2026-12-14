import type { GameData, Recipe, RecipeKind } from "../api/types";
import { iconUrl } from "../api/types";
import {
  effectiveJobCost,
  effectivePassRate,
  effectiveQuantity,
  effectiveTime,
  sortSkillsByTier,
  type SkillLevels,
} from "./skills";
import { lowestAsk, quote, type Books } from "./orderbook";
import { computeOptimalBuildSet } from "./optimize";

export type NodeMode = "build" | "buy";

export interface BuildNode {
  key: string; // unique path in the tree (for the table)
  itemId: number;
  name: string;
  type: string; // material type or category
  iconUrl?: string;
  mode: NodeMode;
  craftable: boolean; // whether a recipe exists (whether it can be switched to build)
  recipeKind: RecipeKind | null; // recipe kind when crafted
  passRate: number; // recipe success probability (1 for manufacturing)
  quantity: number; // units of this item still to obtain at this position (bought / crafted), after ownedQty
  ownedQty: number; // units at this position taken from what the player already owns (cost 0)
  /**
   * Material of a reverse job: units needed if every attempt succeeds (runs × per-attempt
   * quantity); `quantity` is the expected need (× attempts = runs / pass rate).
   */
  noFailQty?: number;
  runs: number; // number of successful jobs (build only)
  attempts: number; // expected number of attempts = runs / passRate (build only)
  unitPrice: number; // price per unit (buy only)
  priceKnown: boolean; // the needed quantity can be bought (override, or enough on the market)
  available: number; // units on the market (Infinity for NPC/override); shown when priceKnown is false
  forcedBuild: boolean; // crafted (in full or in part) because the market is short, even though "buy" was chosen
  /**
   * Build node only: units bought off the market at this position before crafting the rest
   * (the market has some, but not the whole quantity). 0 = nothing bought. Their price is
   * unitPrice, their cost buyCost; runs/children/jobCost cover only quantity − partialBuyQty.
   */
  partialBuyQty: number;
  buyCost: number; // quantity × unitPrice (buy), partialBuyQty × unitPrice (build)
  jobCost: number; // effectiveJobCost (job-cost skills) × attempts (build only)
  jobTime: number; // seconds, effectiveTime × attempts (build only)
  isBlueprint: boolean; // whether this node is a blueprint consumed by the parent manufacture job
  nodeTotal: number; // full subtree cost
  children: BuildNode[];
}

export interface TreeParams {
  data: GameData;
  rootItemId: number;
  desiredQty: number;
  levels: SkillLevels;
  materialEfficiency: number | null; // manual ME (%, 100 = blueprint base), null = by skills
  buildSet: Set<number>; // itemId of items in build mode (root is always build)
  books: Books; // live sell orders per item
  priceOverrides: Map<number, number>; // manual prices (empty when manual pricing is off)
  /**
   * Craftable items in build mode of which this many units (in total across the tree) are
   * bought off the market instead of crafted — set by auto mode when a raw material is
   * short (see relieveShortRaws). Handed out to the item's positions in walk order.
   */
  partialBuy?: Map<number, number>;
  /**
   * Units the player already owns per item: they cost nothing and are taken first, handed out
   * to the item's positions in walk order; only the rest is bought or crafted. Never the root.
   */
  owned?: Map<number, number>;
}

/**
 * Pricing context of one tree pass. The same item may be bought in several places of the
 * tree, so it is priced for its TOTAL quantity (`demand`, from the previous pass): every
 * node gets the same average price and Σ node costs = the cost of walking the book once.
 * `unbuyable` = items whose total quantity the market cannot supply ("short").
 * `left` = units of short items still to hand out in this pass (see partialTake).
 */
interface PriceCtx {
  demand: Map<number, number>;
  unbuyable: Set<number>;
  left?: Map<number, number>;
  ownedLeft?: Map<number, number>; // owned units still to hand out in this pass
}

const EMPTY_CTX: PriceCtx = { demand: new Map(), unbuyable: new Set() };

/**
 * A short item that has a recipe: buy what the market has, craft the rest. The units on
 * the market (capped by the item's total demand) are handed out to the tree positions in
 * walk order; every position pays the same average price of that one walk, so Σ bought
 * costs = walking the book once for the total bought.
 */
function partialTake(
  itemId: number,
  nodeQty: number,
  available: number,
  params: TreeParams,
  ctx: PriceCtx,
): { take: number; price: number } {
  if (!(available > 0) || !Number.isFinite(available) || !ctx.left) return { take: 0, price: 0 };
  const total = Math.min(available, ctx.demand.get(itemId) ?? nodeQty);
  const left = ctx.left.get(itemId) ?? total;
  const take = Math.max(0, Math.min(left, nodeQty));
  ctx.left.set(itemId, left - take);
  return { take, price: quote(params.books, params.priceOverrides, itemId, total).unit };
}

/** Planned partial buy of a build-mode item (params.partialBuy): this position's share. */
function plannedTake(
  itemId: number,
  nodeQty: number,
  params: TreeParams,
  ctx: PriceCtx,
): { take: number; price: number } {
  const total = params.partialBuy?.get(itemId) ?? 0;
  if (!(total > 0) || !ctx.left) return { take: 0, price: 0 };
  const left = ctx.left.get(itemId) ?? total;
  const take = Math.max(0, Math.min(left, nodeQty));
  ctx.left.set(itemId, left - take);
  return { take, price: quote(params.books, params.priceOverrides, itemId, ctx.demand.get(itemId) ?? total).unit };
}

/** Owned units this position takes (params.owned, handed out in walk order). */
function takeOwned(itemId: number, need: number, params: TreeParams, ctx: PriceCtx): number {
  const total = params.owned?.get(itemId) ?? 0;
  if (!(total > 0) || !ctx.ownedLeft) return 0;
  const left = ctx.ownedLeft.get(itemId) ?? total;
  const take = Math.max(0, Math.min(left, need));
  ctx.ownedLeft.set(itemId, left - take);
  return take;
}

function priceFor(
  itemId: number,
  nodeQty: number,
  params: TreeParams,
  ctx: PriceCtx,
): { price: number; known: boolean; available: number } {
  const q = quote(params.books, params.priceOverrides, itemId, ctx.demand.get(itemId) ?? nodeQty);
  if (!q.override && ctx.unbuyable.has(itemId)) return { price: 0, known: false, available: q.available };
  return { price: q.unit, known: q.known, available: q.available };
}

function buildNode(
  itemId: number,
  name: string,
  type: string,
  needed: number,
  mode: NodeMode,
  keyPath: string,
  params: TreeParams,
  visited: Set<number>,
  ctx: PriceCtx,
  isBlueprint = false,
): BuildNode {
  const { data, levels, materialEfficiency, buildSet } = params;
  const recipe = data.recipeByItemId.get(itemId);
  const craftable = recipe != null;
  const icon = iconUrl(data.iconByItemId.get(itemId));

  // What the player owns is taken first (the root — the empty `visited` — never: it is the
  // target); everything below works on the rest.
  const ownedQty = visited.size === 0 ? 0 : takeOwned(itemId, needed, params, ctx);
  const quantity = needed - ownedQty;
  if (quantity <= 0) {
    return {
      key: keyPath,
      itemId,
      name,
      type,
      iconUrl: icon,
      mode: "buy",
      craftable,
      recipeKind: null,
      passRate: 1,
      quantity: 0,
      ownedQty,
      runs: 0,
      attempts: 0,
      unitPrice: 0,
      priceKnown: true,
      available: Infinity,
      forcedBuild: false,
      partialBuyQty: 0,
      buyCost: 0,
      jobCost: 0,
      jobTime: 0,
      isBlueprint,
      nodeTotal: 0,
      children: [],
    };
  }

  // Build if a recipe exists, there is no cycle, and either build mode was chosen or
  // the item is not on the market (then its own production cost stands in for a price).
  const price = priceFor(itemId, quantity, params, ctx);
  const buildable = recipe != null && !visited.has(itemId);
  const canBuild = buildable && (mode === "build" || !price.known);
  // Chosen "buy" but the market is short: buy what it has, craft the remainder.
  const partial = !canBuild
    ? { take: 0, price: 0 }
    : mode !== "build"
      ? partialTake(itemId, quantity, price.available, params, ctx)
      : plannedTake(itemId, quantity, params, ctx);

  if (partial.take > 0 && partial.take >= quantity) {
    // The share handed to this position covers it in full: a plain buy node.
    const buyCost = quantity * partial.price;
    return {
      key: keyPath,
      itemId,
      name,
      type,
      iconUrl: icon,
      mode: "buy",
      craftable,
      recipeKind: null,
      passRate: 1,
      quantity,
      ownedQty,
      runs: 0,
      attempts: 0,
      unitPrice: partial.price,
      priceKnown: true,
      available: price.available,
      forcedBuild: false,
      partialBuyQty: 0,
      buyCost,
      jobCost: 0,
      jobTime: 0,
      isBlueprint,
      nodeTotal: buyCost,
      children: [],
    };
  }

  if (canBuild) {
    const r = recipe as Recipe;
    const craftQty = quantity - partial.take;
    const runs = Math.ceil(craftQty / r.outputNumber);
    const passRate = effectivePassRate(r, levels, data.skillByName);
    const attempts = r.kind === "reverse" ? runs / passRate : runs;
    const nextVisited = new Set(visited).add(itemId);
    const children = r.materials.map((m, idx) => {
      // Manufacture: skills scale the untrained base quantity; the game rounds per
      // run (ceil per run × runs), matching echoes.mobi /estimate.
      // Reverse: materials are consumed per attempt → × attempts.
      const childQty =
        r.kind === "manufacture"
          ? effectiveQuantity(m.quantity, r, levels, data.skillByName, materialEfficiency) * runs
          : Math.ceil(m.quantity * attempts);
      const childCraftable = data.recipeByItemId.has(m.id);
      const childMode: NodeMode = buildSet.has(m.id) && childCraftable ? "build" : "buy";
      return buildNode(
        m.id,
        m.name,
        m.type,
        childQty,
        childMode,
        `${keyPath}/${idx}:${m.id}`,
        params,
        nextVisited,
        ctx,
      );
    });

    if (r.kind === "reverse")
      r.materials.forEach(
        (m, idx) => (children[idx].noFailQty = Math.max(0, Math.ceil(m.quantity * runs) - children[idx].ownedQty)),
      );

    // A manufacture job consumes a blueprint (one per attempt). Reverse does NOT
    // consume blueprints (it produces them from datacores), so for kind === "reverse"
    // no blueprint node is added — this also fixes the blueprintId self-reference.
    if (r.kind === "manufacture" && r.blueprintId !== 0) {
      const bpId = r.blueprintId;
      const bpRecipe = data.recipeByItemId.get(bpId);
      const bpCraftable = bpRecipe != null;
      // Always shown: with no price and no recipe it is a "not on the market" node of unknown cost.
      const bpName = bpRecipe?.name ?? `${name} Blueprint`;
      const bpType = bpRecipe?.categoryName ?? "Blueprint";
      const bpMode: NodeMode = buildSet.has(bpId) && bpCraftable ? "build" : "buy";
      children.push(
        buildNode(bpId, bpName, bpType, attempts, bpMode, `${keyPath}/bp:${bpId}`, params, nextVisited, ctx, true),
      );
    }

    const jobCost = effectiveJobCost(r, levels, data.skillByName) * attempts;
    const jobTime = effectiveTime(r, levels, data.skillByName) * attempts;
    const childrenTotal = children.reduce((sum, c) => sum + c.nodeTotal, 0);
    const partialCost = partial.take * partial.price;
    return {
      key: keyPath,
      itemId,
      name,
      type,
      iconUrl: icon,
      mode: "build",
      craftable,
      recipeKind: r.kind,
      passRate,
      quantity,
      ownedQty,
      runs,
      attempts,
      unitPrice: partial.price,
      priceKnown: price.known,
      available: price.available,
      forcedBuild: mode !== "build",
      partialBuyQty: partial.take,
      buyCost: partialCost,
      jobCost,
      jobTime,
      isBlueprint,
      nodeTotal: partialCost + childrenTotal + jobCost,
      children,
    };
  }

  // Buy mode (or not craftable / cycle). Unknown price → cost 0, flagged priceKnown: false.
  const buyCost = quantity * price.price;
  return {
    key: keyPath,
    itemId,
    name,
    type,
    iconUrl: icon,
    mode: "buy",
    craftable,
    recipeKind: null,
    passRate: 1,
    quantity,
    ownedQty,
    runs: 0,
    attempts: 0,
    unitPrice: price.price,
    priceKnown: price.known,
    available: price.available,
    forcedBuild: false,
    partialBuyQty: 0,
    buyCost,
    jobCost: 0,
    jobTime: 0,
    isBlueprint,
    nodeTotal: buyCost,
    children: [],
  };
}

export function buildTree(params: TreeParams, ctx: PriceCtx = EMPTY_CTX): BuildNode {
  const recipe = params.data.recipeByItemId.get(params.rootItemId);
  const name = recipe?.name ?? `#${params.rootItemId}`;
  const type = recipe?.categoryName ?? "Невідомо";
  return buildNode(
    params.rootItemId,
    name,
    type,
    Math.max(1, params.desiredQty),
    "build",
    `${params.rootItemId}`,
    params,
    new Set(),
    { ...ctx, left: new Map(), ownedLeft: new Map() }, // fresh hand-out of short items' market units and owned units
  );
}

// ---- Aggregations ----

export interface AggregatedMaterial {
  itemId: number;
  name: string;
  type: string;
  iconUrl?: string;
  quantity: number;
  /**
   * Part of the need under reverse jobs: units needed if every attempt succeeds (`quantity` is
   * the expected need). Exact for a reverse job's own materials, scaled by runs / attempts
   * deeper down. Undefined = nothing of it is under a reverse job.
   */
  noFailQuantity?: number;
  unitPrice: number;
  priceKnown: boolean;
  total: number;
}

export interface CategorySubtotal {
  type: string;
  quantity: number;
  total: number;
}

export interface JobRow {
  itemId: number;
  name: string;
  iconUrl?: string;
  kind: RecipeKind;
  runs: number;
  jobCost: number;
  jobTime: number;
}

export interface UnpricedItem {
  itemId: number;
  name: string;
  quantity: number;
  available: number; // units on the market (less than quantity)
}

export interface TreeSummary {
  shoppingList: AggregatedMaterial[]; // materials we buy (buy nodes, excluding blueprints)
  categorySubtotals: CategorySubtotal[];
  jobs: JobRow[]; // everything we produce (build nodes), aggregated by item
  totalBuyCost: number; // bought materials (excluding blueprints)
  totalJobCost: number; // cost of all jobs (including reverse of crafted blueprints)
  totalBlueprintCost: number; // cost of bought blueprints
  grandTotal: number;
  /**
   * Units the root jobs actually make: runs × output per run (a recipe with output 10 makes
   * 10 even when 1 is asked for). Not crafted (no recipe) → desiredQty.
   */
  producedQty: number;
  unitCraftCost: number; // grandTotal / producedQty — compare THIS with the unit market price
  totalTime: number;
  manufactureTime: number; // part of totalTime spent in manufacture jobs
  reverseTime: number; // part of totalTime spent in reverse-engineering jobs (their own queues in game)
  buyFinishedCost: number | null; // cost to buy desiredQty finished items (null = not enough on the market)
  /**
   * buyFinishedCost − unitCraftCost × desiredQty: what crafting the asked quantity saves over
   * buying it (surplus units of a multi-output run are not charged). null = not comparable.
   */
  savings: number | null;
  sellPrice: number | null; // finished item: override, else the cheapest sell order (null = no orders)
  unpricedItems: UnpricedItem[]; // items the market cannot supply and nobody crafts: their cost is NOT in the totals
  feasible: boolean; // false = the recipe cannot be completed (unpricedItems is not empty)
  relevantSkills: string[]; // industry skills involved in build nodes
  ownedUsed: Map<number, number>; // owned units taken per item (params.owned)
}

/** Walks the tree and aggregates buy nodes, build nodes and subtotals. */
export function summarizeTree(root: BuildNode, params: TreeParams): TreeSummary {
  const buyMap = new Map<number, AggregatedMaterial>();
  const jobMap = new Map<number, JobRow>();
  const unpricedMap = new Map<number, UnpricedItem>();
  const skills = new Set<string>();
  const ownedUsed = new Map<number, number>();
  let totalBuyCost = 0;
  let totalJobCost = 0;
  let totalBlueprintCost = 0;
  let totalTime = 0;
  let manufactureTime = 0;
  let reverseTime = 0;

  // Units bought off the market: blueprints into their own bucket, the rest into the list.
  // `factor` = runs / attempts of the reverse jobs above (1 = none): the no-failure share.
  const addBought = (node: BuildNode, quantity: number, cost: number, priceKnown: boolean, factor: number): void => {
    if (node.isBlueprint) {
      totalBlueprintCost += cost;
      return;
    }
    totalBuyCost += cost;
    const underReverse = factor < 1 || node.noFailQty != null;
    const noFail =
      node.noFailQty != null && quantity === node.quantity ? node.noFailQty : Math.ceil(quantity * factor - 1e-9);
    const acc = buyMap.get(node.itemId);
    if (acc) {
      if (underReverse || acc.noFailQuantity != null)
        acc.noFailQuantity = (acc.noFailQuantity ?? acc.quantity) + noFail;
      acc.quantity += quantity;
      acc.total += cost;
    } else {
      buyMap.set(node.itemId, {
        itemId: node.itemId,
        name: node.name,
        type: node.type,
        iconUrl: node.iconUrl,
        quantity,
        noFailQuantity: underReverse ? noFail : undefined,
        unitPrice: node.unitPrice,
        priceKnown,
        total: cost,
      });
    }
  };

  const walk = (node: BuildNode, factor = 1): void => {
    if (node.ownedQty > 0) ownedUsed.set(node.itemId, (ownedUsed.get(node.itemId) ?? 0) + node.ownedQty);
    if (node.mode === "buy") {
      if (node.quantity === 0) return; // all of it owned
      if (!node.priceKnown) {
        const u = unpricedMap.get(node.itemId);
        if (u) u.quantity += node.quantity;
        else
          unpricedMap.set(node.itemId, {
            itemId: node.itemId,
            name: node.name,
            quantity: node.quantity,
            available: node.available,
          });
      }
      addBought(node, node.quantity, node.buyCost, node.priceKnown, factor);
    } else {
      // Partly bought before crafting the rest: the bought part is a purchase like any other.
      if (node.partialBuyQty > 0) addBought(node, node.partialBuyQty, node.buyCost, true, factor);
      totalJobCost += node.jobCost;
      totalTime += node.jobTime;
      if (node.recipeKind === "reverse") reverseTime += node.jobTime;
      else manufactureTime += node.jobTime;
      const recipe = params.data.recipeByItemId.get(node.itemId);
      if (recipe) {
        for (const s of [...recipe.skills, ...(recipe.moneySkills ?? [])]) {
          if (params.data.skillByName.has(s)) skills.add(s);
        }
      }
      const acc = jobMap.get(node.itemId);
      if (acc) {
        acc.runs += node.runs;
        acc.jobCost += node.jobCost;
        acc.jobTime += node.jobTime;
      } else {
        jobMap.set(node.itemId, {
          itemId: node.itemId,
          name: node.name,
          iconUrl: node.iconUrl,
          kind: node.recipeKind ?? "manufacture",
          runs: node.runs,
          jobCost: node.jobCost,
          jobTime: node.jobTime,
        });
      }
      const below = node.recipeKind === "reverse" && node.attempts > 0 ? (factor * node.runs) / node.attempts : factor;
      node.children.forEach((c) => walk(c, below));
    }
  };
  walk(root);

  const shoppingList = [...buyMap.values()].sort((a, b) => a.itemId - b.itemId);

  const catMap = new Map<string, CategorySubtotal>();
  for (const m of shoppingList) {
    const acc = catMap.get(m.type);
    if (acc) {
      acc.quantity += m.quantity;
      acc.total += m.total;
    } else {
      catMap.set(m.type, { type: m.type, quantity: m.quantity, total: m.total });
    }
  }
  const categorySubtotals = [...catMap.values()].sort((a, b) => b.total - a.total);

  const jobs = [...jobMap.values()].sort((a, b) => b.jobCost - a.jobCost);

  // Finished item: buying desiredQty walks its book (override wins); the sell price is
  // the override or the cheapest sell order. Drive the "market price" card and savings.
  const qty = Math.max(1, params.desiredQty);
  const finished = quote(params.books, params.priceOverrides, params.rootItemId, qty);
  const buyFinishedCost = finished.known ? finished.cost : null;
  const sellPrice = params.priceOverrides.get(params.rootItemId) ?? lowestAsk(params.books, params.rootItemId) ?? null;
  const unpricedItems = [...unpricedMap.values()].sort((a, b) => a.itemId - b.itemId);
  const rootRecipe = root.mode === "build" ? params.data.recipeByItemId.get(params.rootItemId) : undefined;
  const producedQty = rootRecipe ? root.runs * rootRecipe.outputNumber : qty;
  const grandTotal = totalBuyCost + totalJobCost + totalBlueprintCost;

  return {
    shoppingList,
    categorySubtotals,
    jobs,
    totalBuyCost,
    totalJobCost,
    totalBlueprintCost,
    grandTotal,
    producedQty,
    unitCraftCost: grandTotal / producedQty,
    totalTime,
    manufactureTime,
    reverseTime,
    savings:
      buyFinishedCost != null && unpricedItems.length === 0 ? buyFinishedCost - (grandTotal / producedQty) * qty : null,
    buyFinishedCost,
    sellPrice,
    unpricedItems,
    feasible: unpricedItems.length === 0,
    relevantSkills: sortSkillsByTier([...skills]),
    ownedUsed,
  };
}

/** Set of all craftable items in the root's subtree (for "build everything"). */
export function fullBuildSet(data: GameData, rootItemId: number): Set<number> {
  const set = new Set<number>();
  const walk = (id: number, visited: Set<number>): void => {
    const recipe = data.recipeByItemId.get(id);
    if (!recipe) return;
    for (const m of recipe.materials) {
      if (data.recipeByItemId.has(m.id) && !visited.has(m.id)) {
        set.add(m.id);
        walk(m.id, new Set(visited).add(m.id));
      }
    }
  };
  walk(rootItemId, new Set([rootItemId]));
  return set;
}

/** Every item the root's tree can touch: materials (recursively), blueprints and the root. */
export function subtreeItemIds(data: GameData, rootItemId: number): number[] {
  const seen = new Set<number>();
  const walk = (id: number): void => {
    if (seen.has(id)) return;
    seen.add(id);
    const recipe = data.recipeByItemId.get(id);
    if (!recipe) return;
    for (const m of recipe.materials) walk(m.id);
    if (recipe.kind === "manufacture" && recipe.blueprintId !== 0) walk(recipe.blueprintId);
  };
  walk(rootItemId);
  return [...seen];
}

// ---- Full calculation (market depth aware) ----

export interface CalcParams extends Omit<TreeParams, "buildSet"> {
  auto: boolean; // auto-optimize buy vs craft
  manualBuildSet: Set<number>; // used when auto is off
}

export interface CalcResult {
  tree: BuildNode;
  summary: TreeSummary;
  buildSet: Set<number>;
  /** Items whose loaded orders do not cover the quantity but whose book has more pages. */
  needsMore: Set<number>;
  /** Pricing passes run (diagnostics). */
  passes: number;
  /** False when the passes did not settle: a cycle between plans (resolved by pricing each) or MAX_PASSES. */
  converged: boolean;
}

export const MAX_PASSES = 8;

/** Sums the quantity of every bought node per item (blueprints included). */
function buyDemand(root: BuildNode): Map<number, number> {
  const demand = new Map<number, number>();
  const add = (n: BuildNode, qty: number) => demand.set(n.itemId, (demand.get(n.itemId) ?? 0) + qty);
  const walk = (n: BuildNode): void => {
    if (n.mode === "buy") {
      if (n.quantity > 0) add(n, n.quantity);
    } else {
      // "Buy" chosen but the market is short (crafted in full or in part): still the quantity
      // we want to buy — it caps what partialTake hands out.
      if (n.forcedBuild) add(n, n.quantity);
      // Crafted, with a planned share bought (params.partialBuy).
      else if (n.partialBuyQty > 0) add(n, n.partialBuyQty);
      n.children.forEach(walk);
    }
  };
  walk(root);
  return demand;
}

/**
 * Owned items with units the tree has not taken (all of them before the first tree): the
 * optimizer prices their next unit at 0.
 */
function freeOwned(owned: Map<number, number> | undefined, tree: BuildNode | undefined): Set<number> {
  if (!owned || owned.size === 0) return new Set();
  const used = new Map<number, number>();
  const walk = (n: BuildNode): void => {
    if (n.ownedQty > 0) used.set(n.itemId, (used.get(n.itemId) ?? 0) + n.ownedQty);
    n.children.forEach(walk);
  };
  if (tree) walk(tree);
  return new Set([...owned].filter(([id, qty]) => qty > (used.get(id) ?? 0)).map(([id]) => id));
}

function sameSet(a: Set<number>, b: Set<number>): boolean {
  return a.size === b.size && [...a].every((x) => b.has(x));
}

function sameDemand(a: Map<number, number>, b: Map<number, number>): boolean {
  if (a.size !== b.size) return false;
  for (const [k, v] of a) if (b.get(k) !== v) return false;
  return true;
}

/**
 * Builds the tree pricing every bought item by walking its order book for the TOTAL
 * quantity the tree buys. Repeats until the bought quantities settle: an item the market
 * cannot supply in full for the current demand is "short" — what the market has is bought
 * and the rest crafted if it has a recipe, otherwise the recipe is infeasible
 * (summary.feasible false). The optimizer keeps avoiding every item that was ever short
 * (sticky, so the passes converge), but a short item whose final demand the market covers
 * is bought, not reported as missing.
 *
 * Auto mode can cycle: an item bought in bulk is dear (deep in the book) → crafted → no
 * longer bought, so priced for one unit (cheap) → bought again… When a plan repeats (or the
 * passes run out), every plan of the cycle is priced on its own and the cheapest feasible
 * one wins, instead of whichever plan the last pass happened to land on.
 */
export function computeCalculation(params: CalcParams): CalcResult {
  const { auto, manualBuildSet, ...base } = params;
  const ctx: PriceCtx = { demand: new Map(), unbuyable: new Set() };
  // Items the market was short of at some pass. Sticky, and only for the optimizer (it
  // steers the plan away from them, so the passes converge). The tree itself is priced
  // with the items short for the CURRENT demand (ctx.unbuyable): once the plan needs less
  // of an item than the market has, it is bought again.
  const avoid = new Set<number>();
  const peak = new Map<number, number>(); // largest quantity each item was priced for
  let buildSet = manualBuildSet;
  let tree!: BuildNode;
  let treeParams!: TreeParams;
  let passes = 0;
  let converged = false;
  // Auto mode: the plans tried, and the pass each (plan, avoid) state was first seen at.
  const plans: Set<number>[] = [];
  const seen = new Map<string, number>();
  let cycleFrom = -1;

  for (let pass = 0; pass < MAX_PASSES; pass++) {
    passes = pass + 1;
    buildSet = auto
      ? computeOptimalBuildSet({
          data: base.data,
          rootItemId: base.rootItemId,
          levels: base.levels,
          materialEfficiency: base.materialEfficiency,
          books: base.books,
          priceOverrides: base.priceOverrides,
          demand: ctx.demand,
          unbuyable: avoid,
          free: freeOwned(base.owned, tree),
        })
      : manualBuildSet;
    if (auto) {
      const key = `${[...buildSet].sort((a, b) => a - b)}|${[...avoid].sort((a, b) => a - b)}`;
      const first = seen.get(key);
      if (first != null && plans.length > 0 && !sameSet(buildSet, plans[plans.length - 1])) {
        cycleFrom = first;
        break;
      }
      if (first == null) seen.set(key, plans.length);
      plans.push(buildSet);
    }
    treeParams = { ...base, buildSet };
    tree = buildTree(treeParams, ctx);

    const demand = buyDemand(tree);
    const short = new Set<number>();
    let grew = false;
    for (const [id, qty] of demand) {
      peak.set(id, Math.max(peak.get(id) ?? 0, qty));
      if (quote(base.books, base.priceOverrides, id, qty).known) continue;
      short.add(id);
      if (!avoid.has(id)) {
        avoid.add(id);
        grew = true;
      }
    }
    if (!grew && sameDemand(demand, ctx.demand) && sameSet(short, ctx.unbuyable)) {
      converged = true;
      break;
    }
    ctx.demand = demand;
    ctx.unbuyable = short;
  }

  let result: CalcResult | null = null;
  if (auto && !converged) {
    // A cycle (or the cap): price every distinct plan tried since it began on its own.
    const candidates: Set<number>[] = [];
    for (const p of plans.slice(Math.max(0, cycleFrom))) {
      if (!candidates.some((c) => sameSet(c, p))) candidates.push(p);
    }
    let best: CalcResult | null = null;
    for (const plan of candidates) {
      const r = computeCalculation({ ...params, auto: false, manualBuildSet: plan });
      const better =
        !best ||
        (r.summary.feasible && !best.summary.feasible) ||
        (r.summary.feasible === best.summary.feasible && r.summary.grandTotal < best.summary.grandTotal);
      if (better) best = r;
    }
    if (best) result = { ...best, passes, converged: false };
  }

  const needsMore = new Set<number>();
  const qty = Math.max(1, base.desiredQty);
  peak.set(base.rootItemId, Math.max(peak.get(base.rootItemId) ?? 0, qty));
  for (const [id, q] of peak) {
    if (quote(base.books, base.priceOverrides, id, q).needsMore) needsMore.add(id);
  }

  result ??= { tree, summary: summarizeTree(tree, treeParams), buildSet, needsMore, passes, converged };

  // A raw material (no recipe) ran short at some pass, so the optimizer steered away from it
  // entirely — every item made from it is bought instead. Usually cheaper: keep a plan that
  // crafts and buy only as many of the raw material's consumers as the market lacks. Tried
  // on every plan of the passes and on crafting everything (the passes' plans may buy an
  // item they priced for one unit, deep in its book); the cheapest feasible result wins.
  if (auto && !base.partialBuy && [...avoid].some((id) => !base.data.recipeByItemId.has(id))) {
    const bases: Set<number>[] = [];
    for (const p of [...plans, fullBuildSet(base.data, base.rootItemId)]) {
      if (!bases.some((b) => sameSet(b, p))) bases.push(p);
    }
    for (const plan of bases) {
      const relieved = relieveShortRaws(params, plan);
      if (relieved && (!result.summary.feasible || relieved.summary.grandTotal < result.summary.grandTotal)) {
        result = { ...relieved, passes: result.passes, converged: result.converged };
      }
    }
  }
  return result;
}

/** Most rounds of relieveShortRaws (a relief can leave another raw material short). */
const MAX_RELIEF_ROUNDS = 6;

/**
 * Makes `plan` feasible when raw materials without a recipe are short: buys units of the
 * items that consume them directly (params.partialBuy, whole runs at a time), picking each
 * time the consumer whose bought run costs the least extra per unit of raw material it frees
 * (book price of those units − what crafting them cost). null = not possible.
 */
function relieveShortRaws(params: CalcParams, plan: Set<number>): CalcResult | null {
  const { data, books, priceOverrides } = params;
  const partialBuy = new Map<number, number>();

  for (let round = 0; round < MAX_RELIEF_ROUNDS; round++) {
    const r = computeCalculation({ ...params, auto: false, manualBuildSet: plan, partialBuy: new Map(partialBuy) });
    if (r.summary.feasible) return r;
    const bought = buyDemand(r.tree);
    let progressed = false;

    for (const short of r.summary.unpricedItems) {
      if (data.recipeByItemId.has(short.itemId)) return null;
      // Crafting positions that consume the raw material directly, per consumer item.
      const cons = new Map<number, { craft: number; raw: number; cost: number }>();
      const walk = (n: BuildNode, isRoot: boolean): void => {
        if (n.mode !== "build") return;
        const rawQty = n.children.reduce((sum, c) => sum + (c.itemId === short.itemId ? c.quantity : 0), 0);
        if (!isRoot && !n.forcedBuild && rawQty > 0) {
          const c = cons.get(n.itemId) ?? { craft: 0, raw: 0, cost: 0 };
          c.craft += n.quantity - n.partialBuyQty;
          c.raw += rawQty;
          c.cost += n.nodeTotal - n.buyCost;
          cons.set(n.itemId, c);
        }
        n.children.forEach((c) => walk(c, false));
      };
      walk(r.tree, true);

      let excess = short.quantity - short.available;
      const extra = new Map<number, number>();
      while (excess > 1e-9) {
        let best: { id: number; step: number; freed: number; score: number } | null = null;
        for (const [id, c] of cons) {
          const u = extra.get(id) ?? 0;
          const step = Math.min(data.recipeByItemId.get(id)!.outputNumber, c.craft - u);
          if (!(step > 0)) continue;
          const base = (bought.get(id) ?? 0) + u;
          const q1 = quote(books, priceOverrides, id, base + step);
          if (!q1.known) continue;
          const q0 = quote(books, priceOverrides, id, base);
          const freed = (c.raw / c.craft) * step;
          const score = (q1.cost - (base > 0 ? q0.cost : 0) - (c.cost / c.craft) * step) / freed;
          if (!best || score < best.score) best = { id, step, freed, score };
        }
        if (!best) return null; // the consumers' market cannot cover the shortfall either
        extra.set(best.id, (extra.get(best.id) ?? 0) + best.step);
        excess -= best.freed;
      }
      for (const [id, u] of extra) partialBuy.set(id, (partialBuy.get(id) ?? 0) + u);
      if (extra.size > 0) progressed = true;
    }
    if (!progressed) return null;
  }
  return null;
}

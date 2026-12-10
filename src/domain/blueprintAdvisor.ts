import type { GameData } from "../api/types";
import type { Books } from "./orderbook";
import { netSale } from "./fees";
import { itemSellPrice } from "./rating";
import { successesAtConfidence } from "./reverseRisk";
import { buyCost, costOfRuns, flattenRun, type Flat } from "./runCost";
import type { SalesData } from "./sales";
import { effectivePassRate, type SkillLevels } from "./skills";

/**
 * «What to do with the blueprints on my stock» (Склад → Блюпрінти). For every manufacture blueprint
 * on the stock: the most profitable split of the stack between selling it, building its item and
 * upgrading it (a reverse recipe that takes it as the relic — rigs III → IV, Gila → Chameleon…).
 *
 * Priced like the rating: owned blueprints are free, everything else is bought off the books
 * (flattenRun / costOfRuns), sell prices are fixed (itemSellPrice) after fees. Greedy: each step
 * gives the next unit (an upgrade: the next attempt's relics) to the action with the largest
 * extra profit per own unit; it stops when nothing pays. Upgrades count the expected yield; the
 * blueprints they make are worth what their own best split earns beyond the ones already owned.
 */

export interface AdvisorParams {
  data: GameData;
  books: Books;
  priceOverrides: Map<number, number>;
  levels: SkillLevels;
  stock: Map<number, number>;
  sales?: SalesData | null;
  saleFee: number;
  sellBasis: "real" | "ask";
}

export type AdvisorAction =
  | { kind: "sell"; units: number; revenue: number }
  | {
      kind: "build";
      productId: number;
      runs: number;
      units: number;
      revenue: number;
      cost: number;
      extrapolated: boolean;
    }
  | {
      kind: "upgrade";
      targetId: number;
      attempts: number;
      /** Own blueprints used. */
      consumed: number;
      /** Blueprints bought to complete the last attempt, and what they cost. */
      topUp: number;
      topUpCost: number;
      /** Datacores, components and jobs of the attempts (not the relics). */
      cost: number;
      /** Expected upgraded blueprints, and how many at least with 90% confidence. */
      expected: number;
      pessimistic: number;
      /** What the expected blueprints earn through their own best split. */
      value: number;
      /** That split (the actions it adds over the upgraded blueprints already owned). */
      plan: AdvisorAction[];
      extrapolated: boolean;
    };

export interface BlueprintAdvice {
  blueprintId: number;
  name: string;
  owned: number;
  productId: number;
  actions: AdvisorAction[];
  /** Own units nothing pays for. */
  kept: number;
  profit: number;
  /** Every owned blueprint sold; null without a sell price. */
  sellAllProfit: number | null;
}

/** Upgrades chain at most two steps in the data (Cargohold III → Ore Hold III → IV). */
const MAX_DEPTH = 2;
const EPS = 1e-9;

interface Upgrade {
  targetId: number;
  relicNum: number;
}

interface Allocation {
  actions: AdvisorAction[];
  kept: number;
  profit: number;
}

/** Manufacture blueprint → its product, and → the reverse recipes that take it as the relic. */
function advisorIndex(data: GameData): { productOf: Map<number, number>; upgradesOf: Map<number, Upgrade[]> } {
  const productOf = new Map<number, number>();
  for (const r of data.recipeByItemId.values()) {
    if (r.kind === "manufacture" && r.blueprintId !== 0) productOf.set(r.blueprintId, r.itemId);
  }
  const upgradesOf = new Map<number, Upgrade[]>();
  for (const r of data.recipeByItemId.values()) {
    if (r.kind !== "reverse") continue;
    for (const m of r.materials) {
      if (m.type !== "Relic" || !productOf.has(m.id)) continue;
      const list = upgradesOf.get(m.id) ?? [];
      list.push({ targetId: r.itemId, relicNum: m.quantity });
      upgradesOf.set(m.id, list);
    }
  }
  return { productOf, upgradesOf };
}

/**
 * Items whose prices drive the advice for these blueprints: each blueprint, its product, and every
 * upgrade target (chosen or not, down the chain) with its product — roots for chainItemIds.
 */
export function advisorRefreshRoots(data: GameData, blueprintIds: Iterable<number>): number[] {
  const { productOf, upgradesOf } = advisorIndex(data);
  const roots = new Set<number>();
  const visit = (bp: number, depth: number) => {
    if (roots.has(bp)) return;
    roots.add(bp);
    const product = productOf.get(bp);
    if (product != null) roots.add(product);
    if (depth < MAX_DEPTH) for (const u of upgradesOf.get(bp) ?? []) visit(u.targetId, depth + 1);
  };
  for (const bp of blueprintIds) visit(bp, 0);
  return [...roots];
}

export function adviseBlueprints(p: AdvisorParams): BlueprintAdvice[] {
  const { data, books, priceOverrides, levels, stock, sales, saleFee, sellBasis } = p;

  const { productOf, upgradesOf } = advisorIndex(data);

  const netPrice = (itemId: number): number | null => {
    const s = itemSellPrice(itemId, { books, priceOverrides, sales, sellBasis });
    return s ? netSale(s.price, saleFee) : null;
  };
  const flats = new Map<string, Flat>();
  const flat = (rootId: number, free: number): Flat => {
    const key = `${rootId}:${free}`;
    let f = flats.get(key);
    if (!f) flats.set(key, (f = flattenRun(data, books, priceOverrides, levels, rootId, new Set([free]))));
    return f;
  };
  const owned = (id: number) => stock.get(id) ?? 0;

  const memo = new Map<string, Allocation>();
  /** Profit of `n` more upgraded blueprints `id`, beyond the ones on the stock. */
  const extraValue = (id: number, n: number, depth: number): number =>
    n <= EPS ? 0 : allocate(id, owned(id) + n, depth).profit - allocate(id, owned(id), depth).profit;

  function allocate(bp: number, n: number, depth: number): Allocation {
    const key = `${bp}:${depth}:${n.toFixed(6)}`;
    const cached = memo.get(key);
    if (cached) return cached;

    const productId = productOf.get(bp)!;
    const product = data.recipeByItemId.get(productId)!;
    const sellNet = netPrice(bp);
    const productNet = netPrice(productId);
    const buildFlat = flat(productId, bp);

    let remaining = Math.floor(n + EPS);
    const frac = Math.max(0, n - remaining);
    let profit = 0;
    let sold = 0;
    let runs = 0;
    let buildCost = 0;
    let buildExtrapolated = false;
    let buildBlocked = productNet == null;
    const ups = (depth < MAX_DEPTH ? (upgradesOf.get(bp) ?? []) : []).map((u) => {
      const recipe = data.recipeByItemId.get(u.targetId)!;
      const pass = effectivePassRate(recipe, levels, data.skillByName);
      return {
        ...u,
        pass,
        perAttempt: pass * recipe.outputNumber,
        flat: flat(u.targetId, bp),
        attempts: 0,
        consumed: 0,
        topUp: 0,
        topUpCost: 0,
        cost: 0,
        extrapolated: false,
        blocked: pass <= 0,
      };
    });

    // The next build run: its extra profit, or null when the market cannot supply it.
    const nextBuild = () => {
      if (buildBlocked) return null;
      const c = costOfRuns(buildFlat, books, priceOverrides, runs + 1);
      if (!Number.isFinite(c.cost)) {
        buildBlocked = true;
        return null;
      }
      return { gain: product.outputNumber * productNet! - (c.cost - buildCost), cost: c.cost, ext: c.extrapolated };
    };

    while (remaining > 0) {
      let best: { perUnit: number; apply: () => void } | null = null;
      const consider = (perUnit: number, apply: () => void) => {
        if (perUnit > EPS && (!best || perUnit > best.perUnit)) best = { perUnit, apply };
      };
      if (sellNet != null)
        consider(sellNet, () => {
          sold++;
          remaining--;
          profit += sellNet;
        });
      const b = nextBuild();
      if (b)
        consider(b.gain, () => {
          runs++;
          remaining--;
          profit += b.gain;
          buildCost = b.cost;
          buildExtrapolated ||= b.ext;
        });
      for (const u of ups) {
        if (u.blocked) continue;
        const take = Math.min(u.relicNum, remaining);
        const top = u.relicNum - take;
        if (top > 0 && u.topUp > 0) continue; // one top-up only
        let topCost = 0;
        if (top > 0) {
          const q = buyCost(books, priceOverrides, bp, top);
          if (!q.known) continue;
          topCost = q.cost;
        }
        const c = costOfRuns(u.flat, books, priceOverrides, (u.attempts + 1) * u.pass);
        if (!Number.isFinite(c.cost)) {
          u.blocked = true;
          continue;
        }
        const dv =
          extraValue(u.targetId, (u.attempts + 1) * u.perAttempt, depth + 1) -
          extraValue(u.targetId, u.attempts * u.perAttempt, depth + 1);
        const gain = dv - (c.cost - u.cost) - topCost;
        consider(gain / take, () => {
          u.attempts++;
          u.consumed += take;
          u.topUp += top;
          u.topUpCost += topCost;
          u.cost = c.cost;
          u.extrapolated ||= c.extrapolated;
          remaining -= take;
          profit += gain;
        });
      }
      const chosen = best as { perUnit: number; apply: () => void } | null;
      if (!chosen) break;
      chosen.apply();
    }

    // A fractional expected blueprint (from an upgrade below) earns its share of the next unit,
    // shown as a fractional sale or build run.
    if (frac > EPS) {
      const b = nextBuild();
      if (b && b.gain > EPS && b.gain >= (sellNet ?? 0)) {
        runs += frac;
        profit += frac * b.gain;
        buildCost += frac * (b.cost - buildCost);
        buildExtrapolated ||= b.ext;
      } else if (sellNet != null && sellNet > EPS) {
        sold += frac;
        profit += frac * sellNet;
      }
    }

    const actions: AdvisorAction[] = [];
    if (sold > 0) actions.push({ kind: "sell", units: sold, revenue: sold * sellNet! });
    if (runs > 0)
      actions.push({
        kind: "build",
        productId,
        runs,
        units: runs * product.outputNumber,
        revenue: runs * product.outputNumber * productNet!,
        cost: buildCost,
        extrapolated: buildExtrapolated,
      });
    for (const u of ups) {
      if (u.attempts === 0) continue;
      const expected = u.attempts * u.perAttempt;
      const base = owned(u.targetId);
      actions.push({
        kind: "upgrade",
        targetId: u.targetId,
        attempts: u.attempts,
        consumed: u.consumed,
        topUp: u.topUp,
        topUpCost: u.topUpCost,
        cost: u.cost,
        expected,
        pessimistic: successesAtConfidence(u.attempts, u.pass) * (u.perAttempt / u.pass),
        value: extraValue(u.targetId, expected, depth + 1),
        plan: diffActions(
          allocate(u.targetId, base + expected, depth + 1).actions,
          allocate(u.targetId, base, depth + 1).actions,
        ),
        extrapolated: u.extrapolated,
      });
    }
    const result = { actions, kept: remaining, profit };
    memo.set(key, result);
    return result;
  }

  const rows: BlueprintAdvice[] = [];
  for (const [bp, qty] of stock) {
    if (qty <= 0 || !productOf.has(bp)) continue;
    const a = allocate(bp, qty, 0);
    const sellNet = netPrice(bp);
    rows.push({
      blueprintId: bp,
      name: data.nameByItemId?.get(bp) ?? `#${bp}`,
      owned: qty,
      productId: productOf.get(bp)!,
      actions: a.actions,
      kept: a.kept,
      profit: a.profit,
      sellAllProfit: sellNet == null ? null : qty * sellNet,
    });
  }
  return rows.sort((x, y) => y.profit - x.profit);
}

/** The actions `after` adds over `before` (same kind and target), dropping those that did not grow. */
function diffActions(after: AdvisorAction[], before: AdvisorAction[]): AdvisorAction[] {
  const out: AdvisorAction[] = [];
  for (const a of after) {
    const b = before.find(
      (x) => x.kind === a.kind && (a.kind !== "upgrade" || (x.kind === "upgrade" && x.targetId === a.targetId)),
    );
    if (!b) {
      out.push(a);
      continue;
    }
    if (a.kind === "sell" && b.kind === "sell" && a.units > b.units)
      out.push({ ...a, units: a.units - b.units, revenue: a.revenue - b.revenue });
    else if (a.kind === "build" && b.kind === "build" && a.runs > b.runs)
      out.push({
        ...a,
        runs: a.runs - b.runs,
        units: a.units - b.units,
        revenue: a.revenue - b.revenue,
        cost: a.cost - b.cost,
      });
    else if (a.kind === "upgrade" && b.kind === "upgrade" && a.attempts > b.attempts)
      out.push({
        ...a,
        attempts: a.attempts - b.attempts,
        consumed: a.consumed - b.consumed,
        topUp: a.topUp - b.topUp,
        topUpCost: a.topUpCost - b.topUpCost,
        cost: a.cost - b.cost,
        expected: a.expected - b.expected,
        value: a.value - b.value,
      });
  }
  return out;
}

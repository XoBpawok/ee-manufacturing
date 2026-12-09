import { computeCalculation, type BuildNode, type CalcParams } from "./tree";
import { byFillOrder, type Books } from "./orderbook";

/**
 * "Up to where does crafting pay off?"
 *
 * Every extra run buys its materials deeper in the order books, so it costs the same or more
 * than the previous one. A run is worth doing while what it costs (cost(k) − cost(k−1)) is no
 * more than what its output sells for after fees. The limit is the last such run; for every
 * bought item we then report the dearest order it takes ("buy up to this price") and the
 * next pricier order (where buying more stops paying off).
 */

export interface IngredientLimit {
  itemId: number;
  name: string;
  iconUrl?: string;
  isBlueprint: boolean;
  /** Units to buy for the profitable runs. */
  quantity: number;
  /** Average price over those units. */
  avgPrice: number;
  /** Dearest order taken: buy up to this price per unit. */
  maxPrice: number;
  /** Price of the next pricier order beyond the limit (null = none loaded / fixed price). */
  nextPrice: number | null;
}

export type ProfitLimitStatus =
  /** Profitable up to `runs` runs. */
  | "ok"
  /** Still profitable at the search cap: the limit is at least `runs`. */
  | "capped"
  /** Even the first run loses money (or cannot be completed). */
  | "none";

export interface CurvePoint {
  runs: number;
  qty: number;
  /** Net sale of qty units minus the craft cost of that many runs. */
  profit: number;
}

export interface ProfitLimit {
  status: ProfitLimitStatus;
  /** Profitable runs (0 when status is "none"). */
  runs: number;
  /** Units those runs make (runs × output per run). */
  qty: number;
  /** Total craft cost of those runs. */
  cost: number;
  /** Net sale of qty units minus cost. */
  profit: number;
  /** Total production time of those runs, seconds (0 when none). */
  time: number;
  /** Cost per unit of the first run (the cheapest one). */
  firstUnitCost: number | null;
  /** Cost per unit of the last profitable run. */
  lastUnitCost: number | null;
  /** Cost per unit of the next run (the first losing one); null = it cannot be completed. */
  nextUnitCost: number | null;
  /** Net sale price per unit (after fees). */
  netSellPrice: number;
  ingredients: IngredientLimit[];
  /** Profit at the probed run counts (uneven: doubling + bisection), sorted by runs. */
  curve: CurvePoint[];
  /** Items whose deeper order pages would change the answer: load them and recompute. */
  needsMore: Set<number>;
}

export interface ProfitLimitParams extends Omit<CalcParams, "desiredQty"> {
  /** Sale price per unit after fees. */
  netSellPrice: number;
  /** Search cap on runs. */
  maxRuns?: number;
  /** Extra evenly spaced probes for the profit chart (default 24; 0 = just the search). */
  curveSamples?: number;
}

const DEFAULT_MAX_RUNS = 100_000;
/** Up to this many runs every count is probed (run costs saw, so bisection alone can miss a loss). */
const EXHAUSTIVE_RUNS = 64;
/** Evenly spaced extra probes for the profit chart. */
const CURVE_SAMPLES = 24;

interface Probe {
  cost: number;
  feasible: boolean;
  time: number;
  tree: BuildNode;
  needsMore: Set<number>;
}

export function findProfitLimit(params: ProfitLimitParams): ProfitLimit | null {
  const { netSellPrice, maxRuns = DEFAULT_MAX_RUNS, curveSamples = CURVE_SAMPLES, ...calc } = params;
  const recipe = calc.data.recipeByItemId.get(calc.rootItemId);
  if (!recipe || !(netSellPrice > 0)) return null;
  const out = recipe.outputNumber;
  const runIncome = netSellPrice * out;

  const probes = new Map<number, Probe>();
  const probe = (k: number): Probe => {
    let p = probes.get(k);
    if (!p) {
      const r = computeCalculation({ ...calc, desiredQty: k * out });
      const needsMore = new Set(r.needsMore);
      needsMore.delete(calc.rootItemId); // the finished item's depth does not matter here
      p = {
        cost: r.summary.grandTotal,
        feasible: r.summary.feasible,
        time: r.summary.totalTime,
        tree: r.tree,
        needsMore,
      };
      probes.set(k, p);
    }
    return p;
  };
  const runCost = (k: number): number | null => {
    const cur = probe(k);
    if (!cur.feasible) return null;
    if (k === 1) return cur.cost;
    const prev = probe(k - 1);
    return prev.feasible ? cur.cost - prev.cost : null;
  };
  // Float noise: a run that costs exactly its income still counts as break-even, not a loss.
  const pays = (k: number): boolean => {
    const c = runCost(k);
    return c != null && c <= runIncome * (1 + 1e-9);
  };

  const curve = (): CurvePoint[] =>
    [...probes.entries()]
      .filter(([, p]) => p.feasible)
      .sort((a, b) => a[0] - b[0])
      .map(([k, p]) => ({ runs: k, qty: k * out, profit: runIncome * k - p.cost }));

  const needsMore = new Set<number>();
  const losing = (k: number) => probe(k).needsMore.forEach((id) => needsMore.add(id));

  if (!pays(1)) {
    losing(1);
    const c = runCost(1);
    return {
      status: "none",
      runs: 0,
      qty: 0,
      cost: 0,
      profit: 0,
      time: 0,
      firstUnitCost: c != null ? c / out : null,
      lastUnitCost: null,
      nextUnitCost: c != null ? c / out : null,
      netSellPrice,
      ingredients: [],
      curve: curve().filter((c) => c.runs === 1),
      needsMore,
    };
  }

  // Double until a run loses money (or the cap), then bisect: run costs mostly grow (see below).
  let lo = 1;
  let hi = 2;
  while (hi <= maxRuns && pays(hi)) {
    lo = hi;
    hi *= 2;
  }
  const capped = hi > maxRuns;
  if (capped) {
    hi = maxRuns + 1;
    if (pays(maxRuns)) lo = maxRuns;
  }
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (pays(mid)) lo = mid;
    else hi = mid;
  }
  if (!capped || lo < maxRuns) losing(lo + 1);

  // Even samples for the chart, up to half past the limit so the loss side shows too.
  const span = capped ? lo : Math.max(lo + 1, Math.ceil(lo * 1.5));
  for (let i = 1; i <= curveSamples; i++) probe(Math.max(1, Math.round((i * span) / curveSamples)));

  // Run costs are not monotone after all: reverse attempts round per run («пилка»), so a paying run
  // can follow a losing one and the search may land past a loss. The limit is the run count with the
  // largest total profit (ties: more runs), then extended over runs that still pay.
  if (lo <= EXHAUSTIVE_RUNS) for (let k = 2; k < lo; k++) probe(k);
  const total = (k: number) => runIncome * k - probe(k).cost;
  const eps = Math.abs(runIncome) * 1e-9;
  let runs = lo;
  for (const [k, p] of probes) {
    if (!p.feasible) continue;
    const d = total(k) - total(runs);
    if (d > eps || (d >= -eps && k > runs)) runs = k;
  }
  for (let step = 0; step < EXHAUSTIVE_RUNS && runs < maxRuns && pays(runs + 1); step++) runs++;

  const best = probe(runs);
  const atCap = capped && runs >= maxRuns;
  const next = atCap ? null : runCost(runs + 1);
  return {
    status: atCap ? "capped" : "ok",
    runs,
    qty: runs * out,
    cost: best.cost,
    profit: total(runs),
    time: best.time,
    firstUnitCost: runCost(1)! / out,
    lastUnitCost: runCost(runs)! / out,
    nextUnitCost: next != null ? next / out : null,
    netSellPrice,
    ingredients: ingredientLimits(best.tree, calc.books, calc.priceOverrides),
    curve: curve(),
    needsMore,
  };
}

/** Bought items of a tree (blueprints included), with the dearest order each one takes. */
export function ingredientLimits(root: BuildNode, books: Books, overrides: Map<number, number>): IngredientLimit[] {
  const byId = new Map<number, IngredientLimit>();
  const add = (n: BuildNode, quantity: number): void => {
    const acc = byId.get(n.itemId);
    if (acc) acc.quantity += quantity;
    else
      byId.set(n.itemId, {
        itemId: n.itemId,
        name: n.name,
        iconUrl: n.iconUrl,
        isBlueprint: n.isBlueprint,
        quantity,
        avgPrice: n.unitPrice,
        maxPrice: n.unitPrice,
        nextPrice: null,
      });
  };
  const walk = (n: BuildNode): void => {
    if (n.mode === "build") {
      // Market short: only the bought part counts (the rest is crafted below).
      if (n.partialBuyQty > 0) add(n, n.partialBuyQty);
      n.children.forEach(walk);
      return;
    }
    add(n, n.quantity);
  };
  walk(root);

  for (const ing of byId.values()) {
    if (overrides.has(ing.itemId)) continue; // fixed price, any quantity
    const orders = [...(books.get(ing.itemId)?.orders ?? [])].sort(byFillOrder);
    let left = ing.quantity;
    for (let i = 0; i < orders.length && left > 1e-9; i++) {
      // max, not last: a "corp only" order is bought first whatever its price
      ing.maxPrice = i === 0 ? orders[i].price : Math.max(ing.maxPrice, orders[i].price);
      left -= orders[i].remaining;
    }
    ing.nextPrice = orders.find((o) => o.price > ing.maxPrice)?.price ?? null;
  }
  return [...byId.values()].sort((a, b) => b.avgPrice * b.quantity - a.avgPrice * a.quantity);
}

// @ts-nocheck — loads the domain modules of whatever tree --root points at (another git ref
// may have other signatures), so it is typed loosely on purpose.
/**
 * One side of the whole-catalog calculation scan (see scripts/scan-calc.mjs): runs the
 * calculator, the rating and «Вигідно до» for every recipe item with the code under --root
 * and the data in --data, and writes the results as JSON to --out.
 *
 *   npx vite-node scripts/scan-calc/run.ts -- --root . --data public/data --out scan.json
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const args = process.argv.slice(2);
const arg = (name: string, def?: string): string => {
  const i = args.indexOf(`--${name}`);
  if (i >= 0 && args[i + 1] != null) return args[i + 1];
  if (def == null) throw new Error(`missing --${name}`);
  return def;
};
const root = resolve(arg("root", "."));
const dataDir = resolve(arg("data", "public/data"));
const out = resolve(arg("out"));
const qtys = arg("qty", "1,2,3,5,10").split(",").map(Number);
const marginalRuns = Number(arg("runs", "12"));
const only = arg("items", "").split(",").filter(Boolean).map(Number);

const load = (name: string) => JSON.parse(readFileSync(`${dataDir}/${name}`, "utf8"));
const mod = (p: string) => import(`${root}/src/${p}`);

const { normalizeGameData } = await mod("api/normalize.ts");
const { parseSnapshot } = await mod("api/orderbook.ts");
const { computeCalculation, MAX_PASSES } = await mod("domain/tree.ts");
const rating = await mod("domain/rating.ts").catch(() => null);
const ratingLimit = await mod("domain/ratingLimit.ts").catch(() => null);

const data = normalizeGameData({
  blueprints: load("blueprints.json"),
  reRecipes: load("re-recipes.json"),
  skills: load("skills.json"),
  names: load("names.en.json"),
  items: load("items.json"),
  // Reverse skills (success rate, time); older refs ignore the key.
  ...(existsSync(`${dataDir}/re-skills.json`) && { reSkills: load("re-skills.json") }),
});
const snapshot = parseSnapshot(load("orderbook.json"));
const books = snapshot.books;
const levels = new Map(); // empty = every skill at max
const overrides = new Map();
const asOf = Date.parse(snapshot.fetchedAt) || Date.now();

const calc = (itemId: number, desiredQty: number) => {
  const r = computeCalculation({
    data,
    rootItemId: itemId,
    desiredQty,
    levels,
    materialEfficiency: null,
    books,
    priceOverrides: overrides,
    auto: true,
    manualBuildSet: new Set(),
  });
  return {
    feasible: r.summary.feasible,
    total: r.summary.grandTotal,
    unpriced: (r.summary.unpricedItems ?? []).map((u) => u.itemId).sort((a, b) => a - b),
    passes: r.passes ?? null,
    converged: r.converged ?? null,
  };
};

const ids = only.length ? only : [...data.recipeByItemId.keys()].sort((a, b) => a - b);
const started = Date.now();

// Rating rows (no fees, max skills) and «Вигідно до» for each.
const ratingRows = new Map();
if (rating?.rankCraftProfits) {
  for (const row of rating.rankCraftProfits({ data, books, priceOverrides: overrides, levels, asOf })) {
    const lim = ratingLimit?.profitableRuns
      ? ratingLimit.profitableRuns({
          data,
          books,
          priceOverrides: overrides,
          levels,
          itemId: row.itemId,
          netSellPrice: row.netSellPrice ?? row.sellPrice,
        })
      : null;
    ratingRows.set(row.itemId, {
      sell: row.sellPrice,
      cost: row.craftCost,
      profit: row.profit,
      runs: lim ? (lim.capped ? -lim.runs : lim.runs) : null, // negative = capped (≥)
      approx: lim?.approximate ?? null,
    });
  }
}

const items = {};
let n = 0;
for (const id of ids) {
  const recipe = data.recipeByItemId.get(id);
  const out = recipe.outputNumber;
  const byQty = {};
  for (const q of qtys) byQty[q] = calc(id, q);
  // Total cost of k runs, k = 1..marginalRuns (for monotonicity of run costs).
  const runTotals = [];
  for (let k = 1; k <= marginalRuns; k++) {
    const r = calc(id, k * out);
    runTotals.push(r.feasible ? r.total : null);
  }
  items[id] = { name: recipe.name, out, byQty, runTotals, rating: ratingRows.get(id) ?? null };
  if (++n % 500 === 0) process.stderr.write(`  ${n}/${ids.length}\n`);
}

writeFileSync(
  out,
  JSON.stringify({
    root,
    maxPasses: MAX_PASSES ?? 8,
    fetchedAt: snapshot.fetchedAt,
    qtys,
    marginalRuns,
    ms: Date.now() - started,
    items,
  }),
);
process.stderr.write(`  ${ids.length} items in ${((Date.now() - started) / 1000).toFixed(1)} s → ${out}\n`);

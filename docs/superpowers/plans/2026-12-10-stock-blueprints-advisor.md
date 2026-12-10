# Stock Blueprints Advisor Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A «Блюпрінти» tab on the «Склад» page that, for every blueprint type in the enabled stocks, finds the most
profitable split of the stack between selling it, building the item and upgrading it (reverse with the blueprint as
relic), priced the way the rating prices things, with a link into the calculator.

**Architecture:** Pure domain module `src/domain/blueprintAdvisor.ts` (greedy marginal allocation over
`flattenRun`/`costOfRuns`), small extensions to `runCost.ts`, `reverseRisk.ts`, `rating.ts` (shared sell-price
helper) and the calculator's URL params; one new React component for the tab.

**Tech Stack:** Vite + React + TypeScript, Ant Design, vitest, react-i18next (12 locale files, every key in all).

**Spec:** `docs/superpowers/specs/2026-12-10-stock-blueprints-advisor-design.md`

## Global Constraints

- Owned blueprints cost 0 ISK; every other input (raws, datacores, components, jobs, topped-up blueprints) is bought
  off the books like the rating — stock items other than blueprints are **not** taken from the stock.
- Top-up: buy blueprints from the market **only to complete one attempt** (the last, partial one; also the first
  when the stack is smaller than `relic_num`). Never buy for resale.
- Upgrade value = **expected** yield (attempts × effective pass rate × `outputNumber`); pessimistic «90%: щонайменше
  M шт.» is display only.
- Sell price = override ?? (sellBasis `real` → `realSellPrice(lowestAsk, sales.real)`, else `lowestAsk`); the basis is
  the rating's stored setting (`loadSellBasis`, key `ec-manufacturing:ratingSellBasis:v1`). Fixed price, no demand
  depth. Fees: `netSale(price, feeFraction)` from `useSaleFees`.
- Books: `usePickedBooks` + `useCorpBooks` (as RatingPage); data: `useFacilityData`; skills: `useSkillProfile`;
  overrides only with «Ручні ціни» on.
- Stock source: the sum of **enabled** stocks (`useMyStock().stock`), regardless of the header «Мій склад» switch.
- Chain rule: when both T and its upgrade U are owned, U's row uses U's own stack; T's upgrade continues U's stack
  from where U's row stopped (no double counting).
- UI copy Ukrainian in `uk.ts`; add keys to all 12 locale files (English text in non-uk ones is acceptable, as other
  features did). UI says «склад», never «станція»/«група».
- `npm run format` (Prettier, width 120); no Co-Authored-By / Claude attribution in commits.
- Update CLAUDE.md (new section, Ukrainian) in the final task.

## Review Focus

1. A stack smaller than `relic_num` (e.g. 7 of 10) — upgrade offered with top-up 3 if it pays, never a top-up bigger
   than one attempt. → Task 3 test `tops up only to complete one attempt`.
2. A blueprint with no sell orders and a product with no sell orders — no NaN/Infinity in totals; units left as
   «лишити». → Task 3 test `keeps units nothing pays for`.
3. A product whose raws run out on the books (`costOfRuns` → Infinity) — build stops there, never shown as profit.
   → Task 3 test `build stops when the market runs out`.
4. T and U both on the stock — T's upgrade value counts only U beyond U's own stack. → Task 3 test `chain does not
   double count owned U`.
5. Stock items that are not manufacture blueprints (minerals, items) — not listed. → Task 3 test
   `lists only manufacture blueprints`.

---

### Task 1: Cost helpers — free items in `flattenRun`, binomial lower bound

**Files:**
- Modify: `src/domain/runCost.ts` (`flattenRun`)
- Modify: `src/domain/reverseRisk.ts`
- Test: `src/domain/runCost.test.ts` (create if missing), `src/domain/reverseRisk.test.ts`

**Interfaces:**
- Produces: `flattenRun(data, books, overrides, levels, rootId, free?: ReadonlySet<number>): Flat` — items in `free`
  are neither bought nor crafted anywhere in the chain (material or blueprint), cost 0. Existing callers unchanged.
- Produces: `successesAtConfidence(attempts: number, passRate: number, confidence = PESSIMISTIC_CONFIDENCE): number`
  — largest M with P(Binomial(attempts, passRate) ≥ M) ≥ confidence; `attempts` is floored.

- [ ] **Step 1: Write failing tests**
  - `flattenRun skips a free blueprint`: manufacture recipe with blueprint B on the books at 100; without `free`,
    `flat.buys.get(B) === 1`; with `free = new Set([B])`, `flat.buys.has(B) === false`.
  - `flattenRun skips a free relic`: reverse recipe whose material R (`type "Relic"`, qty 10) also has a reverse
    recipe; with `free = {R}` neither `buys.has(R)` nor R's own materials appear.
  - `successesAtConfidence`: `(10, 1) → 10`, `(10, 0) → 0`, `(0, 0.4) → 0`, `(10, 0.4) → 2`
    (P(X≥2)=0.954, P(X≥3)=0.833), `(1, 0.4) → 0`.
- [ ] **Step 2: Run `npx vitest run src/domain/runCost.test.ts src/domain/reverseRisk.test.ts` — FAIL.**
- [ ] **Step 3: Implement** (in `visit`, `free.has(id)` short-circuits before both the buy and the recurse branches,
  for materials and the manufacture blueprint; `successesAtConfidence` sums binomial pmf in logs from the top).
- [ ] **Step 4: Run the same command — PASS; `npm test` all green.**
- [ ] **Step 5: Commit** `feat(runCost): free items in flattenRun; binomial lower bound for reverse`.

### Task 2: Shared sell price helper

**Files:**
- Modify: `src/domain/rating.ts` (extract from `rankCraftProfits`)
- Test: `src/domain/rating.test.ts`

**Interfaces:**
- Produces: `itemSellPrice(itemId, p: { books: Books; priceOverrides: Map<number, number>; sales?: SalesData | null;
  sellBasis?: "real" | "ask" }): { price: number; market: number | undefined; basis: "real" | "ask-fallback" | null;
  isOverride: boolean } | null` — null when no override and no sell order. `rankCraftProfits` uses it (behaviour
  unchanged; existing rating tests stay green).

- [ ] **Step 1: Test** `itemSellPrice`: override wins (`isOverride true`); `real` basis with vwap 80 and ask 100 → 80
  `basis "real"`; no deals → ask, `"ask-fallback"`; `ask` basis → ask, basis null; no orders, no override → null.
- [ ] **Step 2: Run `npx vitest run src/domain/rating.test.ts` — FAIL.**
- [ ] **Step 3: Implement and switch `rankCraftProfits` to it.**
- [ ] **Step 4: `npm test` PASS; `node scripts/scan-calc.mjs --check` shows no new invariant breaks.**
- [ ] **Step 5: Commit** `refactor(rating): shared itemSellPrice`.

### Task 3: Advisor domain — `src/domain/blueprintAdvisor.ts`

**Files:**
- Create: `src/domain/blueprintAdvisor.ts`, `src/domain/blueprintAdvisor.test.ts`

**Interfaces:**
- Consumes: `flattenRun(…, free)`, `costOfRuns`, `successesAtConfidence`, `itemSellPrice`, `netSale`,
  `effectivePassRate`.
- Produces:

```ts
export interface AdvisorParams {
  data: GameData; books: Books; priceOverrides: Map<number, number>; levels: SkillLevels;
  stock: Map<number, number>; sales?: SalesData | null; saleFee: number; sellBasis: "real" | "ask";
}
export type AdvisorAction =
  | { kind: "sell"; units: number; revenue: number }                       // revenue net of fees
  | { kind: "build"; productId: number; runs: number; units: number;       // units = runs × outputNumber
      revenue: number; cost: number; extrapolated: boolean }
  | { kind: "upgrade"; targetId: number; attempts: number; consumed: number; // consumed = own units used
      topUp: number; topUpCost: number; cost: number;                        // cost = inputs + jobs (no relic)
      expected: number; pessimistic: number; value: number;                  // value of the expected U downstream
      plan: AdvisorAction[]; extrapolated: boolean };                        // what U's expected units go to
export interface BlueprintAdvice {
  blueprintId: number; name: string; owned: number; productId: number;
  actions: AdvisorAction[]; kept: number;           // owned units no action pays for
  profit: number;                                   // Σ action gains (sell revenue; build revenue − cost; upgrade value − cost − topUpCost)
  sellAllProfit: number | null;                     // owned × net sell price of the blueprint; null without a price
}
export function adviseBlueprints(p: AdvisorParams): BlueprintAdvice[]   // sorted by profit desc
```

**Algorithm** (the signature does not determine it):
- Index once: `bpToProduct` = manufacture recipes' `blueprintId → itemId`; `upgradesOf` = reverse recipes whose
  `Relic` material id is a manufacture blueprint T → list of `{ targetId: recipe.itemId, relicNum: material.quantity }`.
  Rows: stock entries with qty > 0 whose id is in `bpToProduct`.
- `allocate(X, n, depth)` → `{ actions, kept, profit }`, greedy over n units of blueprint X (n may be fractional:
  allocate ⌊n⌋, then add `frac × best positive per-unit gain` as profit only). Each step evaluates:
  - sell 1: `netSale(sellPrice(X))` (absent without a price);
  - build 1 run: `output × netSale(sellPrice(product)) − (cost(b+1) − cost(b))`, `cost(k) = costOfRuns(flattenRun(…,
    product, free={X}), k)`; Infinity → build unavailable from then on;
  - upgrade 1 attempt per target (only when depth < 2): uses `r = relicNum` units, or all remaining units plus a
    top-up of `r − remaining` when `remaining < r` and no top-up was used yet for this target (top-up cost = buying
    that many X off the books via `buyCost`; unavailable if unknown). Attempt cost a → `costOfRuns(flattenRun(…,
    targetId, free={X}), a × pass)` (the flat is per success; pass = `effectivePassRate` × `outputNumber`). Gain =
    `V(U, base + (a+1)·y) − V(U, base + a·y) − Δcost − topUpCost`, `y` = pass × output, `base` = owned U,
    `V(U, m) = allocate(U, m, depth+1).profit − allocate(U, base, depth+1).profit` (memoise by `U:m.toFixed(6)`).
  - Compare per own unit consumed (upgrade gain ÷ units taken from the pool); take the best if > 0, else stop
    (the rest is `kept`). Merge consecutive steps of the same action into one `AdvisorAction`.
- Upgrade `plan` = `allocate(U, base + expected, depth+1)` actions minus those of `allocate(U, base, …)` (enough to
  list «→ крафт IV ×k» in the UI; exact diff format is the builder's call). `pessimistic = successesAtConfidence`.

- [ ] **Step 1: Write failing tests** (fixtures with `unlimitedBooks` / `order` from `testBooks.ts`; skills `new Map()`
  = max levels; `saleFee 0`, `sellBasis "ask"`):
  - `lists only manufacture blueprints`: stock has a mineral and a blueprint → one row.
  - `sells when building loses`: BP sells 100, product 50, raws 60 → `[{sell, units: N}]`, profit = 100·N.
  - `builds when building pays`: BP 10, product 500, raws 100 unlimited → all build, profit = 400·N.
  - `splits as the raw book deepens`: raw orders 1×100, 1×100, then 10×1000; product 500, BP 300 → 2 build, rest
    sell.
  - `build stops when the market runs out`: raws for 2 runs only, BP no sell orders → 2 build, `kept = N − 2`.
  - `keeps units nothing pays for`: no BP price, no product price → `actions []`, `kept = owned`, `profit 0`,
    `sellAllProfit null`.
  - `upgrades when the higher blueprint pays`: T ×10, relic 5, pass 0.4, U's product earns 10 000/run, inputs cheap →
    upgrade 2 attempts, `expected ≈ 0.8`, `pessimistic 0`.
  - `tops up only to complete one attempt`: T ×7, relic 10, T sells on the market at 1 → one upgrade attempt,
    `consumed 7`, `topUp 3`; T ×23 → `attempts 3`, `topUp 7`.
  - `chain does not double count owned U`: own T ×10 and U ×1 where U's product book holds 1 cheap-raw run then
    raws at a price that makes builds lose → U row builds 1; T's upgrade value uses only the losing runs (upgrade not
    chosen).
- [ ] **Step 2: Run `npx vitest run src/domain/blueprintAdvisor.test.ts` — FAIL.**
- [ ] **Step 3: Implement** per the algorithm above.
- [ ] **Step 4: Run — PASS. Also a quick perf check in the test file: 50 blueprint types × 100 units with real-size
  fixtures stays < 1 s (skip if fixtures are too heavy; then check in the browser in Task 5).**
- [ ] **Step 5: Commit** `feat(stock): blueprint advisor domain`.

### Task 4: Calculator takes `?qty=`

**Files:**
- Modify: `src/store/useCalculator.ts` (preselect block near «Preselect an item passed from the rating page»)

**Interfaces:**
- Produces: route `#/?item=<id>&qty=<n>` sets `desiredQty` initial state to `n` (integer ≥ 1); without it, 1 as now.

- [ ] **Step 1: Implement** (read `searchParams.get("qty")` in the `useState(1)` initialiser).
- [ ] **Step 2: `npm run typecheck` PASS; in the browser `#/?item=<Naglfar id>&qty=3` shows quantity 3.**
- [ ] **Step 3: Commit** `feat(calc): quantity from the URL`.

### Task 5: «Блюпрінти» tab on the stock page

**Files:**
- Create: `src/components/StockBlueprints.tsx`
- Modify: `src/pages/StockPage.tsx` (new tab after «Разом», `closable: false`, key `"blueprints"`)
- Modify: `src/i18n/locales/*.ts` (keys under `stock.blueprints.*`)
- Modify: `CLAUDE.md` (section «Порадник блюпрінтів» under «Наявне і мій склад»)

**Interfaces:**
- Consumes: `adviseBlueprints`, `BatchDays`, `refreshSomeBooks`, `chainItemIds`, hooks listed in Global Constraints,
  `loadBooksSnapshot`, `loadSales`.

- [ ] **Step 1: Build the component**: loads snapshot + sales (like RatingPage), computes `adviseBlueprints` in a
  `useMemo` keyed like RatingPage's (data, books, overridesKey, feeFraction, skillsKey, sellBasis, stock). Table
  columns: icon + blueprint name, «Є», «Порада» (e.g. «крафт 2 · продати 1», «апгрейд 3 спр. (+7 докупити) →
  ≈1.2 шт. (90%: ≥0)»), «Прибуток», «Якщо все продати», link `#/?item=<productId or targetId>&qty=<units>`
  («Відкрити в калькуляторі»). Expandable row: one line per action with units, revenue, costs, `≈` when
  `extrapolated`, and `BatchDays` for sold units (blueprint or product, `bestPerDay` + `bookSupply`). Sorted by
  profit. Note under the table when the header «Мій склад» switch is off: the calculator charges for blueprints
  until it is on. Empty state: «Немає блюпрінтів на складі» + hint to «Імпорт з гри».
- [ ] **Step 2: Button «Оновити ціни (N)»**: `refreshSomeBooks(chainItemIds(data, products ∪ upgrade targets ∪ owned
  blueprint ids))` with the rating's progress display.
- [ ] **Step 3: i18n keys in all 12 locales; `npm run typecheck && npm test && npm run build` PASS; `npm run format`.**
- [ ] **Step 4: Browser check** (`npm run dev`, light and dark theme): import a game export with a few blueprints
  (e.g. Naglfar Blueprint ×3, Warhead Rigor Catalyst III Blueprint ×23, Gila Blueprint ×1) into a stock, open the tab,
  check advice renders < 1 s, expand rows, follow a calculator link and see the quantity carried over.
- [ ] **Step 5: CLAUDE.md section** (what the tab does, the three actions, top-up rule, chain rule, rating-style
  pricing, display-only 90% figure, decision date 2026-12-10).
- [ ] **Step 6: Commit** `feat(stock): blueprints tab — what to do with owned blueprints`.

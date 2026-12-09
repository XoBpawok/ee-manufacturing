# Market Supply in Days Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show how many days the market needs to absorb what is already listed (rating column «Запас, дн») and how long the user's batch would take to sell (calculator range X–Y days).

**Architecture:** The orderbook response's `summary` (total volume / order count of all pages) is parsed into an optional `Book.supply`, carried through the snapshot/shared/IndexedDB format as `v`, and turned into days by pure functions in `domain/supply.ts`. The rating adds fields to `CraftProfit` and a column; the calculator adds a line to the sale-profit card and replaces the single-number days in `ProfitLimitCard`.

**Tech Stack:** Vite + React + TypeScript, Ant Design, vitest, react-i18next. Format with `npm run format`.

**Spec:** `docs/superpowers/specs/2026-12-09-market-supply-days-design.md`

## Global Constraints

- Supply = player units only: `units = summary.volume − (summary.npc_volume ?? 0)`, `orders = summary.order_count − summary.npc_orders`; `summary.unlimited_orders > 0` → supply unlimited → metric «—».
- Prices from `summary` are still never used — only volume/count.
- `perDay` is the rating's existing demand: `CraftProfit.salesPerDay` / calculator `finishedSalesPerDay` (larger of order estimate and tracked 7 d).
- Colour: days ≤ 3 green (`success`), ≥ 30 red (`danger`), otherwise default.
- The column is display-only: no filter, no effect on `profitPerDay` or sorting defaults.
- Old snapshots / shared books / IndexedDB books without `v` must still decode.
- i18n: every key in all 12 locales `src/i18n/locales/{de,en,es,fr,it,ja,ko,pl,pt,tr,uk,zh}.ts`.
- «Дешеві ордери» and the 🛒 popover are unchanged.

## Review Focus

- `summary` missing (`source:"stored"`, old API copy) → fall back to Σ page-1 player `remaining`, shown with «≥» when `hasMore`.
- `summary` older than the live page and smaller than what page 1 already shows → use the larger of the two.
- Corp pseudo-orders (`SellOrder.corp`) and NPC orders must never count as supply.
- `perDay` null or 0 → «—», never `Infinity`/`NaN` in the UI or in sorting.
- A book that round-trips through `encodeBook`/`decodeBook` keeps its supply (calculator books go to IndexedDB and Supabase).

---

### Task 1: Supply type and pure day maths

**Files:**
- Modify: `src/domain/orderbook.ts` (add `Supply`, `Book.supply?`)
- Create: `src/domain/supply.ts`
- Test: `src/domain/supply.test.ts`

**Interfaces:**
- Produces (in `domain/orderbook.ts`):
  `export interface Supply { units: number; orders: number; at?: number /* ms */; unlimited?: boolean }`;
  `Book.supply?: Supply` — total of all pages per echoes.mobi summary.
- Produces (in `domain/supply.ts`):
  - `export interface SupplyInfo { units: number; orders: number; atLeast: boolean; unlimited: boolean; at?: number }`
  - `bookSupply(book: Book | undefined): SupplyInfo | null` — null for missing book. Player units on loaded orders (skip `npc`, `corp`, infinite `remaining`) = `visible`; any NPC/infinite order → `unlimited: true`. With `book.supply`: `units = max(supply.units, visible)`, `orders = max(supply.orders, visible order count)`, `atLeast: false`, `unlimited` from either. Without: `units = visible`, `atLeast = book.hasMore`.
  - `supplyDays(s: SupplyInfo | null, perDay: number | null): number | null` — null when `s` null, `s.unlimited`, or `perDay` null/≤ 0; else `s.units / perDay`.
  - `batchDays(qty: number, s: SupplyInfo | null, perDay: number | null): { min: number; max: number } | null` — same nulls; `min = qty / perDay`, `max = (s.units + qty) / perDay`.
  - `formatDays(d: number): string` — moved verbatim from `ProfitLimitCard.tsx:28` (`d < 1 ? "1" : d < 10 ? d.toFixed(1) : String(Math.round(d))`).
  - `supplyTone(days: number | null): "success" | "danger" | undefined` — ≤ 3 success, ≥ 30 danger.

- [ ] **Step 1: Write failing tests** in `src/domain/supply.test.ts` (build books with `src/domain/testBooks.ts` helpers or literals):
  - `bookSupply` with `supply {units: 500, orders: 40}` and page orders totalling 30 → `{units: 500, orders: 40, atLeast: false, unlimited: false}`.
  - summary smaller than page (`supply.units 10`, page 30) → `units 30`.
  - no `supply`, page 30, `hasMore: true` → `{units: 30, atLeast: true}`; `hasMore: false` → `atLeast: false`.
  - a `corp: true` order of 100 and an `npc` order are not counted; the npc one sets `unlimited: true`.
  - `supply.unlimited: true` → `unlimited: true`.
  - `supplyDays({units: 100…}, 10)` → `10`; `perDay` `0` / `null` → `null`; unlimited → `null`; `units 0` → `0`.
  - `batchDays(5, {units: 100…}, 10)` → `{min: 0.5, max: 10.5}`; `perDay 0` → `null`.
  - `supplyTone(3)` → `"success"`, `supplyTone(30)` → `"danger"`, `supplyTone(10)` / `null` → `undefined`.
  - `formatDays(0.4)` → `"1"`, `formatDays(2.34)` → `"2.3"`, `formatDays(12.6)` → `"13"`.
- [ ] **Step 2:** `npx vitest run src/domain/supply.test.ts` → FAIL (module missing).
- [ ] **Step 3:** Implement the type and `supply.ts`; in `ProfitLimitCard.tsx` replace the local `formatDays` with the import.
- [ ] **Step 4:** `npx vitest run src/domain/supply.test.ts` → PASS; `npx tsc -b` → no errors.
- [ ] **Step 5:** `npm run format`, commit `feat(supply): supply type and days-to-sell maths`.

### Task 2: Parse and carry supply (API, snapshot, CI script)

**Files:**
- Modify: `src/api/orderbook.ts` (`RawResponse.summary`, `OrderBookPage.supply?`, `parseOrderBook`, `mergePages`, `RawBook.v?`, `decodeBook`, `encodeBook`)
- Modify: `scripts/fetch-orderbook.mjs:143` (write `v`) and its format comment at line 9
- Test: `src/api/orderbook.test.ts` (create if missing)

**Interfaces:**
- Consumes: `Supply` (Task 1).
- Produces: `OrderBookPage.supply?: Supply`; `mergePages(pages)` returns `supply: pages[0]?.supply` (omit key when undefined); `RawBook.v?: [units: number, orders: number, atS: number]` with `units −1` = unlimited, `atS −1` = unknown. Shared books (`api/sharedBooks.ts`) and IndexedDB already go through `encodeBook`/`decodeBook` — no change there; the Supabase guard only limits `o` length and total size.

- [ ] **Step 1: Write failing tests:**
  - `parseOrderBook` with `summary {swept_at: "2026-12-09T19:04:08+00:00", order_count: 202, volume: 184057, unlimited_orders: 0, npc_orders: 0, npc_volume: null}` → `supply {units: 184057, orders: 202, at: Date.parse(swept_at), unlimited: false}`.
  - `npc_volume: 50, npc_orders: 2` subtracted; `unlimited_orders: 1` → `unlimited: true`; no `summary` → `supply` undefined.
  - `mergePages([p0 with supply, p1 without])` keeps p0's supply.
  - `decodeBook(encodeBook(book with supply))` deep-equals supply (`at` rounded to seconds); unlimited round-trips; `decodeBook({m: 0, o: []})` has no `supply`.
- [ ] **Step 2:** `npx vitest run src/api/orderbook.test.ts` → FAIL.
- [ ] **Step 3:** Implement. Replace the comment at `parseOrderBook`'s end with: summary prices are still ignored (older sweep), only its volume/count are used for supply. In `fetch-orderbook.mjs`, add `v` from `j.summary` with the same rules (omit when no summary).
- [ ] **Step 4:** `npx vitest run` (whole suite) → PASS; `node scripts/fetch-orderbook.mjs --help` or a run with `--items 28007000000` if the script supports a subset, else inspect by reading — the written book must contain `v`.
- [ ] **Step 5:** `npm run format`, commit `feat(supply): parse orderbook summary volume into book supply`.

### Task 3: Rating column «Запас, дн»

**Files:**
- Modify: `src/domain/rating.ts` (`CraftProfit`, `rankCraftProfits` near line 304–330)
- Modify: `src/pages/RatingPage.tsx` (column after `sold`, before `profitPerDay`)
- Modify: 12 locale files
- Test: `src/domain/rating.test.ts`

**Interfaces:**
- Consumes: `bookSupply`, `supplyDays`, `supplyTone`, `formatDays` (Task 1).
- Produces: `CraftProfit.supply: SupplyInfo | null` and `CraftProfit.supplyDays: number | null` (from `bookSupply(books.get(itemId))` and the row's `perDay`). Corp stock never reaches here as supply (excluded by `bookSupply`).
- i18n keys (`rating.*`): `supplyDays` «Запас, дн»; `supplyDaysHint` «Скільки днів ринок розбиратиме вже виставлене: штук на продаж ÷ продажі/день. ≤ 3 дн. — розійдеться швидко, ≥ 30 — ринок переповнений.»; `supplyCell` «{{units}} шт. на ринку, {{orders}} ордерів»; `supplyAt` «обсяг від {{date}}»; `supplyNoSales` «продажів не видно»; `supplyNpc` «NPC продає без обмежень». English and others — faithful translations.

- [ ] **Step 1: Write failing test** in `rating.test.ts`: a recipe whose product book has `supply {units: 200, orders: 9}` and sales giving `salesPerDay 20` → row `supplyDays === 10`, `supply.units === 200`; product book without sales → `supplyDays === null`.
- [ ] **Step 2:** `npx vitest run src/domain/rating.test.ts` → FAIL.
- [ ] **Step 3:** Implement fields; column: title `Tooltip(supplyDaysHint)`, `align: "right"`, `sorter: (a, b, order) => nullsLast(a.supplyDays, b.supplyDays, order)`, cell `Text type={supplyTone(d)}` with `formatDays(d)`, prefix «≥» when `supply.atLeast`; «—» when null. Cell tooltip: `supplyCell` (+ `supplyAt` with the locale date when `supply.at`), or `supplyNpc` / `supplyNoSales` explaining the «—».
- [ ] **Step 4:** `npx vitest run` → PASS; `npx tsc -b` → clean; `node scripts/scan-calc.mjs` → no new failures (rating costs must not change).
- [ ] **Step 5:** `npm run format`, commit `feat(rating): market supply in days column`.

### Task 4: Calculator batch range + docs

**Files:**
- Modify: `src/store/useCalculator.ts:383` (expose `finishedSupply`)
- Modify: `src/components/SummaryPanel.tsx` (props `salesPerDay?: number | null`, `supply?: SupplyInfo | null`; line under the sale-profit card after `realProfit`)
- Modify: `src/pages/CalculatorPage.tsx:229-252` (pass props; pass `supply` to `ProfitLimitCard`)
- Modify: `src/components/ProfitLimitCard.tsx:212-221` (prop `supply`; use the range)
- Modify: 12 locale files; `CLAUDE.md` («Популярність» section)

**Interfaces:**
- Consumes: `bookSupply`, `batchDays`, `formatDays` (Task 1); `Book.supply` from Task 2.
- Produces: `useCalculator().finishedSupply: SupplyInfo | null` = `bookSupply(market.books.get(rootItemId))` (raw market book, not the corp-merged one).
- i18n keys (`calc.*`): `batchDays` «Партія {{qty}} шт. продасться за ≈ {{min}}–{{max}} дн. (на ринку {{units}} шт.)»; `batchDaysHint` «Менше число — якщо ваш ордер завжди найдешевший; більше — якщо спершу розкуплять усе вже виставлене. Продажі — нижня межа, тож це верхня оцінка.». When `min` and `max` format equal, show one number. «≥» before `units` when `atLeast`.

- [ ] **Step 1:** Implement `finishedSupply` and the SummaryPanel line (`Text type="secondary"`, font 12, `Tooltip(batchDaysHint)`), shown only when `batchDays(desiredQty, …)` is non-null.
- [ ] **Step 2:** In `ProfitLimitCard`, replace the `production.sellDays` suffix with `calc.batchDays` for `limit.qty` (keep `limit.demand` text and warning colour). Remove `production.sellDays` from all locales if no longer used (`grep -rn sellDays src`).
- [ ] **Step 3:** `npx tsc -b` clean; `npx vitest run` PASS; `npm run dev`, open Naglfar and one high-volume item (e.g. a mineral) — line shows a range, tooltip text right; an item with no sales shows no line.
- [ ] **Step 4:** CLAUDE.md: under «Популярність» add a bullet: «**Запас ринку** (2026-12-09): `summary.volume`/`order_count` (усі сторінки, без NPC; ціни з summary не беремо) → `Book.supply`, у знімку `v: [units, orders, at_s]`; `domain/supply.ts`. Рейтинг — колонка «Запас, дн» = запас ÷ продажі/день (≤3 зелений, ≥30 червоний, лише показ). Калькулятор — «Партія N шт. продасться за ≈ X–Y дн.» (X = N/день, Y = (запас+N)/день), те саме в картці межі.» Also update the snapshot format line in «Популярність» to mention `v`.
- [ ] **Step 5:** `npm run format`, commit `feat(calc): batch days-to-sell range`.

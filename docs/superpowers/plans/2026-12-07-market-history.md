# Історія ринку і «реальна ціна продажу» — план реалізації

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** трекер бачить повністю розкуплені ордери й історію найдешевшого ордера; сайт показує картку ринку
предмета з графіками і рахує рейтинг від «реальної ціни продажу».

**Architecture:** уся логіка трекера — чисті функції в `scripts/sales-tracker.mjs` (тести у
`scripts/sales-tracker.test.ts`); CLI лише вантажить/зберігає. На сайті — чисті функції в `src/domain/`
(`marketHistory.ts`, `sales.ts`), тонкі компоненти; графіки — власний SVG у стилі `ProfitCurve.tsx`.

**Tech Stack:** Node ESM scripts, Vite + React + TS, Ant Design, vitest.

**Spec:** `docs/superpowers/specs/2026-12-07-market-history-design.md`

## Global Constraints

- Ордер живе 7 днів; поріг «міг прострочитись»: `EXPIRY_GUARD_S = 6.5 × 86400` (вік на момент знімка, що його не побачив).
- Старі стани (без `remaining`, без `asks`, угоди з 3 елементів) читаються; історія **ніколи** не обнуляється.
- Ймовірні продажі **не** входять у `items` (Продано 24 год / 7 дн / 30 дн) і `observedPerDay`/`bestPerDay`.
- Реальна ціна = `min(найдешевший ордер, VWAP усіх угод — підтверджених і ймовірних — за 7 днів)`; немає угод → найдешевший ордер + позначка «немає угод». Override («Ручні ціни») має пріоритет; комісії — поверх.
- Перемикач рейтингу: `localStorage` `ec-manufacturing:ratingSellBasis:v1`, значення `"real" | "ask"`, за замовчуванням `"real"`.
- Теплова карта показується, коли історії ≥ 14 днів.
- Без нових npm-залежностей. Нові рядки UI — у всіх 12 файлах `src/i18n/locales/*.ts` (uk — українською, en — англійською, решта — перекладом як у сусідніх ключах).
- Зберігання: 31 день (`KEEP_MS`); файли сайту — 30 днів.
- Після зміни `rating.ts`/`ratingLimit.ts` — `node scripts/scan-calc.mjs` (exit 0).

## Review Focus

1. Ордер, витіснений з 1-ї сторінки дешевшими (у предмета `has_more`, ціна ордера > `lastPrice`) — не продаж. Тест у Task 1.
2. Предмет, чий запит упав на цьому знімку — його зниклі ордери не продажі, точка `asks` не пишеться. Тест у Task 1 і Task 2.
3. Перший прогін після оновлення (у попереднього стану ордери без `remaining`) — зниклі не рахуються, нічого не падає. Тест у Task 1.
4. Предмет без угод у режимі «реальна» — рядок не зникає, ціна = найдешевший ордер, `realBasis: "ask-fallback"`. Тест у Task 4.
5. Картка предмета без файлу історії (404) / з одним знімком — «історії ще немає», графіки не ламаються на 0–1 точках. Тест у Task 3 (агрегації на порожніх/одноточкових даних).

---

### Task 1: Трекер — повністю розкуплені ордери («ймовірні продажі»)

**Files:**
- Modify: `scripts/fetch-orderbook.mjs` (rawOrders + новий `rawBooks`, вивід `--orders-out`)
- Modify: `scripts/sales-tracker.mjs` (`advance`, `summarize`, typedef-и)
- Test: `scripts/sales-tracker.test.ts`

**Interfaces:**
- Produces (формат observation від `fetch-orderbook --orders-out`):
  `{ fetched_at, failed: number[], orders: {[order_id]: [type, sold, issued_s, price, remaining]}, books: {[type]: [hasMore 0|1, lastPrice, bestPrice, page1Volume]} }`
  — `books` для кожного предмета з будь-якими sell-ордерами (NPC теж; `bestPrice`/`lastPrice` — з усіх ордерів сторінки, `page1Volume` — сума `remaining` гравецьких).
- Produces (стан): `Deal = [run_s, units, price, probable?: 0|1]`; `State.probable: Record<runHourISO, Record<type, Sold>>` (паралельно `buckets`, той самий формат і чистка 31 день); експорт `EXPIRY_GUARD_S`.
- Produces (`summarize`): додає `probable: {[type]: [24h, 7d, 30d]}` (лише предмети з >0 за 30 дн) і `real: {[type]: [vwap7d, units7d]}` (VWAP усіх угод — підтверджених і ймовірних — за 7 днів; лише предмети з угодами за 7 дн).

- [ ] **Step 1: Тести (падають)** у `scripts/sales-tracker.test.ts`, `describe("vanished orders")`. Тип `Orders` розширити до 5 елементів; observation з `books`.

```ts
it("counts an order that vanished before expiry as a probable sale of its remaining units", () => {
  let s = advance(null, obs(0, { 1: [7, 2, sec(-24), 100, 5] }, [], { 7: [0, 100, 100, 5] }));
  s = advance(s, obs(6, {}, [], { 7: [0, 120, 120, 3] }));
  expect(summarize(s).items).toEqual({});                     // not a confirmed sale
  expect(summarize(s).probable).toEqual({ 7: [5, 5, 5] });
  expect(s.deals[7]).toEqual([[sec(6), 5, 100, 1]]);
  expect(summarize(s).real).toEqual({ 7: [100, 5] });
});
it("does not count an order that vanished at the age it may have expired", () => {
  let s = advance(null, obs(0, { 1: [7, 0, sec(-6.5 * 24 + 1), 100, 5] }, [], { 7: [0, 100, 100, 5] }));
  s = advance(s, obs(6, {}, [], {}));
  expect(summarize(s).probable).toEqual({});
});
it("does not count an order that may have been pushed off page 1", () => {
  let s = advance(null, obs(0, { 1: [7, 0, sec(-10), 300, 5] }, [], { 7: [1, 300, 100, 50] }));
  s = advance(s, obs(6, {}, [], { 7: [1, 250, 90, 60] }));     // has_more, 300 > lastPrice 250
  expect(summarize(s).probable).toEqual({});
});
it("does not count vanished orders of an item whose request failed", () => {
  let s = advance(null, obs(0, { 1: [7, 0, sec(-10), 100, 5] }, [], { 7: [0, 100, 100, 5] }));
  s = advance(s, obs(6, {}, [7], {}));
  expect(summarize(s).probable).toEqual({});
});
it("ignores vanished orders from a state written before remaining was tracked", () => {
  let s = advance(null, obs(0, { 1: [7, 0, sec(-10), 100] }));
  s = advance(s, obs(6, {}, [], {}));
  expect(summarize(s).probable ?? {}).toEqual({});
});
it("real price = VWAP of confirmed and probable deals over 7 days", () => {
  // confirmed 2 @ 100 (order 1 sells 2), probable 2 @ 80 (order 2 vanishes) → (200+160)/4 = 90
  let s = advance(null, obs(0, { 1: [7, 0, sec(-1), 100, 9], 2: [7, 0, sec(-1), 80, 2] }, [], { 7: [0, 100, 80, 11] }));
  s = advance(s, obs(6, { 1: [7, 2, sec(-1), 100, 7] }, [], { 7: [0, 100, 100, 7] }));
  expect(summarize(s).real).toEqual({ 7: [90, 4] });
});
```

Хелпер `obs(hours, orders, failed = [], books?)` — `books` опційний (старі тести без нього).

- [ ] **Step 2:** `npx vitest run scripts/sales-tracker.test.ts` → нові тести FAIL.

- [ ] **Step 3: Реалізація в `advance`.** Після циклу по `now.orders`: для кожного `[id, o]` з `prev.orders`, якого немає в `now.orders`, і `type ∉ now.failed`:
  рахувати як ймовірний продаж `o[4]` шт. за `o[3]` лише якщо `o[4] > 0`, `o[3] > 0`, `o[2] >= 0`,
  `nowSec − o[2] < EXPIRY_GUARD_S`, і НЕ (`now.books?.[type]?.[0] === 1 && o[3] > now.books[type][1]`).
  Якщо `now.books` відсутній (стара observation) — витіснення не перевіряємо, лише якщо `has_more` невідомий → не рахувати (консервативно).
  Ймовірні — у `probable`-бакет і в `newDeals` з прапорцем `1`. `summarize` рахує `probable` з бакетів, `real` — з `state.deals` за 7 днів.
  `fetch-orderbook.mjs`: `rawOrders[id] = [id, sold, issued, price, vol_remaining]`; `rawBooks[id] = [has_more?1:0, maxPrice, minPrice, Σremaining гравецьких]` у `fetchBook`; писати `books: rawBooks` у `--orders-out`.

- [ ] **Step 4:** `npx vitest run scripts/sales-tracker.test.ts` → усі PASS (старі теж).

- [ ] **Step 5: Commit** `feat(sales): count fully sold orders as probable sales`

---

### Task 2: Трекер — історія найдешевшого ордера і файли картки по предмету

**Files:**
- Modify: `scripts/sales-tracker.mjs` (`advance` → `asks`; новий `marketFiles`; прибрати `dealsFile`)
- Modify: `scripts/track-sales.mjs` (`--deals-out` → `--market-dir`)
- Modify: `.github/workflows/*.yml` (крок Track sales), `.gitignore` не треба (`public/data/` уже ігнорується)
- Test: `scripts/sales-tracker.test.ts`

**Interfaces:**
- Consumes: observation `books` (Task 1).
- Produces (стан): `State.asks: Record<type, [run_s, best, volume][]>`.
- Produces: `marketFiles(state): Record<type, { updated_at, started_at, deals: Deal[], asks: [number, number, number][] }>` — за 30 днів, угоди новими першими, `asks` за зростанням часу; лише предмети з угодами або ≥1 точкою `asks`.
- Produces (CLI): `track-sales.mjs --market-dir <dir>` пише `<dir>/{type}.json` (спершу видаляє старі `*.json` у теці).

- [ ] **Step 1: Тести (падають):**

```ts
it("records the cheapest ask only when it changes, plus once a day", () => {
  let s = advance(null, obs(0, {}, [], { 7: [0, 100, 100, 5] }));
  s = advance(s, obs(6, {}, [], { 7: [0, 100, 100, 5] }));   // same → no point
  s = advance(s, obs(12, {}, [], { 7: [0, 100, 90, 8] }));   // changed
  s = advance(s, obs(36, {}, [], { 7: [0, 100, 90, 8] }));   // same, but ≥ 24 h since last point
  expect(s.asks[7]).toEqual([[sec(0), 100, 5], [sec(12), 90, 8], [sec(36), 90, 8]]);
});
it("marks an item that left the market with a zero point, once", () => {
  let s = advance(null, obs(0, {}, [], { 7: [0, 100, 100, 5] }));
  s = advance(s, obs(6, {}, [], {}));
  s = advance(s, obs(12, {}, [], {}));
  expect(s.asks[7]).toEqual([[sec(0), 100, 5], [sec(6), 0, 0]]);
});
it("writes no ask point for an item whose request failed", () => {
  let s = advance(null, obs(0, {}, [], { 7: [0, 100, 100, 5] }));
  s = advance(s, obs(6, {}, [7], {}));
  expect(s.asks[7]).toEqual([[sec(0), 100, 5]]);
});
it("market files hold 30 days of deals (newest first) and asks (oldest first)", () => { /* deal at h0−31d dropped; shape check */ });
```

- [ ] **Step 2:** запустити → FAIL.
- [ ] **Step 3:** реалізувати; точки `asks` старші за `KEEP_MS` відкидаються; замінити тести `dealsFile` на `marketFiles`. У workflow: `--market-dir public/data/market`, оновити коментар кроку.
- [ ] **Step 4:** `npx vitest run scripts/sales-tracker.test.ts` → PASS; локальна перевірка: `node scripts/fetch-orderbook.mjs --orders-out /tmp/o.json && node scripts/track-sales.mjs --orders /tmp/o.json --out public/data/sales.json --market-dir public/data/market --state <scratchpad>/state.json` двічі → у `public/data/market/` з'являються файли.
- [ ] **Step 5: Commit** `feat(sales): cheapest-ask history and per-item market files`

---

### Task 3: Сайт — дані і чисті агрегації

**Files:**
- Modify: `src/api/sales.ts` (парс `probable`, `real`; прибрати `loadSaleDeals`/`parseSaleDeals`; додати `loadMarketHistory`)
- Modify: `src/domain/sales.ts` (типи, `probableUnits`, `realSellPrice`)
- Create: `src/domain/marketHistory.ts`, `src/domain/marketHistory.test.ts`
- Test: також `src/domain/sales.test.ts` (створити)

**Interfaces:**
- Produces (`domain/sales.ts`): `SaleDeal` + `probable: boolean`; `SalesData.probable: Map<number, [number, number, number]>`, `SalesData.real: Map<number, { vwap: number; units: number }>`;
  `probableUnits(sales, itemId): [number, number, number] | null`;
  `realSellPrice(ask: number | null | undefined, real: { vwap: number } | undefined): { price: number; basis: "real" | "ask-fallback" } | null` — `min(ask, vwap)` або `ask` з `"ask-fallback"`; без ask і без real → `null`; без ask, з real → `vwap`, `"real"`.
- Produces (`api/sales.ts`): `loadMarketHistory(itemId): Promise<MarketHistory | null>` (404/помилка → `null`, без кешу помилок), `MarketHistory = { updatedAt; startedAt; deals: SaleDeal[]; asks: AskPoint[] }`, `AskPoint = { at: number; price: number; volume: number }` (ms).
- Produces (`domain/marketHistory.ts`):
  - `rollingVwap(deals: SaleDeal[], windowMs: number, at: number[]): (number | null)[]`
  - `dailyUnits(deals: SaleDeal[], from: number, to: number, tzOffsetMin: number): { day: number; confirmed: number; probable: number }[]` — кожен день діапазону, навіть порожній.
  - `weekSlots(deals: SaleDeal[], from: number, to: number, tzOffsetMin: number): number[][]` — 7×4 (Пн..Нд × 00/06/12/18 місцевого), середнє шт. на слот (сума / кількість таких слотів у діапазоні).
  - `askSteps(asks: AskPoint[], from: number, to: number): AskPoint[]` — точки в діапазоні + остання до `from` (перенесена на `from`).

- [ ] **Step 1: Тести (падають):** `realSellPrice(100, {vwap: 90})` → `{price: 90, basis: "real"}`; `realSellPrice(80, {vwap: 90})` → `{price: 80, basis: "real"}`; `realSellPrice(100, undefined)` → `{price: 100, basis: "ask-fallback"}`; `realSellPrice(null, undefined)` → `null`. `parseSales` старого файлу без `probable/real` → порожні мапи. `dailyUnits` на `[]` за 3 дні → 3 нульові дні; угода з `probable` іде у `probable`. `weekSlots([])` → 7×4 нулів; угода в Пн 07:00 (tz 0), діапазон 14 днів → `[0][1] === units / 2`. `rollingVwap` з однією угодою → значення лише в межах вікна, далі `null`. `askSteps` з однією точкою до `from` → одна точка на `from`.
- [ ] **Step 2:** `npx vitest run src/domain/marketHistory.test.ts src/domain/sales.test.ts` → FAIL.
- [ ] **Step 3:** реалізувати.
- [ ] **Step 4:** ті самі тести PASS; `npx tsc --noEmit` — помилки лише в місцях, що використовували `loadSaleDeals` (виправляються в Task 5).
- [ ] **Step 5: Commit** `feat(sales): market history data and aggregations`

---

### Task 4: Рейтинг — ціна продажу «реальна / найдешевший ордер»

**Files:**
- Modify: `src/domain/rating.ts`, `src/domain/rating.test.ts`
- Modify: `src/pages/RatingPage.tsx` (перемикач, колонка ціни продажу, тег, підказка)
- Modify: `src/i18n/locales/*.ts`

**Interfaces:**
- Consumes: `realSellPrice`, `SalesData.real` (Task 3).
- Produces: `RatingParams.sellBasis?: "real" | "ask"` (дефолт `"ask"` у домені — стара поведінка для калькулятора/тестів; сторінка передає збережене, дефолт сторінки `"real"`); `CraftProfit.realBasis: "real" | "ask-fallback" | null` (`null` у режимі `"ask"` або з override); `CraftProfit.realVwap7d: number | null`, `CraftProfit.realUnits7d: number`.
  `sellPrice` = override ?? (basis `"real"` ? `realSellPrice(...).price` : ask). `sellPriceMarket` = ask, як було. `profitableRuns` уже отримує `r.netSellPrice` — змін не треба, лише ключ кешу `limitCache` має містити `sellBasis`.

- [ ] **Step 1: Тести (падають)** у `rating.test.ts`: з `sales.real = {X: {vwap: 0.9 × ask, units: 3}}` і `sellBasis: "real"` → `sellPrice === 0.9 × ask`, `realBasis === "real"`, `profit` менший рівно на `0.1 × ask` (без комісій); предмет без угод → у результаті, `sellPrice === ask`, `realBasis === "ask-fallback"`; з override → `sellPrice === override`, `realBasis === null`; `sellBasis` не задано → як раніше.
- [ ] **Step 2:** `npx vitest run src/domain/rating.test.ts` → FAIL.
- [ ] **Step 3:** реалізувати домен; сторінка: `Segmented` «Реальна (7 дн) | Найдешевший ордер» біля фільтрів, `localStorage` ключ з Global Constraints; у клітинці ціни — сірий тег «немає угод» для `"ask-fallback"`, підказка «найдешевший ордер X · угоди за 7 дн Y (N шт.) · різниця Z%»; заголовок колонки — «Ціна продажу (реальна)» у режимі `"real"`.
- [ ] **Step 4:** `npx vitest run` → PASS; `npx tsc --noEmit` (поза Task 5) чисто; `node scripts/scan-calc.mjs` → exit 0.
- [ ] **Step 5: Commit** `feat(rating): sell at the real price (7-day deals) by default`

---

### Task 5: Картка ринку предмета

**Files:**
- Create: `src/components/MarketHistoryModal.tsx` (шапка, перемикач 7/30 дн, графіки, таблиця угод)
- Create: `src/components/charts/PriceHistoryChart.tsx`, `src/components/charts/DailyUnitsChart.tsx`, `src/components/charts/WeekSlotsHeatmap.tsx`
- Delete: `src/components/SaleDealsModal.tsx`
- Modify: `src/components/MarketPopover.tsx`, `src/pages/RatingPage.tsx`, `src/components/SummaryPanel.tsx` (посилання з картки «Ціна на ринку»), `src/components/SoldPrices.tsx` (рядок ймовірних), `src/i18n/locales/*.ts`

**Interfaces:**
- Consumes: `loadMarketHistory`, агрегації Task 3, `SalesData.probable/real`.
- Produces: `MarketHistoryTarget = { itemId: number; name: string; currentSell?: number | null }` (той самий контракт, що `SaleDealsTarget`); `<MarketHistoryModal target onClose />`.

- [ ] **Step 1:** компоненти графіків — SVG з `viewBox`, ширина 100%, кольори й відступи як у `ProfitCurve.tsx`, підказка при наведенні (час місцевий, ціна `formatISK`, шт.):
  - ціна: сходинки `askSteps` (синя), угоди — кола площею ∝ шт. (підтверджені — заповнені зелені, ймовірні — порожні), `rollingVwap` 7 дн — пунктир; точки `price 0` = розрив лінії;
  - день: стовпчики `dailyUnits`, стек підтверджені / ймовірні (світліші);
  - теплова карта `weekSlots`, < 14 днів історії → текст «з'явиться після {date}» (`startedAt + 14 д`).
- [ ] **Step 2:** модалка: шапка «Зараз найдешевший X · Реально продається Y (±Z%) · 7 дн: N шт. (+M ймовірно)»; перемикач 7/30 дн; графіки; таблиця угод з колонкою-позначкою «ймовірна». `null` від `loadMarketHistory` → `Alert` «історії ще немає».
- [ ] **Step 3:** замінити `SaleDealsModal` у трьох місцях, додати посилання в `SummaryPanel`; i18n у 12 файлах (ключі `deals.*` → `market.*`, старі прибрати).
- [ ] **Step 4:** `npx tsc --noEmit` і `npx vitest run` чисто; `npm run dev` + браузер (Playwright): відкрити картку з рейтингу й з попапу 🛒, на ширині 1280 і 390 — графіки видно, без горизонтального скролу сторінки; предмет без файлу → повідомлення.
- [ ] **Step 5: Commit** `feat(market): item market card with price, volume and weekly charts`

---

### Task 6: Калькулятор — рядок «за реальною ціною» і документація

**Files:**
- Modify: `src/components/SummaryPanel.tsx` (картка «Прибуток з продажу»), `src/i18n/locales/*.ts`
- Modify: `CLAUDE.md` (розділи «Відстеження продажів», «Ціни»/рейтинг: ймовірні продажі, `asks`, `market/{id}.json`, `--market-dir`, реальна ціна, перемикач)

- [ ] **Step 1:** під сумою прибутку — `Text type="secondary"`: «за реальною ціною (угоди 7 дн): {saleProfit(realPrice, unitCraftCost, desiredQty, feeFraction)}», лише якщо `realBasis === "real"` і реальна ≠ найдешевшому ордеру.
- [ ] **Step 2:** `npx tsc --noEmit`, `npx vitest run` чисто; перевірка в браузері на предметі з угодами.
- [ ] **Step 3:** оновити CLAUDE.md.
- [ ] **Step 4: Commit** `feat(calculator): profit at the real sale price; docs`

# Партії виробництва — план реалізації

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Журнал партій виробництва: знімок з калькулятора (витрати за ордерами), редагування рядків, продажі
частинами, собівартість / беззбитковість / прогноз / прибуток; зберігання в Supabase.

**Architecture:** Чиста логіка в `src/domain/batches.ts` (тип, парсинг, підсумки) і `src/domain/batchSnapshot.ts`
(знімок з результату `computeCalculation`). Тонкий API `src/api/batches.ts` над спільним Supabase-клієнтом, хук
`src/store/useBatches.ts` з відкладеним збереженням. Сторінка `#/batches` (список) і `#/batches/:id` (картка).
Калькулятор отримує кнопку «Зберегти як партію».

**Tech Stack:** Vite + React + TypeScript, Ant Design, react-router (hash), Supabase JS, Vitest, Prettier.

**Spec:** `docs/superpowers/specs/2026-12-15-production-batches-design.md`

## Global Constraints

- Форматування — Prettier (`npm run format`, ширина 120); не вирівнювати руками.
- Кольори — лише токени antd (`theme.useToken()`, `Tag color`, `Text type`) і змінні `--ec-*` з `src/theme.css`;
  нова змінна — в обох блоках теми.
- i18n: тексти в `uk` і `en` (`src/i18n/locales/{uk,en}.ts`), блок `batches` + `nav.batches`; інші 10 локалей —
  `batches: en.batches, // not translated (user, 2026-12-14)` і `batches: en.nav.batches` у `nav`, як `skillsValue`.
- Таблиці — `scroll={{ x: "max-content" }}`.
- Комісія партій **завжди** за каналом, незалежно від перемикача «Комісії»; беззбитковість — без дисконту,
  прогноз — з `undercutPct`.
- Партія не змінюється від ринку/даних гри/скілів; наживо — лише ціна продажу продукту для прогнозу.
- Без налаштованого Supabase (`pricesConfigured()` = false): кнопки в калькуляторі немає, сторінка пише, що
  Supabase не налаштовано.
- Коміти — без рядків співавторства Claude.

## Review Focus

- Порожня партія / `quantity` 0 → собівартість штуки й беззбитковість «—», не `Infinity`/`NaN` (Task 1).
- Продано більше, ніж `quantity` → залишок 0, прогноз 0, попередження в UI, а не від'ємні числа (Task 1).
- Пошкоджений або старий `data` з бази (відсутні поля, рядки, не числа) → `parseBatch` повертає валідну партію з
  дефолтами, а не падає сторінка (Task 1).
- Помилка запису (мережа, тригер на 1 MB) → видно «не збережено» з повтором, зміни не губляться з екрана (Task 4).
- Продукт без sell-ордерів → прогноз «—», очікуваний прибуток лише з фактичних продажів з позначкою (Task 1, 5).

---

### Task 1: Тип партії, парсинг і підсумки

**Files:**
- Modify: `src/domain/fees.ts` (+ `src/domain/fees.test.ts`)
- Create: `src/domain/batches.ts`, `src/domain/batches.test.ts`

**Interfaces:**
- Produces:
  - `channelFeeFraction(f: SaleFees, channel: SaleChannel, withUndercut: boolean): number` — `fees.ts`; ігнорує
    `f.enabled`; ринок = `salesTaxPct + brokerPct`, контракт = `contractPct`; з `withUndercut` —
    `1 − (1 − fees)(1 − undercut)`, затискання як у `saleFeeFraction`.
  - `channelFeePct(f: SaleFees, channel: SaleChannel): number` — ставка каналу в % (дефолт комісії нового продажу).
  - Типи `Batch`, `CostLine`, `CostLineKind = "material" | "owned" | "blueprint" | "job" | "other"`, `Sale` —
    точно як у спеці (розділ «Партія»), `v: 1`.
  - `parseBatch(raw: unknown): Batch` — толерантний парсер (невідомі/биті рядки й продажі відкидаються, числа
    затискаються ≥ 0, відсутні поля → дефолти, `id` рядка без id → новий).
  - `newLineId(): string` (`crypto.randomUUID()`).
  - `interface BatchTotals { cost; unitCost: number | null; breakeven: number | null; feePct: number; soldQty;
    revenue; remaining; oversold: boolean; forecast: number | null; realizedProfit: number | null;
    expectedProfit: number | null; status: "unsold" | "selling" | "sold" }`
  - `batchTotals(b: Batch, sellPrice: number | null, fees: SaleFees): BatchTotals`
  - Операції над рядками (чисті, повертають нову партію): `splitLine(b, lineId, qty)`, `updateLine(b, lineId,
    patch: Partial<Omit<CostLine,"id">>)`, `addLine(b, line: Omit<CostLine,"id">)`, `removeLine(b, lineId)`,
    `addSale(b, sale: Omit<Sale,"id">)`, `updateSale(b, saleId, patch)`, `removeSale(b, saleId)`.

- [ ] **Step 1: Тести `channelFeeFraction` / `channelFeePct`** у `fees.test.ts`: з `enabled: false` і дефолтами —
  ринок `0.13`, контракт `0.04`; `undercutPct: 10`, ринок, `withUndercut` → `1 − 0.87·0.9 = 0.217`; без
  `withUndercut` → `0.13`; `channelFeePct(DEFAULT_SALE_FEES, "market") === 13`.
- [ ] **Step 2: Тести `batchTotals`** у `batches.test.ts` (фікстура: `quantity 10`, рядки 4×100 + 1×600 → cost
  1000; fees = дефолти з `enabled: false`, `undercutPct: 10`):
  - `cost 1000`, `unitCost 100`, `breakeven = 100 / 0.87`, `feePct 13`;
  - без продажів, `sellPrice 150`: `remaining 10`, `forecast = 10 × 150 × 0.87 × 0.9`, `revenue 0`,
    `realizedProfit 0`, `expectedProfit = forecast − 1000`, `status "unsold"`;
  - продаж 4 × 200 з `feePct 13`: `revenue = 800 × 0.87`, `realizedProfit = revenue − 400`, `remaining 6`,
    `status "selling"`;
  - продано 12 з 10: `remaining 0`, `oversold true`, `forecast 0`, `status "sold"`;
  - `sellPrice null` і залишок > 0 → `forecast null`, `expectedProfit null`;
  - `quantity 0` → `unitCost null`, `breakeven null`, `realizedProfit null`.
- [ ] **Step 3: Тести `parseBatch` і операцій:** `parseBatch(null)` і `parseBatch({lines: "x"})` не кидають і дають
  `lines: []`, `sales: []`; рядок з `qty: "5"`/від'ємним — відкидається/затискається до 0; `splitLine` рядка
  qty 10 на 3 → два рядки 7 і 3 з тією ж ціною, новий одразу після старого; `splitLine` на qty ≥ рядка або ≤ 0 —
  без змін.
- [ ] **Step 4: Запустити** `npx vitest run src/domain/fees.test.ts src/domain/batches.test.ts` → FAIL.
- [ ] **Step 5: Реалізувати** в `fees.ts` і `batches.ts`. `expectedProfit = revenue + (forecast ?? 0) − cost`,
  `null`, коли залишок > 0 і `forecast` null. `realizedProfit = revenue − unitCost × min(soldQty, quantity)`.
- [ ] **Step 6: Тести** → PASS; `npx tsc -b` чисто.
- [ ] **Step 7: Commit** `feat(batches): batch model and totals`.

### Task 2: Знімок з калькулятора

**Files:**
- Create: `src/domain/batchSnapshot.ts`, `src/domain/batchSnapshot.test.ts`

**Interfaces:**
- Consumes: `Batch`, `CostLine`, `newLineId` (Task 1); `CalcResult`/`BuildNode`/`TreeSummary`
  (`domain/tree.ts`), `Books`, `byFillOrder`, `lowestAsk` (`domain/orderbook.ts`).
- Produces: `snapshotBatch(input: { tree: BuildNode; summary: TreeSummary; books: Books; priceOverrides:
  Map<number, number>; itemId: number; name: string; now: Date }): Batch`

Правила (зі специфікації, розділ «Знімок»):
- `material`: для кожного `summary.shoppingList` — `ceil(quantity − 1e-9)` штук; override → один рядок за
  override'ом (`override: true`); інакше прохід стаканом книги в `byFillOrder` порядку, ордери з однаковою ціною
  (і однаковою ознакою `corp`) зливаються; зайве понад завантажені ордери — за ціною останнього взятого.
- `blueprint`: обхід дерева, `isBlueprint` вузли: `mode === "buy"` → `quantity`; build → `partialBuyQty`;
  сумуються за id, потім так само, як `material`.
- `owned`: `summary.ownedUsed` → рядок на предмет, `unitPrice = lowestAsk(books, id) ?? 0`.
- `job`: рядок на `summary.jobs`: `qty = runs`, `unitPrice = jobCost / runs`, `name` = назва продукту job.
- `quantity = summary.producedQty`, `createdAt = now.toISOString()`, `note ""`, `sales []`, `marketPrice =
  unitPrice` на всіх рядках, крім `other`.

- [ ] **Step 1: Тести** (фікстури як у `tree.test.ts`: `TestData`, `order`, `unlimitedBooks`, `computeCalculation`):
  - матеріал 5 шт. з книги `[order(10, 2), order(20, 3), order(20, 4)]` → рядки `2×10`, `3×20`;
  - злиття: книга `[order(10,2), order(10,2), order(30,9)]`, треба 5 → `4×10`, `1×30`;
  - override 7 на предмет → один рядок `qty × 7`, `override: true`;
  - корп. ордер у книзі → окремий рядок з `corp: true`;
  - дробова кількість 2.5 при книзі з 2 шт. → `ceil` = 3, третя — за ціною останнього ордера;
  - куплений блюпрінт і блюпрінт з `partialBuyQty` → рядки `blueprint`;
  - наявне з `ownedUsed` → рядок `owned` за найдешевшим не-корп. ордером; без книги → `unitPrice 0`;
  - **сума рядків** = `summary.grandTotal + вартість owned` для розрахунку без реверсу (`toBeCloseTo`).
- [ ] **Step 2:** `npx vitest run src/domain/batchSnapshot.test.ts` → FAIL.
- [ ] **Step 3: Реалізувати** `snapshotBatch`.
- [ ] **Step 4:** тести → PASS; `npx tsc -b`.
- [ ] **Step 5: Commit** `feat(batches): snapshot from the calculator`.

### Task 3: Таблиця Supabase і API

**Files:**
- Modify: `supabase/schema.sql`
- Create: `src/api/batches.ts`, `src/store/useBatches.ts`

**Interfaces:**
- Consumes: `getClient`, `pricesConfigured` (`api/prices.ts`), `parseBatch` (Task 1).
- Produces:
  - `interface BatchRow { id: string; batch: Batch; createdAt: string; updatedAt: string }`
  - `listBatches(): Promise<BatchRow[]>` (новіші зверху за `created_at`), `getBatch(id): Promise<BatchRow | null>`,
    `createBatch(b: Batch): Promise<BatchRow>`, `saveBatch(id, b: Batch): Promise<void>`, `deleteBatch(id): Promise<void>`
    — кидають `Error` з повідомленням Supabase; `item_id` пишеться з `b.itemId`.
  - `useBatch(id: string): { row: BatchRow | null; loading; error: string | null; update(fn: (b: Batch) => Batch):
    void; saving: boolean; saveError: string | null; retry(): void }` — локальний стан змінюється одразу,
    `saveBatch` через 1000 мс після останньої зміни; помилка лишає локальні зміни й показує `saveError`.
  - `useBatchList(): { rows: BatchRow[]; loading; error; reload(); remove(id): Promise<void> }`.

- [ ] **Step 1: SQL** у `schema.sql` (повторно запускний, `if not exists` / `drop policy if exists`): таблиця з
  спеки (`id uuid default gen_random_uuid()`, `user_id uuid`, `item_id bigint not null`, `data jsonb not null`,
  `created_at`, `updated_at`), індекс за `created_at`, RLS + anon select/insert/update/delete, тригер
  `batches_guard` before insert/update: `updated_at := now()`; `pg_column_size(new.data) > 1048576` →
  `raise exception 'batch too large'`.
- [ ] **Step 2: Реалізувати** `api/batches.ts` і `store/useBatches.ts` (таймер відкладеного збереження чиститься
  при розмонтуванні з негайним flush).
- [ ] **Step 3:** `npx tsc -b` чисто.
- [ ] **Step 4: Commit** `feat(batches): supabase table and api`.

### Task 4: Сторінка «Партії»: маршрути, навігація, список

**Files:**
- Create: `src/pages/BatchesPage.tsx`
- Modify: `src/main.tsx` (маршрути `batches`, `batches/:id`), `src/App.tsx` (`navItems` + `navKey` для
  `/batches/...`), `src/i18n/locales/*.ts`

**Interfaces:**
- Consumes: `useBatchList` (Task 3), `batchTotals`, `channelFeePct` (Task 1), `useSaleFees`, `useManualPrices` +
  `usePrices` (override ціни продукту), `useMarketBooks(itemIds, new Set())` + `lowestAsk` для `sellPrice`.
- Produces: `BatchCard` монтується на `batches/:id` (Task 5); до того — заглушка.

- [ ] **Step 1:** Маршрути й пункт «Партії» в основній навігації (іконка `FileTextOutlined` чи подібна); на
  мобільному — п'ятою вкладкою нижньої панелі.
- [ ] **Step 2:** Список (antd `Table`): колонки зі спеки (продукт з іконкою, дата, шт., собівартість, за шт.,
  беззбитковість, продано/шт., отримано, прибуток з тегом «прогноз» поки є залишок), фільтр статусу (`Segmented`:
  усі / не продано / продається / продано), клік по рядку → `#/batches/<id>`. Без Supabase — `Alert` замість
  таблиці. Помилка завантаження — `Alert` з «Повторити».
- [ ] **Step 3:** i18n `uk`/`en` + посилання в 10 інших локалях.
- [ ] **Step 4:** `npx tsc -b`, `npm test`, `npm run format`; відкрити `npm run dev` → `#/batches` показує порожній
  список без помилок у консолі.
- [ ] **Step 5: Commit** `feat(batches): batches page and list`.

### Task 5: Картка партії

**Files:**
- Create: `src/components/BatchCard.tsx` (за потреби — `BatchLines.tsx`, `BatchSales.tsx` поряд)
- Modify: `src/pages/BatchesPage.tsx`, локалі `uk`/`en`

**Interfaces:**
- Consumes: `useBatch` (Task 3); `batchTotals`, `splitLine`, `updateLine`, `addLine`, `removeLine`, `addSale`,
  `updateSale`, `removeSale`, `channelFeePct` (Task 1); `useSaleFees`.

- [ ] **Step 1:** Шапка: назад, продукт ×кількість (кількість редагується), дата, примітка, «Відкрити в
  калькуляторі» (`#/?item=<id>&qty=<quantity>`), «Видалити партію» (`Popconfirm` → `deleteBatch` → на список).
- [ ] **Step 2:** Підсумки (`Statistic`): собівартість, за шт., беззбитковість «(комісія N%)», продано X з Y,
  отримано, прогноз залишку («—» без ордерів), очікуваний / фактичний прибуток (колір — `--ec-*` плюс/мінус).
  `oversold` → `Alert` warning. Індикатор збереження: «збережено» / «зберігається…» / помилка з «Повторити».
- [ ] **Step 3:** Витрати, згруповані за `kind` (Інгредієнти, Зі складу, Блюпрінти, Роботи, Інше): `InputNumber`
  для кількості й ціни, назва — для `other`; «ринок X», коли `unitPrice ≠ marketPrice`; теги «корп.», «ручна»,
  «немає ціни» (owned з `marketPrice 0`); «÷» відкриває поповер «скільки відокремити» → `splitLine`; «✕» →
  `removeLine`; «+ рядок» у групі.
- [ ] **Step 4:** Продажі: таблиця (дата, канал, шт., ціна, комісія %, чисто); «+ продаж» з дефолтами: qty =
  залишок, ціна = поточна ціна продажу, канал = `fees.channel`, `feePct = channelFeePct(fees, channel)`, дата —
  сьогодні; зміна каналу перезаповнює `feePct`.
- [ ] **Step 5:** `npx tsc -b`, `npm test`, `npm run format`; у `npm run dev` створити партію вручну через
  консоль або дочекатися Task 6 — перевірити ділення, правку ціни й продаж (збереження після перезавантаження).
- [ ] **Step 6: Commit** `feat(batches): batch card`.

### Task 6: Кнопка в калькуляторі й документація

**Files:**
- Modify: `src/store/useCalculator.ts` (повертати `books`), `src/pages/CalculatorPage.tsx` (або `SummaryPanel.tsx`
  поряд з картками підсумку), локалі `uk`/`en`, `CLAUDE.md`

**Interfaces:**
- Consumes: `snapshotBatch` (Task 2), `createBatch` (Task 3), `pricesConfigured`.

- [ ] **Step 1:** `useCalculator` повертає `books` (ті, що з корп. ордерами, `useCorpBooks`).
- [ ] **Step 2:** Кнопка «Зберегти як партію» (лише `pricesConfigured()` і `summary.feasible`, неактивна, поки
  `ordersPending > 0`): `snapshotBatch({tree, summary, books, priceOverrides, itemId: rootItemId, name, now: new
  Date()})` → `createBatch` → перехід на `#/batches/<id>`; помилка — `message.error`.
- [ ] **Step 3:** `CLAUDE.md` — розділ «Партії виробництва» (таблиця `batches`, формат `Batch`, правила знімка,
  формули, комісія завжди за каналом); у `supabase/` згадка, що треба запустити `schema.sql`.
- [ ] **Step 4:** Перевірка наживо (`npm run dev`): Naglfar → «Зберегти як партію» → картка відкрилась, сума
  витрат ≈ «Разом» калькулятора (+ наявне), правка ціни зберігається після перезавантаження, продаж рахує
  прибуток. `npx tsc -b`, `npm test`, `npm run format`.
- [ ] **Step 5: Commit** `feat(batches): save from calculator; docs`.

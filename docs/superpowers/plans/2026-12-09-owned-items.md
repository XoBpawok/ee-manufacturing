# Наявне в калькуляторі («є: N») і мій склад — план реалізації

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Наявне (мій склад за перемикачем + позначки «є: N» у дереві, що його перекривають) — дерево, авто-режим, список покупок і jobs рахуються лише на нестачу.

**Architecture:** `TreeParams.owned: Map<itemId, qty>` — вхідні дані дерева. `buildNode` спершу роздає наявне позиціям по черзі обходу (як `partialTake`), решта (`quantity`) — звичайна логіка вузла. `BuildNode.quantity` тепер = **нестача** (те, що купується/крафтиться), `BuildNode.ownedQty` — взято з наявного. Тому `summarizeTree`, `buyDemand`, `relieveShortRaws` і оптимізатор (через попит) автоматично бачать лише нестачу. Склад — `store/myStock.tsx` (`localStorage`, перемикач у шапці, сторінка `#/stock`); позначки — у `useCalculator`, у пам'яті; наявне для розрахунку = склад (якщо ввімкнено) ⊕ позначки (`mergeOwned`).

**Tech Stack:** React + TypeScript, Ant Design, vitest, i18next.

**Spec:** `docs/superpowers/specs/2026-12-09-owned-items-design.md`

## Global Constraints

- Наявне коштує 0; дохід/«Прибуток з продажу» не коригуємо.
- Корінь ніколи не бере з наявного.
- Не чіпає рейтинг, «Вигідно до» (`findProfitLimit` викликається **без** `owned`), «Дешеві ордери».
- Позначки не зберігаються; зміна кореневого предмета → позначки очищаються. Позначка (навіть 0) заміняє кількість складу для свого предмета.
- Склад: `localStorage` `ec-manufacturing:myStock:v1` (`{id: qty}`), перемикач `ec-manufacturing:myStockEnabled:v1` (за замовч. вимкнено); діє лише в калькуляторі, дерево склад не змінює.
- Тексти — через i18n, усі 12 локалей (`Resource = typeof uk` — TS вимагає ключі в кожній).
- `npm run format` після змін; `npm test`, `npm run typecheck` мають проходити.

## Review Focus

- Предмет у кількох позиціях дерева (напр. мінерал у двох компонентах): наявне роздається по черзі, Σ взятого ≤ наявного, ніде не береться двічі — тест у Task 1.
- Наявне > потрібного: решта лишається «не використано», нестача = 0, у списку покупок предмета немає (не рядок з 0) — тест у Task 1.
- Наявний блюпрінт (напр. Naglfar Bodyguard Blueprint): блюпрінт-вузол з наявного, `totalBlueprintCost` без нього — тест у Task 1.
- Матеріал реверсу частково з наявного: `noFailQty` не більше за нестачу — тест у Task 1.
- Предмет у дереві, що зник після позначки (піддерево наявного Naglfar): його наявне — «не використано», розрахунок не падає — тест у Task 1 (`ownedUsed`).

---

### Task 1: Домен — наявне в дереві

**Files:**
- Modify: `src/domain/tree.ts`
- Test: `src/domain/tree.test.ts` (новий `describe("owned items")`, дані — `makeData()` з файлу: Ship(1) ← 2× Component(2) ← 10× Mineral(3), blueprint 9001/9002)

**Interfaces:**
- Produces:
  - `TreeParams.owned?: Map<number, number>` (itemId → штук).
  - `BuildNode.ownedQty: number` — штук цієї позиції з наявного (0 = нічого). `BuildNode.quantity` = нестача (може бути 0).
  - `TreeSummary.ownedUsed: Map<number, number>` — Σ `ownedQty` по предметах.
  - `CalcParams` успадковує `owned` (через `Omit<TreeParams, "buildSet">`) — нічого додавати не треба.

- [ ] **Step 1: Написати падаючі тести** (`computeCalculation`, `auto: false`, ручний `manualBuildSet`, `unlimitedBooks` з `makeData()`):
  - `"повністю наявний craftable — лист без дітей і job"`: `manualBuildSet {2}`, `owned {2: 2}` → вузол Component: `ownedQty 2`, `quantity 0`, `children.length 0`, `nodeTotal 0`; `summary.jobs` без itemId 2; `shoppingList` без itemId 2 і 3; `ownedUsed.get(2) === 2`.
  - `"частково наявний — крафт лише нестачі"`: `manualBuildSet {2}`, `owned {2: 1}` → Component `ownedQty 1`, `quantity 1`, `runs 1`; Mineral `quantity 10`.
  - `"наявна сировина зменшує покупку"`: `manualBuildSet {2}`, `owned {3: 15}` → `shoppingList` Mineral `quantity 5`.
  - `"наявне > потрібного — решта не використана, рядка з 0 немає"`: `owned {3: 100}`, build {2} → Mineral відсутній у `shoppingList`, `ownedUsed.get(3) === 20`.
  - `"одна позиція за іншою: Σ взятого ≤ наявного"`: дані, де Mineral у двох позиціях (додати до Ship другий матеріал — Mineral ×7, як робить тест «several positions share the market units» у цьому файлі) → owned {3: 25}: Σ `ownedQty` вузлів Mineral = 25, Σ `quantity` = загальна потреба − 25.
  - `"корінь не бере з наявного"`: `owned {1: 5}`, `desiredQty 1` → корінь `ownedQty 0`, `mode "build"`.
  - `"наявний блюпрінт"`: `owned {9001: 1}` → вузол блюпрінта `ownedQty 1`, `quantity 0`; `totalBlueprintCost === 0`.
  - `"реверс: noFailQty не більше нестачі"`: використати дані describe `"reverse: no-failure quantities"`; owned на матеріал реверсу = 1 → `noFailQty === max(0, без-owned noFailQty − 1)`.
  - `"предмет зник із дерева — ownedUsed без нього"`: build {2}, `owned {2: 2, 3: 10}` → `ownedUsed.has(3) === false`.

- [ ] **Step 2: Запустити — падають**

Run: `npx vitest run src/domain/tree.test.ts -t "owned items"`
Expected: FAIL (`ownedQty` undefined / тип `owned` невідомий).

- [ ] **Step 3: Реалізація в `src/domain/tree.ts`**
  - `PriceCtx.ownedLeft?: Map<number, number>`; `buildTree` ініціює свіжу `ownedLeft: new Map()` поряд з `left`.
  - `function takeOwned(itemId: number, need: number, params: TreeParams, ctx: PriceCtx): number` — як `plannedTake`: `left = ctx.ownedLeft.get(id) ?? params.owned?.get(id) ?? 0`, `take = min(left, need)`, зменшити.
  - На початку `buildNode`: `const ownedQty = visited.size === 0 ? 0 : takeOwned(itemId, quantity, params, ctx)` (корінь — єдиний вузол з порожнім `visited`; коментар про це), далі `quantity -= ownedQty` (параметр перейменувати на `needed` або ввести `const quantity = needed - ownedQty`).
  - `quantity === 0` після цього → одразу повернути лист: `mode "buy"`, `priceKnown true`, `available` = `Infinity`, `unitPrice 0`, усі вартості 0, `children []`, без виклику `priceFor`/`partialTake` (не впливати на роздачу ринку).
  - Кожен повернутий вузол несе `ownedQty`.
  - Реверс: `children[idx].noFailQty = Math.max(0, Math.ceil(m.quantity * runs) - children[idx].ownedQty)`.
  - `summarizeTree`: buy-вузол з `quantity === 0` не йде ні в `unpricedMap`, ні в `addBought`; кожен вузол додає `ownedQty` у `ownedUsed`.
  - `buyDemand`: не додавати записи з кількістю 0.

- [ ] **Step 4: Тести проходять + регресія**

Run: `npx vitest run && npm run typecheck && node scripts/scan-calc.mjs`
Expected: усе PASS; scan-calc — без змін вартостей (owned не передається, поведінка ідентична).

- [ ] **Step 5: Commit**

```bash
git add src/domain/tree.ts src/domain/tree.test.ts
git commit -m "feat(calc): owned items in the craft tree — only the shortfall is bought or crafted"
```

### Task 2: Мій склад — сховище, сторінка, перемикач

**Files:**
- Create: `src/domain/myStock.ts`, `src/domain/myStock.test.ts`, `src/store/myStock.tsx`, `src/components/MyStockControl.tsx`, `src/pages/StockPage.tsx`
- Modify: `src/main.tsx` (provider + route `stock`), `src/App.tsx` (пункт навігації, перемикач у шапці й мобільній шухляді поряд із `CorpStockControl`), `src/i18n/locales/*.ts`

**Interfaces:**
- Produces:
  - `src/domain/myStock.ts`: `parseStock(raw: string | null): Map<number, number>` (битий JSON / не-число / ≤0 → відкинути), `serializeStock(m: Map<number, number>): string`, `mergeOwned(stock: Map<number, number> | null, marks: Map<number, number>): Map<number, number>` (копія складу, кожна позначка заміняє; записи ≤0 у результаті видаляються).
  - `src/store/myStock.tsx`: `MyStockProvider`, `useMyStock(): { enabled: boolean; setEnabled(on: boolean): void; stock: Map<number, number>; setQty(itemId: number, qty: number): void /* ≤0 видаляє */; clear(): void }`. Патерн — `store/corpStock.tsx` (read/write з try/catch).

- [ ] **Step 1: Падаючі тести `myStock.test.ts`**
  - `parseStock('{"5":3,"6":0,"x":2,"7":"a"}')` → `Map([[5,3]])`; `parseStock(null)` і `parseStock("{bad")` → порожня мапа; `parseStock(serializeStock(m))` = `m`.
  - `mergeOwned(new Map([[1,5],[2,3]]), new Map([[1,1],[2,0],[3,4]]))` → `Map([[1,1],[3,4]])`; `mergeOwned(null, marks)` → лише позначки ≥1.

- [ ] **Step 2: Run** `npx vitest run src/domain/myStock.test.ts` — FAIL (модуля немає).

- [ ] **Step 3: Реалізувати `domain/myStock.ts`**, Run знову — PASS.

- [ ] **Step 4: `store/myStock.tsx` + `MyStockControl`** — перемикач «Мій склад» у шапці як `CorpStockControl` (Switch + підпис-лінк на `#/stock` з N позицій у підказці); без поповера режимів.

- [ ] **Step 5: `pages/StockPage.tsx`** — вантажить `loadGameData` (як `SkillsPage`); `Select showSearch` по `data.nameByItemId` (усі предмети рецептів і блюпрінтів) + `InputNumber` кількості + «Додати» (додає до наявного); таблиця: іконка (`data.iconByItemId`), назва, редагована кількість, видалити; «Очистити склад» з `Popconfirm`; підказка, що склад діє в калькуляторі при ввімкненому перемикачі й лише в цьому браузері.

- [ ] **Step 6: Маршрут і навігація** — `main.tsx` `<Route path="stock" …>`, `MyStockProvider` поряд із `CorpStockProvider`; `App.tsx` пункт `/stock` (`InboxOutlined`), перемикач у шапці й шухляді.

- [ ] **Step 7: i18n** — у `uk.ts` і перекладені в 11 інших: `nav.stock` «Склад»/"Stock"; `stock.switch` «Мій склад»/"My stock"; `stock.switchHint` «Безкоштовно брати предмети з мого складу в калькуляторі ({{count}} позицій)»; `stock.title`, `stock.hint`, `stock.add` «Додати», `stock.item`, `stock.qty`, `stock.remove`, `stock.clear` «Очистити склад», `stock.clearConfirm`, `stock.empty` «Склад порожній».

- [ ] **Step 8: Перевірка** `npm run format && npm test && npm run typecheck` — PASS; у `npm run dev`: додати предмет, перезавантажити — лишився; перемикач зберігається.

- [ ] **Step 9: Commit**

```bash
git add src/domain/myStock.ts src/domain/myStock.test.ts src/store/myStock.tsx src/components/MyStockControl.tsx src/pages/StockPage.tsx src/main.tsx src/App.tsx src/i18n/locales
git commit -m "feat: my stock page and header switch"
```

### Task 3: Калькулятор — позначки «є» і склад

**Files:**
- Modify: `src/store/useCalculator.ts`, `src/components/CraftTree.tsx`, `src/pages/CalculatorPage.tsx`, `src/i18n/locales/*.ts`, `CLAUDE.md`

**Interfaces:**
- Consumes: `TreeParams.owned`, `BuildNode.ownedQty`, `TreeSummary.ownedUsed` (Task 1); `useMyStock`, `mergeOwned` (Task 2).
- Produces (у `Calculator`):
  - `ownedMarks: Map<number, number>` — позначки цього розрахунку (0 — дозволене значення «не брати зі складу»).
  - `stockOwned: Map<number, number> | null` — склад, якщо перемикач увімкнено.
  - `owned: Map<number, number>` — `mergeOwned(stockOwned, ownedMarks)`, те, що йде в `computeCalculation`.
  - `setOwnedMark: (itemId: number, qty: number | null) => void` — `null` прибирає позначку (знову діє склад).
  - `clearOwnedMarks: () => void`

- [ ] **Step 1: `useCalculator`** — стан позначок; `handleSetRoot` очищає їх; `owned` у `computeCalculation` і deps `calcResult` (ключ за вмістом, як `overridesKey`, бо `stock` — нова мапа при зміні); у `findProfitLimit` **не** передавати.

- [ ] **Step 2: `CraftTree`** — props `ownedMarks`, `stockOwned`, `onOwnedChange: (itemId: number, qty: number | null) => void`.
  - Колонка `t("tree.owned")` (~120) після «Кількість»: `InputNumber size="small" min={0}`, значення `ownedMarks.get(id) ?? stockOwned?.get(id) ?? null`; очищене поле → `null`. Є позначка і склад для предмета → під полем secondary `t("tree.ownedFromStock", { qty })` (кількість на складі). Корінь — порожньо. Значення — на предмет.
  - «Кількість»: `ownedQty > 0` → число `quantity + ownedQty`, другий рядок `t("tree.shortfall", { qty: quantity })`.
  - `ownedQty > 0` → `Tag color="green"` `t("tree.ownedTag", { qty })`; при `quantity === 0` — лише цей тег (без «купити»), `MarketPopover needed` = `undefined`, перемикач режиму `disabled` з `t("tree.toggleOwned")`.

- [ ] **Step 3: `CalculatorPage`** — props у `CraftTree`; над деревом, якщо `owned.size > 0`: `t("calc.ownedSummary", { count })` (`ownedUsed.size`), невикористані (`owned − ownedUsed > 0`, «Назва ×N» з `data.nameByItemId`) як `t("calc.ownedUnused", { list })`, кнопка `t("calc.ownedClear")` (лише якщо є позначки — склад не чіпає).

- [ ] **Step 4: i18n** (uk + 11): `tree.owned` «Є»/"Have"; `tree.ownedTag` «з наявного: {{qty}}»/"owned: {{qty}}"; `tree.shortfall` «бракує: {{qty}}»/"missing: {{qty}}"; `tree.toggleOwned` «Усе є в наявності»; `tree.ownedFromStock` «склад: {{qty}}»/"stock: {{qty}}"; `calc.ownedSummary` «З наявного: {{count}} позицій»; `calc.ownedUnused` «не використано: {{list}}»; `calc.ownedClear` «Очистити позначки».

- [ ] **Step 5: Перевірка** `npm run format && npm test && npm run typecheck` — PASS. У `npm run dev` (skill `run`): Naglfar Bodyguard, «є: 1» на Naglfar → піддерево зникло, «Разом» менше; склад з 5 Naglfar + перемикач → поле показує 5, взято 1, «не використано: Naglfar ×4»; позначка 0 → Naglfar знову крафтиться; зміна предмета скидає позначки, склад лишається.

- [ ] **Step 6: CLAUDE.md** — розділ «Наявне і мій склад (рішення користувача 2026-12-09)»: `TreeParams.owned`, `quantity` = нестача, корінь не бере, позначка перекриває склад, склад у `localStorage` + перемикач, лише калькулятор, дохід не коригується.

- [ ] **Step 7: Commit**

```bash
git add src/store/useCalculator.ts src/components/CraftTree.tsx src/pages/CalculatorPage.tsx src/i18n/locales CLAUDE.md docs/superpowers
git commit -m "feat(calc): owned marks in the tree, on top of my stock"
```

## Відомі обмеження (свідомо)

> Знято на фінальному рев'ю: оптимізатор отримує `free` (наявне, що лишилось) — див. CLAUDE.md.

- Оптимізатор авто-режиму рахує ціну за одиницю без урахування наявного; наявне лише зменшує попит. Тож позначка на сировині під предметом, який авто-режим купує, не вплине (покажеться як «не використано»).

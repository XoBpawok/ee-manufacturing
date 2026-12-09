# Склад по станціях — план реалізації

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Склад «Мій склад» ділиться на названі станції (станції) з галочкою «враховувати», імпортом текстового експорту гри (замінює станцію) і зведеною вкладкою «Разом».

**Architecture:** Чисті функції в `src/domain/myStock.ts` (модель станцій, міграція v1, сума відмічених) і `src/domain/stockImport.ts` (розбір експорту). `store/myStock.tsx` тримає станції й далі віддає `stock` = сума відмічених — тож `useCalculator` і `MyStockControl` не змінюються. UI — вкладки на `StockPage`.

**Tech Stack:** React + TypeScript, Ant Design, vitest, react-i18next (10 локалей у `src/i18n/locales/*.ts`).

**Spec:** `docs/superpowers/specs/2026-12-09-stock-groups-design.md`

## Global Constraints

- Термін у UI та коді — **станція** (`StockStation`, `stations`, ключі `stock.station*`); слово «станція» в UI не вживати. Не плутати зі сторінкою «Станція» (`#/facility`) — там бонуси споруди; тут — склад.

- Зберігання лише `localStorage`; новий ключ `ec-manufacturing:myStock:v2`; `ec-manufacturing:myStockEnabled:v1` без змін.
- Міграція: `v1` (плаский `{itemId: qty}`) → одна станція з назвою `"Склад"`/`"Stock"` (i18n не в domain: передається параметром), `enabled: true`. `v1` не видаляти (відкат можливий).
- Імпорт **замінює** весь вміст станції.
- Калькулятор = сума `items` станцій з `enabled`. Рейтинг/«Вигідно до»/«Дешеві ордери» склад не беруть.
- Форматування — `npm run format` (Prettier), руками не вирівнювати. Без Claude co-author у комітах.

## Review Focus

- Рядок експорту з CRLF / табами / кількома пробілами → розбирається як звичайний.
- Назва, що закінчується числом (напр. `... II 2 100.5` або назва з цифрою) → назва = все між номером і двома останніми числами.
- Кількість з роздільниками тисяч (`1,073,507` / `1 073 507`) → ціле 1073507 (лише якщо формат однозначний; інакше рядок у «нерозпізнані»).
- Видалення останньої станції → лишається нуль станцій, сторінка показує «Разом» (порожньо) і «+ Нова станція», калькулятор отримує порожній склад.
- Порожня назва станції при перейменуванні → зберігається як `#N` (fallback), щоб вкладка не була порожньою.

---

### Task 1: Модель станцій (domain)

**Files:**
- Modify: `src/domain/myStock.ts`
- Test: `src/domain/myStock.test.ts`

**Interfaces:**
- Produces:
  - `interface StockStation { id: string; name: string; enabled: boolean; items: Map<number, number> }`
  - `parseStations(rawV2: string | null, rawV1: string | null, defaultName: string): StockStation[]` — v2 є й валідний → з нього (биті станції/позиції відкидаються, як `parseStock`); інакше v1 непорожній → `[{id: "g1", name: defaultName, enabled: true, items}]`; інакше `[]`.
  - `serializeStations(stations: StockStation[]): string` — JSON `[{id, name, enabled, items: {id: qty}}]`.
  - `enabledTotal(stations: StockStation[]): Map<number, number>` — сума items відмічених станцій.
  - `newStationId(stations: StockStation[]): string` — `"g" + (max числової частини + 1)`.
  - `parseStock`/`serializeStock`/`mergeOwned` лишаються.

- [ ] **Step 1: Тести** — `parseStations`: міграція v1 `'{"5":3}'` → `[{id:"g1", name:"Склад", enabled:true, items: Map{5→3}}]`; v2 має пріоритет над v1; битий v2 + валідний v1 → міграція; обидва null → `[]`; станція з `items` `{"5":0,"x":2}` → порожня Map; round-trip `serializeStations`. `enabledTotal`: станції A{1:5,2:1, on}, B{1:3, on}, C{2:100, off} → `{1:8, 2:1}`. `newStationId([g1,g7])` → `"g8"`, `newStationId([])` → `"g1"`.
- [ ] **Step 2:** `npx vitest run src/domain/myStock.test.ts` — FAIL (немає експорту).
- [ ] **Step 3:** Реалізувати в `src/domain/myStock.ts` (items парсити тим самим кодом, що й `parseStock`, — винести спільну функцію з об'єкта).
- [ ] **Step 4:** Тести — PASS.
- [ ] **Step 5:** `git commit -m "feat(stock): stock group model with v1 migration"`

### Task 2: Розбір експорту гри (domain)

**Files:**
- Create: `src/domain/stockImport.ts`
- Test: `src/domain/stockImport.test.ts`

**Interfaces:**
- Produces: `parseGameExport(text: string, nameByItemId: Map<number, string>): { items: Map<number, number>; unknown: string[] }`
  - Рядок (trim, CRLF, таби/кілька пробілів = один роздільник): `^(\d+)\s+(.+?)\s+(<qty>)\s+(<val>)$`, де val — число з крапкою; qty — ціле, допускаються роздільники тисяч `,` або пробіл між станціями по 3 цифри. Порожні рядки й заголовок (`ID Names Quantity Valuation`, без регістру) пропускаються мовчки.
  - Назва → id: індекс `name.toLowerCase() → id` (при колізії — перший id з меншим значенням). Не знайдено або рядок не за форматом → рядок (trim) у `unknown`. Однакові id сумуються. qty ≤ 0 → пропуск.

- [ ] **Step 1: Тести** з прикладу спеки (names: Reaper→1, Resource Extraction Management Center→2, Condensed Alloy→3, Liquid Ozone→9): весь приклад з `ID Names Quantity Valuation` → items `{1:1, 2:2, 3:1073507, 9:2203935}`, `unknown` — рядки з невідомими назвами (напр. `4 Precious Alloy …`, якщо не в мапі); `"1 condensed alloy 5 1.0"` → `{3:5}`; два рядки Condensed Alloy (5 і 7) → `{3:12}`; `"1\tReaper\t1\t3684.0\r"` → `{1:1}`; `"3 Condensed Alloy 1,073,507 419483595.32"` → `{3:1073507}`; назва з числом: names `Widget 2`→11, `"1 Widget 2 40 10.5"` → `{11:40}`; `"garbage"` → `unknown: ["garbage"]`; порожній текст → обидва порожні.
- [ ] **Step 2:** `npx vitest run src/domain/stockImport.test.ts` — FAIL.
- [ ] **Step 3:** Реалізувати.
- [ ] **Step 4:** PASS.
- [ ] **Step 5:** `git commit -m "feat(stock): parse in-game inventory export"`

### Task 3: Стор станцій

**Files:**
- Modify: `src/store/myStock.tsx`

**Interfaces:**
- Consumes: Task 1.
- Produces (`useMyStock()`):
  - лишаються: `enabled`, `setEnabled`, `stock: Map<number, number>` (= `enabledTotal(groups)`, мемоізовано) — `useCalculator.ts:228-229` і `MyStockControl` не чіпати.
  - нові: `stations: StockStation[]`; `clearStation(id)` (items → порожня Map); `addStation(name: string): string` (повертає id); `renameStation(id, name)`; `setStationEnabled(id, on: boolean)`; `removeStation(id)`; `setStationQty(id, itemId, qty)` (≤0 видаляє); `replaceStationItems(id, items: Map<number, number>)`.
  - прибрати: `setQty`, `clear` (єдиний споживач — `StockPage`, переписується в Task 4).
- Назва для міграції: `i18n.t("stock.defaultStation")` у ініціалізаторі (ключ додається в Task 4; до того — fallback-рядок i18next нормальний). Кожна зміна пише `serializeStations` у `myStock:v2`.

- [ ] **Step 1:** Реалізувати.
- [ ] **Step 2:** `npx tsc -b --noEmit` — помилки лише в `StockPage.tsx` (setQty/clear), більше ніде.
- [ ] **Step 3:** Комітити разом із Task 4 (окремо збірка не проходить).

### Task 4: Сторінка «Склад» — вкладки, «Разом», імпорт, i18n

**Files:**
- Modify: `src/pages/StockPage.tsx`
- Create: `src/components/StockImportModal.tsx`
- Modify: `src/i18n/locales/{uk,en,de,es,fr,it,pl,pt,tr,zh}.ts` (секція `stock`)

**Interfaces:**
- Consumes: Task 2 `parseGameExport`, Task 3 API.
- `StockImportModal({ open, stationName, data: GameData, onApply(items: Map<number, number>), onClose })`: textarea; превʼю наживо — «Розпізнано N предметів», список `unknown` (якщо є, згорнутий після 10); кнопка «Замінити вміст станції» (disabled, коли N = 0); Popconfirm не потрібен — у тексті кнопки й підказці сказано, що вміст замінюється.

UI (`Tabs`):
- Вкладка `Разом` (першою, `key="total"`): таблиця предмет · разом (лише відмічені) · колонка на кожну станцію (заголовок — назва; невідмічені — `type="secondary"` заголовок і клітинки); порожньо → `stock.empty`.
- Вкладка станції (`key=station.id`, label = назва + `Checkbox`-індикатор не потрібен у label — галочка всередині): `Input` назви (onBlur/Enter → `renameStation`, порожня → `#N`, N — порядковий номер), `Checkbox` «Враховувати в калькуляторі», рядок додавання і таблиця — як зараз, через `setStationQty`; кнопки «Імпорт з гри», «Очистити станцію» (Popconfirm, `clearStation`; disabled, коли порожня) і «Видалити станцію» (Popconfirm).
- `Tabs` `type="editable-card"`: «+» → `addStation(t("stock.newStation", {n}))` і перемикає на неї; хрестика на вкладках немає (`closable: false`) — видалення лише кнопкою з підтвердженням. Після видалення активна — «Разом».
- Alert «склад вимкнено» лишається.
- Нові ключі (uk/en змістовно, інші 8 — переклад): `stock.total`, `stock.defaultStation`, `stock.newStation` (`"Станція {{n}}"`), `stock.stationName`, `stock.stationEnabled`, `stock.stationEnabledHint`, `stock.deleteStation`, `stock.deleteStationConfirm`, `stock.clearStation`, `stock.clearStationConfirm`, `stock.import`, `stock.importHint` (вставте експорт; вміст станції буде замінено), `stock.importRecognized` (`{{count}}`), `stock.importUnknown`, `stock.importApply`, `stock.totalHint` («разом» — лише відмічені станції). Прибрати невживані `stock.clear`, `stock.clearConfirm` (замінені `stock.clearStation*`). Оновити `stock.hint`.

- [ ] **Step 1:** Реалізувати модалку, сторінку, ключі.
- [ ] **Step 2:** `npm run format && npx tsc -b --noEmit && npm test && npm run build` — без помилок.
- [ ] **Step 3:** Перевірити в браузері (`npm run dev`, `#/stock`): (а) зі старим `myStock:v1` у localStorage з'являється станція «Склад» з тими ж предметами; (б) нова станція, імпорт тексту з прикладу спеки → предмети, невідомі показані; повторний імпорт замінює; (в) галочка off → «Разом» сіра колонка, сума без неї; калькулятор Naglfar зі ввімкненим «Мій склад» бачить лише відмічені; (г) «Очистити станцію» спорожняє лише її; (д) видалення останньої станції.
- [ ] **Step 4:** `git commit -m "feat(stock): named stock groups with game export import and totals tab"` (разом із Task 3).

### Task 5: Документація

**Files:**
- Modify: `CLAUDE.md` (розділ «Наявне і мій склад»)

- [ ] **Step 1:** Пункт «Мій склад» доповнити: станції (`myStock:v2`, міграція v1 → «Склад»), галочка → калькулятор бере суму відмічених, імпорт експорту гри (`domain/stockImport.ts`, замінює станцію), вкладка «Разом» (рішення користувача 2026-12-09).
- [ ] **Step 2:** `git commit -m "docs: stock groups in CLAUDE.md"`

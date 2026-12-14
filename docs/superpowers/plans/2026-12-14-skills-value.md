# Цінність скілів (`#/skills-value`) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Сторінка, що від поточного профілю гравця показує, які скіли індустрії (553/554/555, поодинці й набори
«виробництво + реверс блюпрінтів») дадуть найбільше ISK/день з урахуванням двох черг, скільки це коштує в SP,
які оборотні кошти треба і чи покриває план Омегу.

**Architecture:** Чисті функції в `src/domain/` (SP, план ліній, оцінка варіантів) рахують усе через наявний
`computeCalculation` в авто-режимі; Web Worker ганяє їх поза головним потоком; сторінка показує результат.
Нові дані (ранги скілів, лінії від скілів) — у снапшоті `fetch-data.mjs`.

**Tech Stack:** Vite + React + TypeScript, Ant Design, vitest, i18next (12 локалей).

**Spec:** `docs/superpowers/specs/2026-12-14-skills-value-design.md`

## Global Constraints

- Прибуток/день = прибуток/шт × min(попит, що встигає план); попит = `max(salesPerDay(book, asOf), observedPerDay(sales, id))`, як у рейтингу; частку ринку **не** моделювати.
- «Продається» = є sell-ордер і `sales.real.get(id)?.units > 0`.
- Цілі прокачки — рівно `"553" | "554" | "555"` (базовий/Advanced/Expert); рівні тирів = `max(поточний збережений, ціль)`.
- SP сумарно для рівня L: `ceil(250 × rank × 2^(2.5·(L−1)))`, L0 = 0.
- Омега = **170 PLEX**/міс; ціна PLEX = `lowestAsk(books, PLEX_ID)` (`domain/plexTypes.ts`).
- Оборотні кошти = Σ по предметах плану `max(runUnits_i, x_i·(tm_i+tr_i)/86400) × unitCost_i` (матеріали + job cost + блюпрінти; без товару на продажі).
- Лінії: виробництво — наявний `useProductionLines` (1..50); реверс — новий `ec-manufacturing:reverseLines:v1` (1..50, за замовч. 1).
- Набори без порогу: будь-яке сімейство реверсу, що робить блюпрінт хоч для одного предмета сімейства виробництва.
- Жодних нових захардкоджених кольорів (CLAUDE.md «Тема»); усі тексти — i18n у 12 локалях; Prettier (`npm run format`).
- Коміти — **без** рядка Co-Authored-By / згадки Claude (правило користувача).

## Review Focus

1. Збережені рівні з «дірою» (напр. 545: Expert 5 заблокований Advanced 4) → ціль 553 підіймає Advanced до 5 і цим розблоковує Expert 5; SP рахує лише Advanced 4→5, а виграш включає Expert. Тест у Task 4.
2. Профіль не заповнено (немає ключа) → усе «вже є», сторінка показує попередження з посиланням на «Скіли», а не порожнечу. Тест/перевірка в Task 6.
3. Немає `skills_catalog.json` / `skill-jobs.json` / ціни PLEX → колонки SP / бонус ліній / Омега «—», решта працює. Тест у Task 4 (порожні мапи).
4. Предмет, у якого `tr = 0` (без реверсу) або `tm = 0`, — план не ділить на нуль і не впирається в чужу чергу. Тест у Task 3.
5. Воркер упав / дані не завантажились → повідомлення про помилку з кнопкою «Перерахувати», а не біла сторінка. Task 5.

---

### Task 1: Час виробництва й реверсу окремо в `TreeSummary`

**Files:**
- Modify: `src/domain/tree.ts` (`TreeSummary`, `summarizeTree` — там, де `totalTime += node.jobTime`)
- Test: `src/domain/tree.test.ts`

**Interfaces:**
- Produces: `TreeSummary.manufactureTime: number`, `TreeSummary.reverseTime: number` (секунди; `manufactureTime + reverseTime === totalTime`).

- [ ] **Step 1: Failing test** `"splits job time by recipe kind"`: дерево з manufacture-коренем і блюпрінтом, що крафтиться реверсом (є фікстури в `tree.test.ts`/`testBooks.ts`, напр. сценарій «блюпрінт — крафт»); `expect(s.manufactureTime + s.reverseTime).toBe(s.totalTime)`, `expect(s.reverseTime).toBeGreaterThan(0)`, `expect(s.manufactureTime).toBeGreaterThan(0)`.
- [ ] **Step 2:** `npx vitest run src/domain/tree.test.ts` → FAIL (`undefined`).
- [ ] **Step 3:** у `summarizeTree` додавати `node.jobTime` у `reverseTime`, якщо `node.recipeKind === "reverse"`, інакше в `manufactureTime`.
- [ ] **Step 4:** `npx vitest run src/domain/tree.test.ts` → PASS.
- [ ] **Step 5:** `git commit -m "feat(tree): split total job time into manufacture and reverse"`

### Task 2: Дані скілів — ранги, лінії, SP

**Files:**
- Modify: `src/api/types.ts` (`Skill.id?: number`), `src/api/normalize.ts` (заповнити `id` у всіх трьох `skillByName.set`), `scripts/fetch-data.mjs`
- Create: `src/domain/skillPoints.ts`, `src/domain/skillPoints.test.ts`, `src/api/skillMeta.ts`, `src/api/skillMeta.test.ts`

**Interfaces:**
- Produces (`domain/skillPoints.ts`):
  - `skillPointsAt(rank: number, level: number): number`
  - `upgradePoints(tiers: { rank: number | undefined; from: number; to: number }[]): number | null` — `null`, якщо хоч один `rank` невідомий і `to > from`.
- Produces (`api/skillMeta.ts`):
  - `interface SkillMeta { rankByName: Map<string, number>; jobsByName: Map<string, { m: number[]; r: number[] }> }`
  - `parseSkillMeta(catalog: unknown, jobs: unknown, skillByName: Map<string, Skill>): SkillMeta` (id → назва через `Skill.id`; невідомі id пропускаються)
  - `loadSkillMeta(skillByName: Map<string, Skill>): Promise<SkillMeta>` — catalog наживо `https://echoes.mobi/data/skills_catalog.json` → снапшот `data/skills_catalog.json`; `data/skill-jobs.json` лише зі снапшота; помилка → порожні мапи.

- [ ] **Step 1: Failing tests** `skillPoints.test.ts`: `skillPointsAt(0.22, 1..5)` = `55, 312, 1760, 9957, 56320`; `skillPointsAt(1.5, 5)` = `384000`; `skillPointsAt(6, 5)` = `1536000`; `skillPointsAt(0.22, 0)` = `0`; `upgradePoints([{rank: 1.5, from: 4, to: 5}])` = `384000 − 67883`; `upgradePoints([{rank: undefined, from: 0, to: 5}])` = `null`; `upgradePoints([{rank: undefined, from: 5, to: 5}])` = `0`.
  `skillMeta.test.ts`: каталог `{categories:[{subs:[{skills:[{skill_id: 1, rank: 0.22}]}]}]}`, jobs `{"1": {m:[0,0,0,0,2], r:[0,0,0,0,0]}}`, `skillByName` зі скілом `{id:1, name:"Frigate Manufacture"}` → `rankByName.get("Frigate Manufacture") === 0.22`, `jobsByName.get(...).m[4] === 2`; сміття замість каталогу → порожні мапи.
- [ ] **Step 2:** `npx vitest run src/domain/skillPoints.test.ts src/api/skillMeta.test.ts` → FAIL.
- [ ] **Step 3:** реалізувати обидва файли; `Skill.id` у normalize (перевірити `npx vitest run src/api/normalize.test.ts`).
- [ ] **Step 4:** `fetch-data.mjs`: додати `"skills_catalog.json": "categories"` у `FILES`; нова `fetchSkillJobs()` (як `fetchPlexHistory`: помилка лише warn): id усіх скілів із `skills.json` (`by_material_attr`, `by_money_attr`) і `re-skills.json` (`by_rate_attr`), `GET https://echoes.mobi/api/v1/skills/{id}` по 4 паралельно, з UA; з `effects` взяти `per_level` атрибутів «Max Manufacturing Jobs» → `m`, «Max Reverse Engineering Jobs» → `r`; записати `skill-jobs.json` `{id: {m, r}}` лише для скілів з ненульовим бонусом. Викликати після `FILES` і в гілці `--if-missing`, якщо файлу немає. Перевірка: `node scripts/fetch-data.mjs` → у `public/data/skill-jobs.json` є Frigate Manufacture (`49510000011`) з `m[4] = 2` і Amarr Invention Principles з `r[4] = 1`.
- [ ] **Step 5:** `npx vitest run` → PASS; `git commit -m "feat(skills): skill ranks, SP cost and line bonuses from echoes.mobi"`

### Task 3: План двох черг і оборотні кошти

**Files:**
- Create: `src/domain/linePlan.ts`, `src/domain/linePlan.test.ts`

**Interfaces:**
- Produces:
  - `interface PlanItem { id: number; profit: number; demand: number; tm: number; tr: number; unitCost: number; runUnits: number }` (за штуку; секунди)
  - `interface LinePlan { perDay: number; units: Map<number, number>; capital: number; usedM: number; usedR: number }` (`usedM/usedR` — зайняті лінії)
  - `planLines(items: PlanItem[], manLines: number, revLines: number): LinePlan`

Алгоритм (LP з двома обмеженнями `Σ x·tm ≤ 86400·M`, `Σ x·tr ≤ 86400·R`, `0 ≤ x ≤ demand`, max `Σ profit·x`, лише `profit > 0`): для ваги `w ∈ [0,1]` ціна штуки `c_i(w) = w·tm_i/(86400·M) + (1−w)·tr_i/(86400·R)`; жадібно за `profit/c_i` брати `x_i` до попиту або до вичерпання **будь-якої** з двох черг (часткова штука дозволена); предмет з `c_i = 0` бере весь попит. Перебрати `w` по сітці 0..1 крок 0.02 і уточнити тернарним пошуком довкола найкращого; повернути найкращий допустимий план.

- [ ] **Step 1: Failing tests:**
  - `"fills the most profitable per line first"`: один тип черги (усі `tr = 0`), M = 1; A: profit 100, tm 86400, demand 1; B: profit 150, tm 43200, demand 1 → `perDay = 150 + 100·0.5 = 200`.
  - `"respects the reverse queue separately"`: A: profit 100, tm 0, tr 86400, demand 2; B: profit 60, tm 86400, tr 0, demand 1; M = 1, R = 1 → `perDay = 160`.
  - `"matches brute force on small instances"`: 30 випадкових наборів по 3 предмети (seed), порівняти з перебором `x_i ∈ {0, d/10, …, d}` — план ≥ перебору − 1e-6.
  - `"items without a queue need no lines"`: `tm = tr = 0` → `units` = попит, `usedM = usedR = 0`.
  - `"capital is at least one run per planned item"`: предмет profit 10, demand 0.01, tm 60, unitCost 1000, runUnits 10 → `capital = 10000`.
  - `"skips unprofitable items"`: profit ≤ 0 → не в `units`.
- [ ] **Step 2:** `npx vitest run src/domain/linePlan.test.ts` → FAIL.
- [ ] **Step 3:** реалізувати.
- [ ] **Step 4:** → PASS. `git commit -m "feat(skills-value): two-queue production plan and working capital"`

### Task 4: Оцінка варіантів прокачки

**Files:**
- Create: `src/domain/skillsValue.ts`, `src/domain/skillsValue.test.ts`

**Interfaces:**
- Consumes: `TreeSummary.manufactureTime/reverseTime` (Task 1), `skillPointsAt/upgradePoints`, `SkillMeta` (Task 2), `planLines`, `PlanItem` (Task 3), `computeCalculation`, `ratingCalcParams`, `itemSellPrice` (`rating.ts`), `salesPerDay`, `lowestAsk` (`orderbook.ts`), `observedPerDay` (`sales.ts`), `baseSkillName`, `effectiveSkillLevel` (`skills.ts`), `PLEX_ID`.
- Produces:
  - `type Target = "553" | "554" | "555"`; `const TARGETS: Target[]`; `const OMEGA_PLEX = 170`
  - `skillFamilies(data: GameData): Map<string, string[]>` — базова назва → назви тирів (з `data.skillByName`).
  - `familyReach(data: GameData): Map<number, Set<string>>` — itemId → базові сімейства ланцюга (скіли й `moneySkills` рецепта, рекурсивно матеріалів і для manufacture — рецепта блюпрінта).
  - `skillKits(data: GameData): { manufacture: string; reverse: string[] }[]` — для кожного manufacture-рецепта, чий `blueprintId` має reverse-рецепт: сімейства рецепта × сімейства reverse-рецепта; групувати за сімейством виробництва; лише набори з ≥1 реверсом.
  - `levelsForTarget(current: SkillLevels, tiers: string[], target: Target): SkillLevels | null` — тир i ← `max(current.get(name) ?? 5, digit_i)`; `null`, якщо нічого не змінилось.
  - `lineBonus(jobs: SkillMeta["jobsByName"], tiers: string[], from: SkillLevels, to: SkillLevels): { m: number; r: number }` — Σ `per_level[L−1]` при `to` мінус при `from` (за `effectiveSkillLevel`, L0 → 0).
  - `interface SkillsValueInput { data: GameData; books: Books; priceOverrides: Map<number, number>; sales: SalesData | null; levels: SkillLevels; saleFee: number; sellBasis: "real" | "ask"; manLines: number; revLines: number; meta: SkillMeta; asOf: number }`
  - `interface PlanSummary { perDay: number; perDayUnlimited: number; continuousBest: number; iskPerHourBest: number; capital: number; usedM: number; usedR: number }`
  - `interface OptionTopItem { itemId: number; name: string; profitBefore: number | null; profitAfter: number; demand: number; gainPerDay: number }`
  - `interface SkillOption { key: string; kind: "single" | "kit"; families: string[]; target: Target; from: string /* напр. "540"; для набору — найнижчий */; sp: number | null; lines: { m: number; r: number }; plan: PlanSummary; gain: PlanSummary /* plan − baseline */; unitGainBest: { itemId: number; delta: number } | null; top: OptionTopItem[] /* ≤ 6 за gainPerDay */; synergy?: number /* лише kit: gain.perDay − Σ gain.perDay сімейств поодинці на тій самій цілі */ }`
  - `interface SkillsValueResult { baseline: PlanSummary; options: SkillOption[]; omegaIsk: number | null; soldItems: number; profileFamilies: { family: string; level: string }[] }`
  - `evaluateSkillsValue(input: SkillsValueInput, onProgress?: (done: number, total: number) => void): SkillsValueResult`

Оцінка предмета при рівнях `L`: `computeCalculation({...ratingCalcParams(data, books, priceOverrides, L, id), desiredQty: recipe.outputNumber})`; неможливо → предмет випадає. `unitCost = grandTotal/producedQty`, `tm/tr = manufactureTime/reverseTime ÷ producedQty`, `runUnits = outputNumber`, `profit = itemSellPrice(...).price × (1 − saleFee) − unitCost`. Кеш за `(рядок рівнів, itemId)`. Варіант перераховує лише предмети з `familyReach`, що перетинається з його сімействами; решта — з базового стану. `perDayUnlimited` = Σ `max(0, profit)·min(demand, 86400/(tm+tr))`; `continuousBest` = max `profit·86400/(tm+tr)`; `iskPerHourBest` = `continuousBest/24`. Лінії варіанта = `manLines + lines.m`, `revLines + lines.r`. Варіант з `gain.perDay ≤ 0` і без бонусу ліній лишається в результаті (сторінка його ховає за перемикачем). `omegaIsk = OMEGA_PLEX × lowestAsk(books, PLEX_ID)` або `null`.

- [ ] **Step 1: Failing tests** (маленький `GameData` з фікстур / власний мінімальний):
  - `levelsForTarget`: поточні `{F:5, "Advanced F":4, "Expert F":5}`, ціль `"553"` → `{5,5,5}`; поточні `{5,5,4}`, ціль `"553"` → `null`; поточні `{}` (усе 5) → `null` для всіх цілей.
  - SP з «дірою»: для `{5,4,5}` → `"553"` `sp === upgradePoints([{rank:Adv, from:4, to:5}])` (Expert не платиться).
  - `lineBonus`: Frigate Manufacture 4 → 5, jobs `m:[0,0,0,0,2]` → `{m: 2, r: 0}`; 5 → 5 → `{0,0}`.
  - `skillKits`: рецепт виробництва зі скілом «Rig Manufacture», блюпрінт якого робиться реверсом зі скілом «Minmatar Invention Principles» → набір `{manufacture: "Rig Manufacture", reverse: ["Minmatar Invention Principles"]}`; один такий предмет достатньо.
  - `familyReach` містить сімейство реверсу блюпрінта навіть коли блюпрінт є на ринку.
  - `evaluateSkillsValue` на фікстурі з профілем «усе 0»: варіант `"Rig Manufacture"/"553"` має `gain.perDay > 0`, `sp > 0`; при порожньому `meta` — `sp === null`, `lines = {0,0}`; `omegaIsk === null` без книги PLEX.
- [ ] **Step 2:** `npx vitest run src/domain/skillsValue.test.ts` → FAIL.
- [ ] **Step 3:** реалізувати.
- [ ] **Step 4:** → PASS; `npm run typecheck`.
- [ ] **Step 5:** Перевірка на реальних даних: тимчасовий скрипт (не комітити) через `npx vite-node` на `public/data` з профілем «усе 0», лініями 10/5 — топ варіантів має містити Capital Module / Capital Rig / Rig Manufacture (як у разовому звіті); час ≤ 60 с. Записати час у повідомлення коміту.
- [ ] **Step 6:** `git commit -m "feat(skills-value): evaluate skill upgrades and kits"`

### Task 5: Воркер і хук

**Files:**
- Create: `src/workers/skillsValue.worker.ts`, `src/store/useSkillsValue.ts`

**Interfaces:**
- Consumes: `evaluateSkillsValue`, `SkillsValueInput`, `SkillsValueResult` (Task 4).
- Produces:
  - повідомлення воркеру: `{ type: "run"; input: SkillsValueInput }`; від воркера: `{ type: "progress"; done: number; total: number } | { type: "done"; result: SkillsValueResult } | { type: "error"; message: string }`
  - `useSkillsValue(input: SkillsValueInput | null): { result: SkillsValueResult | null; progress: { done: number; total: number } | null; error: string | null; run: () => void }` — запуск автоматично при зміні ключа входу (рівні, станція, лінії, комісії, базис, оверрайди, дата книг) і кнопкою; попередній воркер `terminate()` при новому запуску й при розмонтуванні.

- [ ] **Step 1:** воркер: `new Worker(new URL("../workers/skillsValue.worker.ts", import.meta.url), { type: "module" })`; винятки → `{type:"error"}`.
- [ ] **Step 2:** `npm run build` → без помилок, у `dist/assets` є окремий чанк воркера.
- [ ] **Step 3:** `git commit -m "feat(skills-value): run the evaluation in a web worker"`

### Task 6: Сторінка, маршрут, лінії реверсу, uk/en тексти

**Files:**
- Create: `src/pages/SkillsValuePage.tsx`, `src/store/reverseLines.ts`, `src/components/ValueBars.tsx`
- Modify: `src/main.tsx` (маршрут `skills-value`), `src/components/AdvancedControl.tsx` (кнопка, `onPage`), `src/store/skillProfile.tsx` (`isSet: boolean` — чи є ключ у `localStorage`; стає `true` після першого `setLevels`), `src/i18n/locales/uk.ts`, `src/i18n/locales/en.ts` (ключі `nav.skillsValue`, розділ `skillsValue`)

**Interfaces:**
- Consumes: `useSkillsValue` (Task 5), `loadSkillMeta` (Task 2), `useReverseLines`, `useProductionLines`, `useSkillProfile().isSet`, ті самі джерела даних, що `RatingPage` (`loadGameData`, `loadBooksSnapshot`, `loadSales`, `useFacilityData`, `usePickedBooks`, `useCorpBooks`, `usePrices`+`useManualPrices`, `useSaleFees().feeFraction`, `loadSellBasis`).
- Produces: `useReverseLines(): [number, (n: number) => void]` (як `useProductionLines`, ключ `ec-manufacturing:reverseLines:v1`); `ValueBars({ rows: { key: string; label: string; segments: { value: number; color: string; tip: string }[]; valueText: string }[] })`.

Вміст сторінки (за специфікацією, розділ «Інтерфейс»): попередження «профіль не заповнено» з посиланням на `#/skills`, якщо `!isSet`; рядок даних (угоди з/по, к-сть книг, комісія, станція) і фраза «прибуток рахується так, ніби весь попит наш»; поля «Лінії виробництва» / «Лінії реверсу» (`InputNumber` 1..50), «Перерахувати», `Progress`; картка поточного плану (ISK/день, ×30 поруч із Омегою, оборотні кошти, зайняті лінії); `ValueBars` топ-15 варіантів за `gain.perDay` і наборів (сегменти «поодинці» + «синергія»; кольори — токени antd `colorPrimary`/`colorWarning`); таблиця варіантів (з/до рівня, +ISK/день, SP, ISK/день на 100k SP, +оборотні кошти, +лінії, мітка «покриє Омегу», якщо `plan.perDay·30 ≥ omegaIsk` при `baseline.perDay·30 < omegaIsk`), розгортання — усі метрики, `top` і **кроки** того самого сімейства: приріст 553 → 554 і 554 → 555 (різниця `gain.perDay` і `sp` сусідніх цілей), щоб було видно, чи варто йти далі; перемикач «показувати варіанти без виграшу» (не зберігається); блок «Методика». Таблиці `scroll={{ x: "max-content" }}`.

- [ ] **Step 1:** `reverseLines.ts`, `isSet` у профілі, маршрут і кнопка в шестерні (`ExperimentOutlined`/`RiseOutlined`), тексти uk/en.
- [ ] **Step 2:** сторінка й `ValueBars`.
- [ ] **Step 3:** `npm run typecheck && npx vitest run` → OK.
- [ ] **Step 4:** ручна перевірка (`npm run dev`, `#/skills-value`): (а) порожній профіль → попередження; (б) профіль з кількома скілами на 0 → таблиця з варіантами, прогрес-бар рухається, інтерфейс не завмирає; (в) світла й темна теми читаються; (г) ширина 375 px — без горизонтальної прокрутки сторінки.
- [ ] **Step 5:** `git commit -m "feat(skills-value): skills value page"`

### Task 7: Решта локалей

**Files:** `src/i18n/locales/{de,es,fr,it,ja,ko,pl,pt,tr,zh}.ts`

- [ ] **Step 1:** перекласти ключі `nav.skillsValue` і `skillsValue.*` з `uk.ts` у кожну локаль (структура ключів — як в `uk.ts`).
- [ ] **Step 2:** `npm run typecheck && npx vitest run` (якщо є тест на однаковість ключів — PASS).
- [ ] **Step 3:** `git commit -m "i18n(skills-value): translations"`

### Task 8: Документація й фінальна перевірка

**Files:** `CLAUDE.md` (новий розділ «Цінність скілів (`#/skills-value`, рішення користувача 2026-12-14)»: модель, дві черги, цілі 553/554/555, SP-формула, лінії від скілів, оборотні кошти, Омега 170 PLEX, «весь попит наш», нові файли `skills_catalog.json`/`skill-jobs.json`; згадка в розділі «Файли» і в списку сторінок шестерні)

- [ ] **Step 1:** оновити CLAUDE.md.
- [ ] **Step 2:** `npm run format && npm run format:check && npm run typecheck && npm test && npm run build` → усе OK.
- [ ] **Step 3:** `node scripts/scan-calc.mjs` (змінено `tree.ts`) → exit 0, без нових регресій.
- [ ] **Step 4:** `git commit -m "docs: skills value page"`

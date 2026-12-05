# Migrate game data to echoes.mobi v1 — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Restore the calculator's data source (the old `/api/v2/*` was retired on 2026-10-28) by switching to echoes.mobi's new static dataset, and switch the skill math to the game's real formula, checked against echoes.mobi `/estimate`.

**Architecture:** The browser loads echoes.mobi `/data/*.json` live; `scripts/fetch-data.mjs` keeps a CI/local fallback snapshot by downloading the new static files from `https://echoes.mobi/data/*.json` into `public/data/`. `src/api/client.ts` becomes a pure normalizer (`normalizeGameData`) that maps those files to the **existing** `GameData`/`Recipe` domain types. The domain modules (tree/optimize/rating) stay as they are, apart from the new skill formula and two small fixes.

**Tech Stack:** Vite + React + TypeScript, Ant Design, Vitest.

**Spec:** this plan (the "Data facts" section below is the spec; every number in it was checked against live echoes.mobi responses on 2026-12-05).

## Data facts (source of truth for this plan)

Static files (CORS `*`, `cache-control: max-age=86400`, browser `User-Agent` recommended):

| File (`https://echoes.mobi/data/…`) | Shape used |
|---|---|
| `blueprints.json` | `{ blueprints: [{ blueprint_type_id, product_type_id, icon_id, category_id, group_id, output_num, base_money, base_time, material_amend_att, groups: [{ key, materials: [{ type_id, icon_id, base_qty }] }] }] }` — 1909 recipes |
| `re-recipes.json` | `{ recipes: [{ product_type_id, icon_id, category_id, group_id, relic_type_id, relic_num, modules[], components[], datacores[] (each {type_id,num,icon_id}), pass_rate, output_num, base_money, base_time }] }` — 1443 recipes; 0 overlap with blueprint products |
| `prices.json` | `{ fetched_at, prices: { "<type_id>": { avg, avg_no_outliers } } }` |
| `skills.json` | `{ material_floor: 75, by_material_attr: { "<attr>": { material_base: 150, skills: [{ skill_id, tier, material_reduction_per_level[5], time_fraction_per_level[5] }] } } }` |
| `names.en.json` | `{ items: {id→name}, categories: {id→name}, groups: {id→name}, species: {key→name} }` — skill names are in `items` too (e.g. `49510000032` → "Dreadnought Manufacture") |
| `items.json` | `{ "<type_id>": { icon_id } }` |

Formulas (verified against `GET /api/v1/blueprints/60701000201/estimate` for Naglfar):
- **Material amend %** = `max(material_floor, material_base − Σ material_reduction_per_level[level−1])`. Untrained = 150, max skills for Naglfar = 150−20−15−5−5−5−5 = 95. Blueprints whose `material_amend_att` is missing from `by_material_attr` (15 of them, e.g. Module Calibration Kits) have no skills and amend 150.
- **Quantity per run** = `ceil(base_qty × amend/100)`; **total** = per-run × runs. Naglfar, Capital Ship Maintenance Bay `base_qty 5`: untrained 8, max skills 5, skills `{Dreadnought 3, Adv Dreadnought 1, Capital Ship 4}` × 3 runs → 7 per run, **21 total** (job-level rounding would give 20).
- **Time** = `ceil(base_time × Π(1 + time_fraction_per_level[level−1]))` — multiplicative. Naglfar `base_time 2400000`: max skills → `895796`; skills {3,1,4} → `2030400` per run.
- **Job cost** = `base_money` (no blueprint uses money skills; `money_amend_att 1700` has no entry).
- Quantities, time and cost in the new data are the **untrained base**, not max-skill values as the old CLAUDE.md assumed.
- Reverse-engineering inputs = `relic_type_id × relic_num` (consumed, `role: "relic"`) + `modules` + `components` + `datacores`. The Naglfar Blueprint RE needs 64 × Minmatar Dreadnought Debris, 100 × 2 datacores, and has `pass_rate 0.4`.
- Capital components are the products whose blueprint has `group_id 1200050` ("Capital Ship Components"); the old string `"Capital Construction Components"` no longer exists.
- Icons: `https://echoes.mobi/api/icons/{icon_id}.webp`.

## Decisions (confirm in review)

- **D1 — per-run rounding (confirmed by user).** Revert the manufacture branch of `bf2180e` (which rounded per job, based on how EVE **Online** works) to per-run rounding, because echoes.mobi `/estimate` says it returns "the numbers the in-game screen shows".
- **D2 — live first, snapshot as fallback (confirmed).** The browser loads `https://echoes.mobi/data/*.json` directly (CORS `*`, ~700 KB gzipped, ~0.4 s in parallel) with `cache: "no-cache"` (revalidates, cheap 304). If any live file fails, it loads the whole set from the same-origin CI snapshot `public/data/` instead (never mixes sources). CI keeps refreshing the snapshot every 6 h.
- **D3 — drop the `localStorage` game-data cache.** The new files total about 7 MB, which is over the localStorage quota, so they would not fit anyway. Same-origin static files are already cached by the browser over HTTP. Remove the stale `ec-manufacturing:gamedata:v3` key on load.
- **D4 — manual ME override now means the game's amend %** (75–150, where 150 = untrained), instead of "100 = blueprint". Old persisted values are not migrated (the field is session state).
- **D5 — price** = `avg_no_outliers ?? avg`, only when > 0 (the same rule echoes.mobi uses). Base prices are not used.
- **Out of scope:** live orderbook prices, RE skills/decryptors, localized item names.

## Global Constraints

- Domain types `GameData`, `Recipe`, `Material`, `Skill` keep their existing field names. Only the fields listed in Task 2 are added.
- Skill keys stay **English skill names**, so the persisted levels (`607db01`) and the name-based Advanced/Expert prerequisite logic keep working.
- Item IDs are unchanged (`product_type_id` == old `item_id`), so the persisted selected item (`cd146f5`) and the Supabase `prices` overrides keep working.
- All user-facing copy changes go into all 12 locale files in `src/i18n/locales/`.

## Review Focus

1. A recipe material with no name in `names.en.json` → shown as `#<id>`, never crashes (Task 3 test).
2. A blueprint whose `material_amend_att` is absent from `skills.json` → amend 150, `skills: []`, no skills panel entries (Task 3 test).
3. A material with no price → `priceKnown: false` and contributes 0, as before (existing tree tests must still pass).
4. Skill levels persisted from the old version under names that no longer exist → ignored silently (Task 2 test: an unknown name in `levels` does not change the amend).
5. `fetch-data.mjs` gets HTML or an error JSON (for example the "retired" message) instead of the expected object → exits non-zero, so the CI build fails loudly instead of deploying empty data (Task 1 check).

---

### Task 1: Snapshot script downloads the new static files

**Files:**
- Modify: `scripts/fetch-data.mjs`

**Interfaces:**
- Produces: `public/data/{blueprints,re-recipes,prices,skills,names.en,items}.json` — raw copies of the echoes.mobi files (same names).

- [ ] **Step 1:** Replace `BASE`/`ENDPOINTS` with `BASE = "https://echoes.mobi/data"` and a map `file → required top-level key`: `blueprints.json→"blueprints"`, `re-recipes.json→"recipes"`, `prices.json→"prices"`, `skills.json→"by_material_attr"`, `names.en.json→"items"`, `items.json→null` (non-empty object). Validation throws `GET <file> → missing "<key>"` if the response is not an object with that key. Write the raw text unchanged, without `JSON.stringify` of the parsed value. Keep the UA header, `--if-missing`, and exit 1 on error. Rewrite the header comment: the data now comes from echoes.mobi `/data`, the old v2 API was retired on 2026-10-28, CORS is open but we keep the snapshot (D2).
- [ ] **Step 2: Verify:** run `rm -rf public/data && npm run fetch-data`. Expected: 6 lines `fetch-data: <file> ← <bytes>`, exit 0. Then temporarily change one required key to `"nope"`, run again, and confirm the script exits 1 with the missing-key message. Revert the change.
- [ ] **Step 3: Commit:** `git commit -m "fix(data): snapshot echoes.mobi /data files (v2 API retired)"`

### Task 2: Skill math = the game's amend formula

**Files:**
- Modify: `src/api/types.ts`, `src/domain/skills.ts`
- Test: `src/domain/skills.test.ts`

**Interfaces:**
- Produces on `Recipe`: `groupId: number`, `materialBase: number` (150), `materialFloor: number` (75). `materials[].quantity` and `manufactureTime` now mean the **untrained base**.
- Produces in `skills.ts`:
  - `materialAmend(recipe: Recipe, levels: SkillLevels, skillByName: Map<string, Skill>): number` → `max(recipe.materialFloor, recipe.materialBase − combineEfficiency(...))`.
  - `materialFactor(recipe, levels, skillByName, meOverride: number | null): number` (same signature) → `(meOverride ?? materialAmend(...)) / 100`.
  - `effectiveQuantity(baseQuantity, recipe, levels, skillByName, meOverride = null): number` (same signature) → `Math.ceil(baseQuantity × materialFactor(...))`. Per run.
  - `effectiveTime(recipe, levels, skillByName): number` (same signature) → `Math.ceil(recipe.manufactureTime × combineTimeMultiplier(...))`.
  - Removed: `skillEfficiencyFactor`, `maxLevels`.

- [ ] **Step 1: Rewrite the fixtures and tests in `skills.test.ts`** with the Naglfar numbers. The skills are named `"Dreadnought Manufacture"` / `"Advanced Dreadnought Manufacture"` / `"Expert Dreadnought Manufacture"` / `"Capital Ship Manufacture"` / `"Advanced Capital Ship Manufacture"` / `"Expert Capital Ship Manufacture"`, with the efficiency/time arrays from Data facts (Dreadnought: `[4,8,12,16,20]` / `[0,-0.05,-0.1,-0.15,-0.2]`; Advanced Dreadnought: `[3,6,9,12,15]` / same time; Expert Dreadnought: `[1..5]` / same time; the three Capital Ship tiers: `[1..5]` / `[0,0,-0.03,-0.06,-0.1]`). Recipe: `manufactureTime 2400000`, `materialBase 150`, `materialFloor 75`, material `quantity 5`. Tests:
  - all levels 0 → `materialAmend` 150, `effectiveQuantity(5)` 8, `effectiveTime` 2400000
  - all levels 5 (default, empty map) → amend 95, qty 5, time 895796
  - `{Dreadnought 3, Advanced Dreadnought 1, Capital Ship 4}`, the others 0 → amend 131, qty 7, time 2030400
  - floor: a recipe with `materialBase 80` at max → amend 75
  - `meOverride 120` → factor 1.2 regardless of levels
  - an unknown skill name in `levels` and an unknown name in `recipe.skills` → no effect
  - keep the existing prerequisite/unlock tests unchanged.
- [ ] **Step 2:** `npx vitest run src/domain/skills.test.ts` → FAIL (missing fields/functions).
- [ ] **Step 3:** Add the `Recipe` fields to `types.ts` and implement the `skills.ts` changes above. Update the doc comments: the base is untrained and quantities are rounded per run. Fix the compile errors in other test fixtures by adding `groupId: 0, materialBase: 150, materialFloor: 75` (tree/optimize/rating tests may then fail; Task 4 handles that).
- [ ] **Step 4:** `npx vitest run src/domain/skills.test.ts` → PASS.
- [ ] **Step 5: Commit:** `feat(skills): game material-amend formula (base 150, floor 75, multiplicative time)`

### Task 3: Normalizer for the new files

**Files:**
- Modify: `src/api/client.ts`, `src/api/types.ts` (`iconUrl`)
- Create: `src/api/normalize.ts`, `src/api/normalize.test.ts`

**Interfaces:**
- Consumes: the Task 2 `Recipe` fields.
- Produces: `normalizeGameData(raw: RawBundle): GameData` in `normalize.ts`, where `RawBundle = { blueprints, reRecipes, prices, skills, names, items }` hold the parsed files (raw interfaces declared in `normalize.ts`). `loadGameData(forceRefresh?: boolean): Promise<GameData>` keeps its signature.

Mapping rules:
- Blueprint → `Recipe { itemId: product_type_id, blueprintId: blueprint_type_id, name: items[product] ?? "#id", categoryName: categories[category_id] ?? "#id", groupName: groups[group_id] ?? "#id", groupId: group_id, kind: "manufacture", outputNumber: output_num || 1, manufactureCost: base_money, manufactureTime: base_time, passRate: 1, skills: names of by_material_attr[material_amend_att].skills (skip ids without a name), materialBase: that attr's material_base ?? 150, materialFloor: skills.material_floor ?? 75, materials: groups.flatMap → { id: type_id, name: items[id] ?? "#id", type: species[group.key] ?? group.key, quantity: base_qty } }`.
- RE → the same, with `kind: "reverse"`, `blueprintId: 0`, `passRate: pass_rate || 1`, `skills: []`, and materials in this order: relic (`type "Relic"`, quantity `relic_num`), modules (`species.module`), components (`species.component`), datacores (`type "Datacore"`).
- `skillByName`: one `Skill { name, efficiency: material_reduction_per_level, time: time_fraction_per_level }` per skill across all attrs (the first one wins).
- `priceByItemId`: rule D5. `iconByItemId`: from `items.json`, then blueprint/RE/material `icon_id` for ids not yet set. `craftables`: one per recipe, sorted by name. `fetchedAt`: `Date.parse(prices.fetched_at)` or `Date.now()`.
- `iconUrl(id)` → `https://echoes.mobi/api/icons/${id}.webp`.

- [ ] **Step 1: Write `normalize.test.ts`** with a hand-written fixture of about 30 lines: one Naglfar blueprint (2 materials, one of them with an id missing from `names`), one capital-component blueprint (`group_id 1200050`), one blueprint with an unknown `material_amend_att`, the Naglfar-Blueprint RE recipe (relic 64, two datacores, pass 0.4), prices with one `avg_no_outliers`, one `avg`-only and one `0`. Assert:
  - the Naglfar recipe fields (blueprintId `60701000201`, skills include `"Dreadnought Manufacture"`, `materialBase` 150, material `type "Components"`, the unnamed material `name "#<id>"`)
  - the unknown attr → `skills: []`, `materialBase: 150`
  - RE materials `[relic×64 "Relic", datacore×100, datacore×100]`, `kind "reverse"`, `passRate 0.4`
  - prices: `avg_no_outliers` is used, the avg-only one is used, the price-0 item is absent
  - `craftables` sorted, with ids = product ids
  - `skillByName.get("Dreadnought Manufacture").efficiency` = `[4,8,12,16,20]`.
- [ ] **Step 2:** `npx vitest run src/api/normalize.test.ts` → FAIL.
- [ ] **Step 3:** Implement `normalize.ts`. Rewrite `client.ts` into: `loadBundle(base: string, cache: RequestCache): Promise<RawBundle>` loading the 6 files in parallel; `loadGameData` tries `loadBundle("https://echoes.mobi/data", forceRefresh ? "reload" : "no-cache")`, on any error falls back to `loadBundle(`${import.meta.env.BASE_URL}data`, "default")` (D2); then call `normalizeGameData`, and run `localStorage.removeItem("ec-manufacturing:gamedata:v3")` inside a try (D3). Delete the old raw types and the cache code.
- [ ] **Step 4:** `npx vitest run src/api/normalize.test.ts` → PASS; `npm run typecheck` → no errors.
- [ ] **Step 5: Commit:** `feat(data): normalize echoes.mobi v1 static files into GameData`

### Task 4: Tree — per-run rounding (D1) and capital components by group

**Files:**
- Modify: `src/domain/tree.ts`, `src/domain/tree.test.ts`, `src/domain/optimize.test.ts`, `src/domain/rating.test.ts`

**Interfaces:**
- Produces: `CAPITAL_COMPONENTS_GROUP_ID = 1200050` exported from `tree.ts`, replacing `CAPITAL_COMPONENT_TYPE`.

- [ ] **Step 1: Test** in `tree.test.ts`: replace the per-job rounding test from `bf2180e` with `"manufacture rounds materials per run"`: base qty 5, amend 131 (via `materialEfficiency: 131`), desiredQty 3 → child quantity **21**. Add `"capital component discount applies by recipe groupId"`: a child recipe with `groupId 1200050`, `capComponentCostReduction 10`, `manufactureCost 1000` → child `jobCost 900`; the same with `groupId 1` → 1000.
- [ ] **Step 2:** `npx vitest run src/domain` → the new tests FAIL.
- [ ] **Step 3:** In `buildNode`, set the manufacture `childQty = effectiveQuantity(m.quantity, r, levels, data.skillByName, materialEfficiency) * runs` (reverse stays `ceil(m.quantity × attempts)`). Set `costFactor` from `r.groupId === CAPITAL_COMPONENTS_GROUP_ID`. Update the existing test fixtures/expectations that assumed "blueprint qty = max skills" or ME "100 = blueprint". Each changed expectation must follow from the Data-facts formulas; do not just copy the new output.
- [ ] **Step 4:** `npm test` → all PASS.
- [ ] **Step 5: Commit:** `fix(tree): per-run material rounding and capital components by group id`

### Task 5: ME override UI uses the game's amend %

**Files:**
- Modify: `src/components/SkillsPanel.tsx`, all 12 `src/i18n/locales/*.ts`

- [ ] **Step 1:** In the `InputNumber`, set `min={75}` and `max={150}`. In the skills list line `levelInfo`, keep `−{{eff}}` (it is the amend points removed). Change `skills.materialEfficiencyTooltip` to — uk: `"Ефективність матеріалів як у грі: 150% = без скілів, мінімум 75%. Задане число перекриває скіли для КІЛЬКОСТІ матеріалів; час job далі рахується за скілами."`; en: `"In-game material efficiency: 150% = untrained, minimum 75%. A value here overrides skills for material QUANTITY; job time still follows skills."`; the other 10 locales get translations of the en text. In `capDiscountTooltip`, replace "Capital Construction Components" with "Capital Ship Components".
- [ ] **Step 2: Verify:** `npm run typecheck` and `npm test` → pass.
- [ ] **Step 3: Commit:** `feat(ui): material efficiency override in game amend %`

### Task 6: End-to-end check against echoes.mobi and docs

**Files:**
- Modify: `CLAUDE.md`, `README.md` (only the data-source lines)

- [ ] **Step 1: Verify the build:** `npm run build` → success.
- [ ] **Step 2: Verify against the source:** `npm run dev`, open the calculator, pick Naglfar, 1 unit, all skills at 5, everything in "buy" mode. Compare the 13 component quantities and the job time with `curl -s -A "Mozilla/5.0" "https://echoes.mobi/api/v1/blueprints/60701000201/estimate?skills=49510000032:5,49510000033:5,49510000034:5,49510000038:5,49510000039:5,49510000040:5"` (expected: Maintenance Bay 5, Siege Array 14, Turret Hardpoint 16, time 895796 s ≈ 10 d 8 h 49 m). Repeat with all skills at 0 (Maintenance Bay 8, Siege Array 21). Then open the Rating page: it renders and lists non-zero profits.
- [ ] **Step 3:** Update `CLAUDE.md`:
  - replace the "Джерело даних", "Ключові ендпоінти", "Структура блюпрінта" and "Скіли індустрії" sections with the Data-facts content and the D1–D5 decisions;
  - remove the "max-skill quantities" formula;
  - add the market orderbook endpoint (`/api/market/orderbook/{type_id}/sellers?page=N`: live, sorted by price, `npc` orders, `summary` is an older sweep, `source:"stored", reason:"refused"` = no data) as a pointer for the next feature.
- [ ] **Step 4: Commit:** `docs: echoes.mobi v1 data source and skill formula`

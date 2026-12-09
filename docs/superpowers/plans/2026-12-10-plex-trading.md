# PLEX Trading Analytics Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Hourly PLEX order-book ticks in Supabase plus a `#/plex` page: current signal vs trend, 6-year trend chart,
seasonality, and a fee-aware backtest answering "is trading PLEX worth it".

**Architecture:** A standalone hourly GitHub Actions job (`scripts/fetch-plex.mjs`, pure tick logic in
`scripts/plex-tick.mjs`) pages the full PLEX book and writes one row per run to `plex_ticks`; order state for sales
lives in `plex_state` (service-role only). The site reads ticks (anon) and the echoes.mobi weekly history (live →
`public/data/plex-history.json` snapshot), and all math is pure functions in `src/domain/plex*.ts`.

**Tech Stack:** Node 20 ESM scripts, Vite + React + TS, Ant Design, vitest, Supabase (REST / supabase-js), own SVG
charts (`components/charts/chartKit.tsx`), i18next (12 locales).

**Spec:** `docs/superpowers/specs/2026-12-10-plex-trading-design.md`

## Global Constraints

- Tracked ids: `PLEX_IDS = [28007000000]` only (related packs/Omega have 0 market orders).
- Fees: backtest/break-even use `useSaleFees().feeFraction` when `fees.enabled`, else
  `saleFeeFraction({ ...DEFAULT_SALE_FEES, enabled: true })` (12% + 1% = 0.13). Never 0.
- "Probable" sales are shown only; never enter signal, trend or backtest.
- Weekly history and our ticks are not merged for the backtest; spliced only for "Now"/chart, seam marked.
- Every number with thin data shows "мало даних" (+ date when it will be ready) instead of a value.
- No real-money conversion; no event markers; no forecasting models.
- UI strings via i18n in **all 12** locale files (`src/i18n/locales/*.ts`); Ukrainian is authoritative, others translated.
- Prettier (`npm run format`), commits without Claude co-author lines (user memory).
- Workflow cron `17 * * * *`, `timeout-minutes: 10`; env `SUPABASE_URL: ${{ vars.VITE_SUPABASE_URL }}`,
  `SUPABASE_SERVICE_ROLE_KEY: ${{ secrets.SUPABASE_SERVICE_ROLE_KEY }}`.

## Review Focus

1. echoes.mobi slow/offline (`source:"stored"` or a page failing mid-book) → tick written with `stale: true` /
   `fill`,`sold` null, state of that item not advanced (no fake sales on the next run). Test in Task 2.
2. No ticks yet / Supabase not configured → page still shows weekly history, trend, month seasonality, backtest;
   "Now" falls back to the weekly series with a "дані з тижневої історії" note. Test in Task 5 (`spliceDaily` with `[]`).
3. Weekly history endpoint down and snapshot missing → page shows ticks only, no crash, backtest section says
   "немає історії". Test in Task 4 (`loadPlexHistory` fallbacks → empty).
4. Gaps in hourly ticks (GitHub skips cron runs) → daily aggregation uses the days present; changes 24h/7d/30d use the
   nearest tick at or before the target time, null if none within 2× the window. Test in Task 5.
5. Open position at the end of a backtest → valued at net sale price, counted as a (marked) trade in win rate. Test
   in Task 7.

---

### Task 1: Supabase tables (idempotent schema)

**Files:**
- Modify: `supabase/schema.sql`

- [ ] **Step 1:** Make every existing `create policy` in `schema.sql` re-runnable: precede each with
  `drop policy if exists "<name>" on public.<table>;` (the user hit `42710 policy "anon read prices" already exists`).
- [ ] **Step 2:** Append:

```sql
-- PLEX ticks: one row per item per hourly run (scripts/fetch-plex.mjs). Anyone reads; only CI (service role) writes.
create table if not exists public.plex_ticks (
  type_id  bigint not null,
  at       timestamptz not null,
  ask      double precision,           -- cheapest player sell order
  fill     jsonb,                      -- {"100": avg, "1000": avg, "10000": avg|null}
  units    bigint,                     -- player units on all pages
  orders   integer,                    -- player orders on all pages
  sold     bigint,                     -- confirmed sales since the previous tick (null = unknown)
  probable bigint,                     -- vanished orders' remaining units
  vwap     double precision,           -- of confirmed sold units
  stale    boolean not null default false,
  primary key (type_id, at)
);
alter table public.plex_ticks enable row level security;
drop policy if exists "anon read plex_ticks" on public.plex_ticks;
create policy "anon read plex_ticks" on public.plex_ticks for select to anon using (true);

-- Last seen PLEX orders, for sales between runs. No policies: anon can't see it.
create table if not exists public.plex_state (
  id         integer primary key default 1,
  state      jsonb not null,
  updated_at timestamptz not null default now()
);
alter table public.plex_state enable row level security;
```

- [ ] **Step 3: Commit** — `git commit -m "feat(plex): supabase tables, re-runnable schema"`. Tell the user to run
  the whole `schema.sql` in the Supabase SQL editor (now safe to re-run).

### Task 2: Pure tick logic

**Files:**
- Create: `scripts/plex-tick.mjs`
- Test: `scripts/plex-tick.test.ts`

**Interfaces:**
- Produces:
  - `FILL_DEPTHS = [100, 1000, 10000]`
  - `RawOrder` = echoes.mobi order object (`order_id, bid, price, vol_remaining, vol_entered, issue_date, npc,
    vol_remaining_unlimited, vol_entered_unlimited`).
  - `PrevOrders = Record<string, [sold: number, issuedS: number, price: number, remaining: number]>`
  - `buildTick({ typeId, nowIso, orders: RawOrder[] | null, complete: boolean, stale: boolean, prev: PrevOrders | null,
    prevAt: string | null })
    → { tick: PlexTickRow, nextOrders: PrevOrders | null }` where `PlexTickRow = { type_id, at, ask, fill, units,
    orders, sold, probable, vwap, stale }` (column names of `plex_ticks`). `nextOrders` null = keep the previous state.

Rules (only player sell orders: `bid === 0`, `price > 0`, not NPC/unlimited):
- `ask` = min price; null without orders.
- `fill[d]` = average price walking the price-sorted book for `d` units; null if total units < d or `!complete`.
- `units`, `orders` = sums over the book; null if `!complete`.
- Sales only when `complete && !stale && prev`: `sold` = Σ over known orders of `max(0, sold_now − sold_prev)` +
  `sold` of new orders issued after the previous run (`issued > Date.parse(prevAt)/1000`); `vwap` from those at each order's price; `probable` = Σ remaining of vanished orders
  younger than `EXPIRY_GUARD_S` (import from `./sales-tracker.mjs`). Otherwise `sold/probable/vwap` null and
  `nextOrders` null (except: no `prev` but complete & not stale → nextOrders built, sales null = first run).

- [ ] **Step 1: Write failing tests** (`describe("buildTick")`):
  - `first run: ask/fill/units set, sold null, nextOrders built`
  - `fill walks the book`: orders 60@10, 100@20 → `fill["100"] = (60*10+40*20)/100 = 14`, `fill["1000"] = null`
  - `sold = increment of known order + new order after prev run`: prev `{1:[5,…]}`, now order 1 sold 8, order 2 issued
    after prevAt sold 3 → `sold 6`, `vwap` = weighted by their prices
  - `vanished young order → probable = its remaining; expired-age order ignored`
  - `incomplete book → fill/units/orders/sold null, nextOrders null, ask still set`
  - `stale → sold null, nextOrders null, stale true`
  - `ignores NPC and bid orders`
- [ ] **Step 2:** `npx vitest run scripts/plex-tick.test.ts` → FAIL (module missing).
- [ ] **Step 3:** Implement `buildTick` in `scripts/plex-tick.mjs` (JSDoc types, like `sales-tracker.mjs`).
- [ ] **Step 4:** Re-run → PASS.
- [ ] **Step 5: Commit** — `feat(plex): pure tick builder`

### Task 3: Hourly fetch job + workflow

**Files:**
- Create: `scripts/fetch-plex.mjs`, `.github/workflows/plex.yml`

**Interfaces:**
- Consumes: `buildTick`, `FILL_DEPTHS` (Task 2).
- State row `plex_state.state` = `{ at: string, items: Record<typeId, PrevOrders> }`.

- [ ] **Step 1:** `fetch-plex.mjs`: for each id in `PLEX_IDS`, fetch `…/orderbook/{id}/sellers?page=N` from 0 while
  `has_more`, max 60 pages, sequentially; retry/backoff copied from `fetch-orderbook.mjs` `fetchJson` (6 retries,
  60 s timeout, Retry-After). `stale` = any page `source === "stored"`; `complete` = reached `has_more: false`. Global
  budget 8 min → stop paging, `complete=false`. Load state via REST (`GET /rest/v1/plex_state?id=eq.1`, service key
  headers as in `track-sales.mjs`); load failure → still insert ticks with sales null and **do not** save state.
  Insert ticks with `POST /rest/v1/plex_ticks` (`Prefer: resolution=ignore-duplicates`), upsert state
  (`on_conflict=id`). `--dry-run` prints tick JSON and writes nothing. Exit 1 only if no tick could be built at all.
- [ ] **Step 2:** Run `node scripts/fetch-plex.mjs --dry-run` → prints one tick with `ask≈8.5e6`, `orders≈220`,
  `stale:false`, `complete` pages ~22.
- [ ] **Step 3:** `.github/workflows/plex.yml`: `on: schedule: cron "17 * * * *"` + `workflow_dispatch`;
  `timeout-minutes: 10`; checkout, setup-node 20 (as in the deploy workflow), `node scripts/fetch-plex.mjs` with the env from
  Global Constraints. No npm ci needed (no deps) — verify the script imports only Node built-ins and local `.mjs`.
- [ ] **Step 4: Commit** — `feat(plex): hourly order-book job`

### Task 4: Weekly history snapshot + loaders

**Files:**
- Modify: `scripts/fetch-data.mjs`
- Create: `src/api/plexHistory.ts`, `src/api/plexTicks.ts`, `src/domain/plexTypes.ts`
- Test: `src/api/plexHistory.test.ts`

**Interfaces:**
- Produces (`plexTypes.ts`): `PLEX_ID = 28007000000`; `PricePoint = { t: number /* ms UTC */; price: number }`;
  `PlexTick = { at: number; ask: number | null; fill: Record<string, number | null> | null; units: number | null;
  orders: number | null; sold: number | null; probable: number | null; vwap: number | null; stale: boolean }`.
- `parsePlexHistory(raw: unknown): { updatedAt: number | null; weekly: PricePoint[] }` — from `{updated_at, points:
  [[date, avg, avgNoOutliers]]}`, uses `points[i][2] ?? [1]`, sorted, drops non-positive.
- `loadPlexHistory(): Promise<{ updatedAt: number | null; weekly: PricePoint[] }>` — live
  `https://echoes.mobi/api/market/history/28007000000` → `data/plex-history.json` → empty (pattern of `loadWeeklyPrices`).
- `fetchPlexTicks(sinceMs?: number): Promise<PlexTick[]>` — `getClient()` from `api/prices.ts`, `plex_ticks`
  for `PLEX_ID`, ordered by `at`, paginated by 1000; `[]` when `!pricesConfigured()` or on error.

- [ ] **Step 1:** `fetch-data.mjs`: after the data files, fetch the history URL into `public/data/plex-history.json`;
  failure logs a warning and does **not** exit 1.
- [ ] **Step 2: Failing tests:** `parsePlexHistory` sorts & maps dates to UTC ms; prefers no-outlier value; garbage →
  `{updatedAt:null, weekly:[]}`.
- [ ] **Step 3:** Implement; tests PASS.
- [ ] **Step 4: Commit** — `feat(plex): weekly history and tick loaders`

### Task 5: Series, trend, signal

**Files:**
- Create: `src/domain/plexSeries.ts`
- Test: `src/domain/plexSeries.test.ts`

**Interfaces:**
- `dailyFromTicks(ticks: PlexTick[]): PricePoint[]` — per UTC day mean of non-null `ask` (non-stale preferred; stale
  used only if a day has nothing else); `t` = day start.
- `spliceDaily(weekly: PricePoint[], daily: PricePoint[]): { series: PricePoint[]; seam: number | null }` — each
  weekly point expanded to 7 daily points up to the last weekly date; then `daily` points after it. `seam` = first
  daily `t` used, null if none. Either input empty → the other alone.
- `sma(values: number[], n: number): (number | null)[]`; `bands(values, n, k=2): { mid, upper, lower }` arrays.
- `signal(series: PricePoint[], n = 91): { z: number; level: "cheap" | "neutral" | "expensive"; mean: number } | null`
  — z of the last price vs last `n` days; `z ≤ −1` cheap, `≥ 1` expensive; null if fewer than 60 points.
- `trend(series: PricePoint[], fromMs: number): { slopePerMonth: number; line: PricePoint[] } | null` — least squares
  on `ln(price)` vs days; `slopePerMonth = exp(b × 30.44) − 1`; null if < 2 points.
- `changes(ticks: PlexTick[], now: number): { h24: number | null; d7: number | null; d30: number | null }` — relative
  change of `ask`, base = nearest tick at or before `now − window`, null if none within `2 × window` before.

- [ ] **Step 1: Failing tests:** splice of 2 weekly + 3 daily (lengths, seam); `spliceDaily([], [])` → empty, seam
  null; `signal` on flat series with last point −20% → cheap; < 60 points → null; `trend` on exact 1%/day exponential
  → `slopePerMonth ≈ 1.01^30.44 − 1`; `changes` with a 3-day hole → `h24` null, `d7` computed.
- [ ] **Step 2:** FAIL → implement → PASS.
- [ ] **Step 3: Commit** — `feat(plex): series, trend and signal`

### Task 6: Seasonality

**Files:**
- Create: `src/domain/plexSeasonality.ts`
- Test: `src/domain/plexSeasonality.test.ts`

**Interfaces:**
- `type Bucket = { key: number; meanDev: number | null; n: number }` (`meanDev` = mean of `price / trailing mean − 1`).
- `byMonth(weekly: PricePoint[]): Bucket[]` — 12 buckets (0..11); deviation vs trailing 13-week mean; `n` = distinct
  years; `meanDev` null if `n < 2`.
- `byDayOfMonth(ticks: PlexTick[]): { ready: boolean; readyAt: number | null; buckets: Bucket[] }` — deviation of each
  day's mean ask vs trailing 7-day mean of daily asks; 31 buckets; ready when daily span ≥ 60 days (`readyAt` =
  first day + 60 d).
- `byWeekday(ticks): same shape` — 7 buckets (0 = Monday), ready at 28 days.

- [ ] **Step 1: Failing tests:** synthetic weekly series with +10% every December over 3 years → December `meanDev ≈
  0.1`, `n = 3`; one year only → all null; `byDayOfMonth` on 30 days → `ready false`, `readyAt` = first + 60 d.
- [ ] **Step 2:** FAIL → implement → PASS.
- [ ] **Step 3: Commit** — `feat(plex): seasonality`

### Task 7: Backtest

**Files:**
- Create: `src/domain/plexBacktest.ts`
- Test: `src/domain/plexBacktest.test.ts`

**Interfaces:**
- `breakEven(fee: number): number` = `1 / (1 − fee) − 1` (0.13 → ≈ 0.1494).
- `type Strategy = "cash" | "hold" | "maCross" | "bollinger" | "dip"`.
- `type BacktestResult = { strategy: Strategy; finalMultiple: number; trades: number; winRate: number | null;
  maxDrawdown: number; openAtEnd: boolean }`.
- `backtest(weekly: PricePoint[], fee: number, s: Strategy, p?: Partial<Params>): BacktestResult` with
  `Params = { fast: 4, slow: 13, bandN: 13, bandK: 2, dipPct: 0.15, dipLookback: 26, takePct: 0.2 }`.
  All-in/all-out from 1 ISK; buy at `price`, sell at `price × (1 − fee)`; equity marked at net sale price;
  open position at the end sold at last net price and counted as a trade (`openAtEnd: true`).
  - `maCross`: buy when SMA(fast) crosses above SMA(slow), sell on cross below.
  - `bollinger`: buy when price < lower band, sell when price > upper band.
  - `dip`: buy when price ≤ (1 − dipPct) × max of last `dipLookback` weeks; sell when ≥ entry × (1 + takePct).
- `backtestAll(weekly, fee): BacktestResult[]` — all five in order.

- [ ] **Step 1: Failing tests:** `breakEven(0.13) ≈ 0.14943`; `cash` → 1, 0 trades; `hold` on +50% series with fee
  0.13 → `1.5 × 0.87`; `bollinger` on a sine wave (±30%) is > 1 after fees; on a ±5% sine it loses to `cash` (fee eats
  it); open position at end → `openAtEnd true`, counted; `maxDrawdown` of hold on 100→50→100 ≥ 0.5.
- [ ] **Step 2:** FAIL → implement → PASS.
- [ ] **Step 3: Commit** — `feat(plex): fee-aware backtest`

### Task 8: PLEX page, charts, navigation, i18n

**Files:**
- Create: `src/pages/PlexPage.tsx`, `src/components/charts/PlexTrendChart.tsx`, `src/components/charts/DeviationBars.tsx`
- Modify: `src/main.tsx` (route `plex`), `src/App.tsx` (`navKey` + `navItems` after `/cheap`, icon `DollarOutlined`),
  `src/i18n/locales/*.ts` (all 12: `nav.plex`, `plex.*`)

**Interfaces:**
- Consumes: Tasks 4–7; `useSaleFees()` for fee (Global Constraints); `shortNumber`/`format` helpers for ISK.

- [ ] **Step 1:** `PlexPage` loads `loadPlexHistory()` + `fetchPlexTicks()` once; sections (antd `Card`s):
  1. **Зараз** — ask, fill 1k/10k, changes 24h/7d/30d, units & orders, sold/day (Σ`sold` last 7 days ÷ days covered;
     probable shown separately), signal tag (green cheap / grey neutral / red expensive) + line
     "на {z}σ нижче/вище 13-тижневої середньої". No ticks → values from `spliceDaily` last point with note
     "дані з тижневої історії (від {date})".
  2. **Тренд** — `PlexTrendChart`: series line, SMA 4/13/26 weeks (28/91/182 days), bands (91, 2σ), trend line,
     vertical dashed seam line, segmented window 3/6/12 міс./усе (default 12 міс.), lin/log switch; caption with
     `slopePerMonth` as "%/міс.".
  3. **Циклічність** — `DeviationBars` for months (n per bar in tooltip; null → empty bar "мало даних"), day of month
     and weekday (not ready → "мало даних, з'явиться ≈ {readyAt}").
  4. **Чи варто торгувати** — break-even line ("потрібен рух ≥ {breakEven}% лише щоб вийти в нуль"), table of
     `backtestAll` (стратегія, результат %, кола, прибуткові %, макс. просідання), plain-words verdict: best non-cash
     strategy vs `cash`/`hold`; footnote on smoothed weekly averages and "минуле не гарантує".
- [ ] **Step 2:** Charts follow `PriceHistoryChart.tsx` conventions (SVG width `W`, `TipBox`, colors from `chartKit`).
- [ ] **Step 3:** i18n keys in all 12 locales; `npx tsc -b && npm test` → PASS; `npm run format`.
- [ ] **Step 4:** `npm run dev`, open `#/plex`; check with no Supabase ticks (empty) and with the dry-run tick pasted
  as mock if needed; screenshot desktop and mobile (< md bottom nav shows PLEX).
- [ ] **Step 5: Commit** — `feat(plex): PLEX page`

### Task 9: Docs

**Files:**
- Modify: `CLAUDE.md` (new section «PLEX», short: job, tables, page, decisions from the spec incl. "only PLEX —
  packs have no orders"), memory `plex-next.md` → mark shipped.

- [ ] **Step 1:** Write; **Step 2: Commit** — `docs: PLEX analytics`

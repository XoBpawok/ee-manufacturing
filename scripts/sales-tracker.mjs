// Pure logic of the sales tracker (scripts/track-sales.mjs runs it in CI).
//
// echoes.mobi has no traded-volume data, so sales are accumulated here: every CI run sees
// the first page of each item's sell orders (fetch-orderbook.mjs --orders-out), and units
// sold on an order between two runs = increase of its (entered − remaining). The result
// is a lower bound: orders that appear and sell out between runs, orders beyond the first
// page and the final sell-out of an order that vanished are not seen.

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Buckets older than this are dropped (the longest window is 30 days). */
export const KEEP_MS = 31 * DAY;
/** Reported windows: last 24 h, 7 days, 30 days. */
export const WINDOWS_MS = [DAY, 7 * DAY, 30 * DAY];
/**
 * A sell order lives 7 days. One that vanished at this age or older may have expired between
 * runs (they are 6 h apart), so its disappearance is not taken as a sale.
 */
export const EXPIRY_GUARD_S = 6.5 * 86_400;
/** Window of the real sale price (VWAP of every deal). */
const REAL_WINDOW_MS = 7 * DAY;

/**
 * @typedef {[number, number, number, number?, number?]} RawOrder
 *   [type_id, sold, issued_unix_s (−1 unknown), price, remaining] — price and remaining are
 *   absent in states/observations written before they were tracked
 * @typedef {[number, number, number, number]} RawBook
 *   [has_more 0|1, highest price on page 1, lowest price, units remaining on player orders of page 1]
 * @typedef {{
 *   fetched_at: string, failed: number[], orders: Record<string, RawOrder>,
 *   books?: Record<string, RawBook>,          // every item with sell orders (absent in older observations)
 * }} Observation
 * @typedef {number | [number, number, number, number, number]} Sold
 *   units sold — a bare number in buckets written before prices were tracked, else
 *   [units, priced units, ISK of the priced units, lowest price, highest price]
 * @typedef {{
 *   version: 1,
 *   started_at: string,                       // first run — the history covers time since then
 *   last_run: string,
 *   orders: Record<string, RawOrder>,         // orders seen on the last run
 *   buckets: Record<string, Record<string, Sold>>, // run hour (ISO) → type_id → sold
 *   probable?: Record<string, Record<string, Sold>>, // the same for probable sales (vanished orders)
 *   deals?: Record<string, Deal[]>,           // type_id → every priced sale (absent in older states)
 *   asks?: Record<string, AskPoint[]>,        // type_id → cheapest ask over time (absent in older states)
 * }} State
 * @typedef {[number, number, number]} AskPoint
 *   [run time unix_s, cheapest price (0 = no sell orders), player units remaining on page 1] —
 *   written when the price changes, or a day after the last point
 * @typedef {[number, number, number, number?]} Deal
 *   [run time unix_s, units, price, probable 0|1 (absent = 0)]: units one order sold between the
 *   previous run and this one, at the order's price — several buyers may hide in one deal, the
 *   game shows no single trades. Probable: the order vanished before it could expire, with
 *   `remaining` units — bought out, or cancelled (not distinguishable).
 */

/** @param {Sold | undefined} v @returns {[number, number, number, number, number]} */
function soldTuple(v) {
  if (v == null) return [0, 0, 0, Infinity, -Infinity];
  return typeof v === "number" ? [v, 0, 0, Infinity, -Infinity] : v;
}

/** Sum of two bucket entries; a bare number while no unit has a known price (the state is JSON: no Infinity). */
function addSold(a, b) {
  const x = soldTuple(a);
  const y = soldTuple(b);
  const r = [x[0] + y[0], x[1] + y[1], x[2] + y[2], Math.min(x[3], y[3]), Math.max(x[4], y[4])];
  return r[1] > 0 ? r : r[0];
}

/**
 * Folds one observation into the state; returns the new state (inputs are not mutated).
 * @param {State | null} prev
 * @param {Observation} now
 * @returns {State}
 */
export function advance(prev, now) {
  const nowMs = Date.parse(now.fetched_at);
  const prevMs = prev ? Date.parse(prev.last_run) : NaN;
  const sold = {};
  const probable = {};
  const nowSec = Math.round(nowMs / 1000);
  /** @type {Record<string, Deal[]>} */
  const newDeals = {};
  // Sold at the order's current price: a sell order fills at its own price. (If the seller
  // changed the price between runs, some units may have gone at the old one — not knowable.)
  const add = (type, n, price) => {
    if (n <= 0) return;
    const priced = price != null && price > 0;
    sold[type] = addSold(sold[type], priced ? [n, n, n * price, price, price] : n);
    if (priced) (newDeals[type] ??= []).push([nowSec, n, price]);
  };

  for (const [id, [type, units, issued, price]] of Object.entries(now.orders)) {
    const before = prev?.orders[id];
    if (before) add(type, units - before[1], price);
    // Listed since the previous run: everything it sold happened in this interval.
    else if (prev && issued >= 0 && issued * 1000 > prevMs) add(type, units, price);
    // Otherwise (first run, or an older order that just reached the first page) the time
    // of its past sales is unknown — not counted.
  }

  // Orders that vanished: bought out, cancelled, expired or pushed past page 1 by cheaper ones.
  // Taken as probable sales of their remaining units unless they may have expired or moved off
  // page 1; nothing is known without remaining (older state) or the book (older observation).
  if (prev) {
    const failed = new Set(now.failed);
    for (const [id, [type, , issued, price, remaining]] of Object.entries(prev.orders)) {
      if (id in now.orders || failed.has(type) || !now.books) continue;
      if (remaining == null || remaining <= 0 || price == null || price <= 0 || issued < 0) continue;
      if (nowSec - issued >= EXPIRY_GUARD_S) continue;
      const book = now.books[type];
      if (book && book[0] === 1 && price > book[1]) continue;
      probable[type] = addSold(probable[type], [remaining, remaining, remaining * price, price, price]);
      (newDeals[type] ??= []).push([nowSec, remaining, price, 1]);
    }
  }

  // Items whose request failed this run keep their previous orders, so their sales are
  // counted on the next successful run instead of being lost.
  const orders = { ...now.orders };
  if (prev && now.failed.length > 0) {
    const failed = new Set(now.failed);
    for (const [id, o] of Object.entries(prev.orders)) if (failed.has(o[0]) && !(id in orders)) orders[id] = o;
  }

  const buckets = addBucket(prev?.buckets, sold, nowMs);
  const probableBuckets = addBucket(prev?.probable, probable, nowMs);

  const deals = {};
  const keepAfter = (nowMs - KEEP_MS) / 1000;
  for (const [type, list] of Object.entries(prev?.deals ?? {})) {
    const kept = list.filter((d) => d[0] >= keepAfter);
    if (kept.length > 0) deals[type] = kept;
  }
  for (const [type, list] of Object.entries(newDeals)) deals[type] = [...(deals[type] ?? []), ...list];

  const asks = {};
  for (const [type, list] of Object.entries(prev?.asks ?? {})) {
    const kept = list.filter((p) => p[0] >= keepAfter);
    if (kept.length > 0) asks[type] = kept;
  }
  if (now.books) {
    const failed = new Set(now.failed.map(String));
    const types = new Set([...Object.keys(asks), ...Object.keys(now.books)]);
    for (const type of types) {
      if (failed.has(type)) continue;
      const book = now.books[type];
      const point = book ? [nowSec, book[2], book[3]] : [nowSec, 0, 0];
      const list = asks[type] ?? [];
      const last = list[list.length - 1];
      // Volume moves with every sale: only a price change (or a day) makes a point, so the state stays small.
      const same = last && last[1] === point[1];
      if (same && (point[1] === 0 || nowSec - last[0] < 86_400)) continue;
      asks[type] = [...list, point];
    }
  }

  return {
    version: 1,
    started_at: prev?.started_at ?? now.fetched_at,
    last_run: now.fetched_at,
    orders,
    buckets,
    probable: probableBuckets,
    deals,
    asks,
  };
}

/** Buckets younger than KEEP_MS plus this run's sales under its hour. */
function addBucket(prevBuckets, sold, nowMs) {
  const buckets = {};
  for (const [key, b] of Object.entries(prevBuckets ?? {})) {
    if (nowMs - Date.parse(key) <= KEEP_MS) buckets[key] = b;
  }
  if (Object.keys(sold).length > 0) {
    const key = new Date(Math.floor(nowMs / HOUR) * HOUR).toISOString();
    const b = { ...(buckets[key] ?? {}) };
    for (const [type, v] of Object.entries(sold)) b[type] = addSold(b[type], v);
    buckets[key] = b;
  }
  return buckets;
}

/** Units per item over the windows from a set of buckets. @returns {Record<string, [number, number, number, number, number][]>} */
function windowSums(buckets, nowMs) {
  const acc = {};
  for (const [key, b] of Object.entries(buckets ?? {})) {
    const age = nowMs - Date.parse(key);
    for (const [type, v] of Object.entries(b)) {
      const row = (acc[type] ??= WINDOWS_MS.map(() => 0));
      WINDOWS_MS.forEach((w, i) => {
        if (age < w) row[i] = addSold(row[i], v);
      });
    }
  }
  return Object.fromEntries(Object.entries(acc).map(([type, sums]) => [type, sums.map(soldTuple)]));
}

/**
 * The site's public/data/sales.json: units sold per item over the last 24 h / 7 d / 30 d and,
 * where the sale prices are known, [average, lowest, highest] price per window (null for a
 * window without priced sales; items without any are absent from `prices`).
 * @param {State} state
 * @returns {{
 *   updated_at: string, started_at: string,
 *   items: Record<string, [number, number, number]>,
 *   prices: Record<string, ([number, number, number] | null)[]>,
 *   probable: Record<string, [number, number, number]>,  // probable sales (vanished orders), not in items
 *   real: Record<string, [number, number]>,               // [VWAP, units] of every deal over 7 days
 * }}
 */
export function summarize(state) {
  const nowMs = Date.parse(state.last_run);
  const items = {};
  const prices = {};
  for (const [type, row] of Object.entries(windowSums(state.buckets, nowMs))) {
    if (row[2][0] === 0) continue;
    items[type] = row.map((t) => t[0]);
    if (row[2][1] > 0) prices[type] = row.map((t) => (t[1] > 0 ? [t[2] / t[1], t[3], t[4]] : null));
  }
  const probable = {};
  for (const [type, row] of Object.entries(windowSums(state.probable, nowMs))) {
    if (row[2][0] > 0) probable[type] = row.map((t) => t[0]);
  }
  const real = {};
  const after = (nowMs - REAL_WINDOW_MS) / 1000;
  for (const [type, list] of Object.entries(state.deals ?? {})) {
    let units = 0;
    let isk = 0;
    for (const [t, n, p] of list) {
      if (t <= after) continue;
      units += n;
      isk += n * p;
    }
    if (units > 0) real[type] = [isk / units, units];
  }
  return { updated_at: state.last_run, started_at: state.started_at, items, prices, probable, real };
}

/**
 * The site's public/data/market/{type_id}.json, loaded when someone opens the item's market
 * card: deals (newest first) and cheapest-ask points (oldest first) of the last 30 days.
 * Items with neither are absent.
 * @param {State} state
 * @returns {Record<string, { updated_at: string, started_at: string, deals: Deal[], asks: AskPoint[] }>}
 */
export function marketFiles(state) {
  const after = (Date.parse(state.last_run) - WINDOWS_MS[2]) / 1000;
  const files = {};
  const file = (type) =>
    (files[type] ??= { updated_at: state.last_run, started_at: state.started_at, deals: [], asks: [] });
  for (const [type, list] of Object.entries(state.deals ?? {})) {
    const recent = list.filter((d) => d[0] > after).sort((a, b) => b[0] - a[0] || b[2] - a[2]);
    if (recent.length > 0) file(type).deals = recent;
  }
  for (const [type, list] of Object.entries(state.asks ?? {})) {
    const recent = list.filter((p) => p[0] > after);
    if (recent.length > 0) file(type).asks = recent;
  }
  return files;
}

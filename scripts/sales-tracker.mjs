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
 * @typedef {[number, number, number, number?]} RawOrder
 *   [type_id, sold, issued_unix_s (−1 unknown), price (absent in states/observations before prices were tracked)]
 * @typedef {{ fetched_at: string, failed: number[], orders: Record<string, RawOrder> }} Observation
 * @typedef {number | [number, number, number, number, number]} Sold
 *   units sold — a bare number in buckets written before prices were tracked, else
 *   [units, priced units, ISK of the priced units, lowest price, highest price]
 * @typedef {{
 *   version: 1,
 *   started_at: string,                       // first run — the history covers time since then
 *   last_run: string,
 *   orders: Record<string, RawOrder>,         // orders seen on the last run
 *   buckets: Record<string, Record<string, Sold>>, // run hour (ISO) → type_id → sold
 *   deals?: Record<string, Deal[]>,           // type_id → every priced sale (absent in older states)
 * }} State
 * @typedef {[number, number, number]} Deal
 *   [run time unix_s, units, price]: units one order sold between the previous run and this one,
 *   at the order's price — several buyers may hide in one deal, the game shows no single trades.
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

  // Items whose request failed this run keep their previous orders, so their sales are
  // counted on the next successful run instead of being lost.
  const orders = { ...now.orders };
  if (prev && now.failed.length > 0) {
    const failed = new Set(now.failed);
    for (const [id, o] of Object.entries(prev.orders)) if (failed.has(o[0]) && !(id in orders)) orders[id] = o;
  }

  const buckets = {};
  for (const [key, b] of Object.entries(prev?.buckets ?? {})) {
    if (nowMs - Date.parse(key) <= KEEP_MS) buckets[key] = b;
  }
  if (Object.keys(sold).length > 0) {
    const key = new Date(Math.floor(nowMs / HOUR) * HOUR).toISOString();
    const b = { ...(buckets[key] ?? {}) };
    for (const [type, v] of Object.entries(sold)) b[type] = addSold(b[type], v);
    buckets[key] = b;
  }

  const deals = {};
  const keepAfter = (nowMs - KEEP_MS) / 1000;
  for (const [type, list] of Object.entries(prev?.deals ?? {})) {
    const kept = list.filter((d) => d[0] >= keepAfter);
    if (kept.length > 0) deals[type] = kept;
  }
  for (const [type, list] of Object.entries(newDeals)) deals[type] = [...(deals[type] ?? []), ...list];

  return {
    version: 1,
    started_at: prev?.started_at ?? now.fetched_at,
    last_run: now.fetched_at,
    orders,
    buckets,
    deals,
  };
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
 * }}
 */
export function summarize(state) {
  const nowMs = Date.parse(state.last_run);
  const acc = {}; // type → per window Sold tuple
  for (const [key, b] of Object.entries(state.buckets)) {
    const age = nowMs - Date.parse(key);
    for (const [type, v] of Object.entries(b)) {
      const row = (acc[type] ??= WINDOWS_MS.map(() => 0));
      WINDOWS_MS.forEach((w, i) => {
        if (age < w) row[i] = addSold(row[i], v);
      });
    }
  }
  const items = {};
  const prices = {};
  for (const [type, sums] of Object.entries(acc)) {
    const row = sums.map(soldTuple);
    if (row[2][0] === 0) continue;
    items[type] = row.map((t) => t[0]);
    if (row[2][1] > 0) prices[type] = row.map((t) => (t[1] > 0 ? [t[2] / t[1], t[3], t[4]] : null));
  }
  return { updated_at: state.last_run, started_at: state.started_at, items, prices };
}

/**
 * The site's public/data/sales-deals.json, loaded only when someone opens the list of deals:
 * every priced deal of the last 30 days, newest first.
 * @param {State} state
 * @returns {{ updated_at: string, items: Record<string, Deal[]> }}
 */
export function dealsFile(state) {
  const after = (Date.parse(state.last_run) - WINDOWS_MS[2]) / 1000;
  const items = {};
  for (const [type, list] of Object.entries(state.deals ?? {})) {
    const recent = list.filter((d) => d[0] > after).sort((a, b) => b[0] - a[0] || b[2] - a[2]);
    if (recent.length > 0) items[type] = recent;
  }
  return { updated_at: state.last_run, items };
}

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
 * @typedef {[number, number, number]} RawOrder [type_id, sold, issued_unix_s (−1 unknown)]
 * @typedef {{ fetched_at: string, failed: number[], orders: Record<string, RawOrder> }} Observation
 * @typedef {{
 *   version: 1,
 *   started_at: string,                       // first run — the history covers time since then
 *   last_run: string,
 *   orders: Record<string, RawOrder>,         // orders seen on the last run
 *   buckets: Record<string, Record<string, number>>, // run hour (ISO) → type_id → units sold
 * }} State
 */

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
  const add = (type, n) => {
    if (n > 0) sold[type] = (sold[type] ?? 0) + n;
  };

  for (const [id, [type, units, issued]] of Object.entries(now.orders)) {
    const before = prev?.orders[id];
    if (before) add(type, units - before[1]);
    // Listed since the previous run: everything it sold happened in this interval.
    else if (prev && issued >= 0 && issued * 1000 > prevMs) add(type, units);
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
    for (const [type, n] of Object.entries(sold)) b[type] = (b[type] ?? 0) + n;
    buckets[key] = b;
  }

  return {
    version: 1,
    started_at: prev?.started_at ?? now.fetched_at,
    last_run: now.fetched_at,
    orders,
    buckets,
  };
}

/**
 * Units sold per item over the last 24 h / 7 d / 30 d — the site's public/data/sales.json.
 * @param {State} state
 * @returns {{ updated_at: string, started_at: string, items: Record<string, [number, number, number]> }}
 */
export function summarize(state) {
  const nowMs = Date.parse(state.last_run);
  const items = {};
  for (const [key, b] of Object.entries(state.buckets)) {
    const age = nowMs - Date.parse(key);
    for (const [type, n] of Object.entries(b)) {
      const row = (items[type] ??= [0, 0, 0]);
      WINDOWS_MS.forEach((w, i) => {
        if (age < w) row[i] += n;
      });
    }
  }
  for (const [type, row] of Object.entries(items)) if (row[2] === 0) delete items[type];
  return { updated_at: state.last_run, started_at: state.started_at, items };
}

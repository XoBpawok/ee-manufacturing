// Pure logic of the hourly PLEX job (scripts/fetch-plex.mjs): one row of plex_ticks from the whole sell book.
// Sales between runs as in sales-tracker.mjs: increase of a known order's (entered − remaining), or the whole
// `sold` of an order issued after the previous run; a vanished order younger than EXPIRY_GUARD_S → probable.
// echoes.mobi's paging cannot pass a price level holding more than one page of orders (it repeats that page with
// has_more), so the live book may end at a `cutoff` price: everything unseen costs at least that much. `fill` stays
// exact; units/orders come from the (older) summary when it is larger; orders at or above the cutoff that are not
// visible now are kept in the state, not taken for probable sales.

import { EXPIRY_GUARD_S } from "./sales-tracker.mjs";

/** A sell order lives 7 days. */
const ORDER_LIFE_S = 7 * 86_400;

/** Depths (units) of the average buy price in `fill`. */
export const FILL_DEPTHS = [100, 1000, 10000];

/**
 * @typedef {{ order_id: number, bid: number, price: number, vol_remaining: number, vol_entered: number,
 *   issue_date?: string, npc?: boolean, vol_remaining_unlimited?: boolean, vol_entered_unlimited?: boolean }} RawOrder
 * @typedef {Record<string, [number, number, number, number]>} PrevOrders
 *   order_id → [sold, issued unix s (−1 unknown), price, remaining]
 * @typedef {{ type_id: number, at: string, ask: number | null, fill: Record<string, number | null> | null,
 *   units: number | null, orders: number | null, sold: number | null, probable: number | null,
 *   vwap: number | null, stale: boolean }} PlexTickRow
 */

/** issue_date is UTC without a zone → unix seconds, −1 if missing. */
function issuedSeconds(v) {
  if (!v) return -1;
  const ms = Date.parse(/Z|[+-]\d\d:?\d\d$/.test(v) ? v : `${v}Z`);
  return Number.isFinite(ms) ? Math.round(ms / 1000) : -1;
}

/** @param {RawOrder} o */
const isPlayerSell = (o) =>
  o.bid === 0 && o.price > 0 && !o.npc && !o.vol_remaining_unlimited && !o.vol_entered_unlimited;

/** Average price of `depth` units walking the price-sorted book; null when the book is thinner. */
function fillPrice(sorted, depth) {
  let left = depth;
  let isk = 0;
  for (const o of sorted) {
    const take = Math.min(left, o.vol_remaining);
    isk += take * o.price;
    left -= take;
    if (left <= 0) return isk / depth;
  }
  return null;
}

/**
 * @param {{ typeId: number, nowIso: string, orders: RawOrder[] | null, complete: boolean, stale: boolean,
 *   cutoff?: number | null, supply?: { units: number, orders: number } | null,
 *   prev: PrevOrders | null, prevAt: string | null }} p
 *   complete — paging ended (has_more false, or stalled at `cutoff`); supply — player units/orders of the summary
 * @returns {{ tick: PlexTickRow, nextOrders: PrevOrders | null }}
 *   nextOrders null = keep the previous state (book incomplete or stale)
 */
export function buildTick({ typeId, nowIso, orders, complete, stale, cutoff = null, supply = null, prev, prevAt }) {
  const book = (orders ?? []).filter(isPlayerSell).sort((a, b) => a.price - b.price);
  const full = complete && orders != null;
  /** @type {PlexTickRow} */
  const tick = {
    type_id: typeId,
    at: nowIso,
    ask: book.length ? book[0].price : null,
    fill: null,
    units: null,
    orders: null,
    sold: null,
    probable: null,
    vwap: null,
    stale,
  };
  if (!full) return { tick, nextOrders: null };

  tick.fill = Object.fromEntries(FILL_DEPTHS.map((d) => [String(d), fillPrice(book, d)]));
  tick.units = Math.max(
    supply?.units ?? 0,
    book.reduce((s, o) => s + o.vol_remaining, 0),
  );
  tick.orders = Math.max(supply?.orders ?? 0, book.length);
  if (stale) return { tick, nextOrders: null };

  /** @type {PrevOrders} */
  const nextOrders = {};
  for (const o of book) {
    const sold = Math.max(0, (o.vol_entered ?? 0) - (o.vol_remaining ?? 0));
    nextOrders[o.order_id] = [sold, issuedSeconds(o.issue_date), o.price, o.vol_remaining];
  }
  if (!prev || !prevAt) return { tick, nextOrders };

  const prevS = Date.parse(prevAt) / 1000;
  const nowS = Date.parse(nowIso) / 1000;
  let sold = 0;
  let isk = 0;
  for (const [id, [s, issued, price]] of Object.entries(nextOrders)) {
    const before = prev[id];
    const delta = before ? Math.max(0, s - before[0]) : issued > prevS ? s : 0;
    sold += delta;
    isk += delta * price;
  }
  let probable = 0;
  for (const [id, before] of Object.entries(prev)) {
    if (nextOrders[id]) continue;
    const [, issued, price, remaining] = before;
    if (cutoff != null && price >= cutoff) {
      // Beyond the visible book, not gone — until it is older than an order can live (then it expired or sold).
      if (issued < 0 || nowS - issued < ORDER_LIFE_S) nextOrders[id] = before;
      continue;
    }
    if (issued < 0 || nowS - issued >= EXPIRY_GUARD_S) continue;
    probable += remaining;
  }
  tick.sold = sold;
  tick.vwap = sold > 0 ? isk / sold : null;
  tick.probable = probable;
  return { tick, nextOrders };
}

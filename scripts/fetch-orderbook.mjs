#!/usr/bin/env node
// Snapshot of live market sell orders for the rating page.
//
// echoes.mobi has no bulk order endpoint, and the rating needs a book for every item of
// every recipe (~5k), which is too many requests for a browser. CI runs this script next
// to fetch-data.mjs and ships public/data/orderbook.json: the FIRST page (cheapest ~16
// orders) of each item's sell book. The calculator itself loads orders live.
//
// Format: { fetched_at, count, books: { [type_id]: { m: hasMore 0|1, o: [[price, remaining, entered, issued]],
//   v?: [player units of all pages (−1 = unlimited NPC), orders, swept unix s, 1 = truncated?] } } }
// remaining −1 = unlimited (NPC; then only [price, −1]); issued = unix seconds (UTC), −1 if unknown.
// entered − remaining over the order's age → the rating's sales/day estimate.
// Items without sell orders are omitted.
//
// Usage (needs public/data/{blueprints,re-recipes}.json — run fetch-data.mjs first):
//   node scripts/fetch-orderbook.mjs              — always download fresh
//   node scripts/fetch-orderbook.mjs --if-missing — skip if the snapshot exists
//   --orders-out <file> — also write every player order with its id for track-sales.mjs:
//     { fetched_at, failed: [type_id], orders: { [order_id]: [type_id, sold, issued_unix_s, price, remaining] },
//       books: { [type_id]: [has_more 0|1, highest price, lowest price, player units remaining] } }
//     Items not fetched live this run (shared, previous snapshot, failed) are in `failed`: track-sales keeps their orders.
//   --concurrency N — parallel requests (default 24: when echoes.mobi's game link is down every request
//     waits ~8 s for a timeout, so time = items × latency / N; 429s are retried with Retry-After)
//   --budget S — stop starting requests after S seconds; the rest keep their book from the shared table or
//     --prev (the deployed snapshot), so a slow API can't hold the deploy for an hour
//   --prev <url|file> — previous snapshot for items that failed or were not reached
// Shared books (Supabase table market_books, see supabase/schema.sql), when SUPABASE_URL and a key
// (SUPABASE_SERVICE_ROLE_KEY or SUPABASE_ANON_KEY) are set: books someone fetched in the last
// SHARED_FRESH_MIN minutes are used without a request; books fetched here are uploaded for the site.

import { readFile, writeFile, access } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = join(__dirname, "..", "public", "data");
const OUT = join(DATA_DIR, "orderbook.json");

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";
const URL = (id) => `https://echoes.mobi/api/market/orderbook/${id}/sellers?page=0`;
const arg = (name) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined);
const CONCURRENCY = Number(arg("--concurrency")) || 24;
const BUDGET_MS = (Number(arg("--budget")) || Infinity) * 1000;
/** Shared books younger than this are used as they are. */
const SHARED_FRESH_MIN = 60;
const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY;
const MAX_RETRIES = 6;
/** One request; echoes.mobi answers in ~8 s even when its game link is down. */
const REQUEST_TIMEOUT_MS = 60_000;
/** Extra passes over the items that still failed, after a pause (the API may recover meanwhile). */
const RETRY_ROUNDS = 3;
const RETRY_PAUSE_MS = 15_000;
/** More failures than this share → exit 1 (CI fails instead of shipping a hollow rating). */
const MAX_FAILURE_SHARE = 0.05;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** issue_date is UTC without a zone → unix seconds, −1 if missing. */
function issuedSeconds(v) {
  if (!v) return -1;
  const ms = Date.parse(/Z|[+-]\d\d:?\d\d$/.test(v) ? v : `${v}Z`);
  return Number.isFinite(ms) ? Math.round(ms / 1000) : -1;
}

/** order_id → [type_id, sold, issued, price] of every player sell order seen (for --orders-out). */
const rawOrders = {};
/** type_id → [has_more 0|1, highest price, lowest price, player units remaining] of page 1 (for --orders-out). */
const rawBooks = {};

async function exists(path) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/** Summary → [player units (−1 = unlimited NPC), orders, swept unix s (−1 unknown), 1 when truncated] (src/api/orderbook.ts parseSupply). */
function supplyOf(sm) {
  if (!sm || typeof sm.volume !== "number") return null;
  const at = sm.swept_at ? Date.parse(sm.swept_at) : NaN;
  return [
    (sm.unlimited_orders ?? 0) > 0 ? -1 : Math.max(0, sm.volume - (sm.npc_volume ?? 0)),
    Math.max(0, (sm.order_count ?? 0) - (sm.npc_orders ?? 0)),
    Number.isFinite(at) ? Math.round(at / 1000) : -1,
    ...(sm.truncated ? [1] : []),
  ];
}

async function allItemIds() {
  const bp = JSON.parse(await readFile(join(DATA_DIR, "blueprints.json"), "utf8")).blueprints;
  const re = JSON.parse(await readFile(join(DATA_DIR, "re-recipes.json"), "utf8")).recipes;
  const ids = new Set();
  for (const b of bp) {
    ids.add(b.product_type_id);
    if (b.blueprint_type_id) ids.add(b.blueprint_type_id);
    for (const g of b.groups ?? []) for (const m of g.materials ?? []) ids.add(m.type_id);
  }
  for (const r of re) {
    ids.add(r.product_type_id);
    if (r.relic_type_id) ids.add(r.relic_type_id);
    for (const k of ["modules", "components", "datacores"]) for (const m of r[k] ?? []) ids.add(m.type_id);
  }
  return [...ids].filter((id) => Number.isFinite(id) && id > 0);
}

/** Page 0 of an item's book as JSON. 429, 5xx, network errors, timeouts and broken JSON are retried
 * with backoff (Retry-After when given); other HTTP errors fail at once. */
async function fetchJson(id) {
  for (let attempt = 0; ; attempt++) {
    let wait = 1000 * 2 ** attempt;
    try {
      const res = await fetch(URL(id), {
        headers: { Accept: "application/json", "User-Agent": UA },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (res.ok) return await res.json();
      if (res.status !== 429 && res.status < 500) throw Object.assign(new Error(`HTTP ${res.status}`), { final: true });
      const ra = Number(res.headers.get("retry-after"));
      if (Number.isFinite(ra) && ra > 0) wait = ra * 1000;
      if (attempt >= MAX_RETRIES) throw new Error(`HTTP ${res.status}`);
    } catch (err) {
      if (err.final || attempt >= MAX_RETRIES) throw err;
    }
    await sleep(Math.min(wait, 60_000));
  }
}

async function fetchBook(id) {
  {
    const j = await fetchJson(id);
    const sells = (j.orders ?? []).filter((o) => o.bid === 0 && o.price > 0);
    for (const o of sells) {
      if (o.vol_remaining_unlimited || o.npc || o.vol_entered_unlimited) continue;
      const sold = Math.max(0, (o.vol_entered ?? 0) - (o.vol_remaining ?? 0));
      const issued = issuedSeconds(o.issue_date);
      rawOrders[o.order_id] = [id, sold, issued, o.price, o.vol_remaining ?? 0];
    }
    if (sells.length > 0) {
      const prices = sells.map((o) => o.price);
      const volume = sells
        .filter((o) => !(o.vol_remaining_unlimited || o.npc || o.vol_entered_unlimited))
        .reduce((s, o) => s + (o.vol_remaining ?? 0), 0);
      rawBooks[id] = [j.has_more ? 1 : 0, Math.max(...prices), Math.min(...prices), volume];
    }
    const orders = sells
      .sort((a, b) => a.price - b.price)
      .map((o) => {
        if (o.vol_remaining_unlimited || o.npc) return [o.price, -1];
        const rem = o.vol_remaining ?? 0;
        return [o.price, rem, o.vol_entered ?? rem, issuedSeconds(o.issue_date)];
      });
    if (orders.length === 0) return null;
    const book = { m: j.has_more ? 1 : 0, o: orders };
    const v = supplyOf(j.summary);
    if (v) book.v = v;
    return book;
  }
}

/** Previous snapshot's books ({} when missing or unreadable). */
async function loadPrev(src) {
  if (!src) return {};
  try {
    const raw = /^https?:/.test(src)
      ? await fetch(src, { headers: { "User-Agent": UA } }).then((r) => (r.ok ? r.json() : null))
      : JSON.parse(await readFile(src, "utf8"));
    const books = raw?.books ?? {};
    console.log(`fetch-orderbook: previous snapshot ${raw?.fetched_at ?? "?"}, ${Object.keys(books).length} books`);
    return books;
  } catch (err) {
    console.warn(`fetch-orderbook: previous snapshot unavailable — ${err.message}`);
    return {};
  }
}

const supabaseHeaders = () => ({
  apikey: SUPABASE_KEY,
  Authorization: `Bearer ${SUPABASE_KEY}`,
  "Content-Type": "application/json",
});

/** type_id → book of the shared table fetched after `sinceIso` ({} without Supabase or on error). */
async function loadShared(sinceIso) {
  if (!SUPABASE_URL || !SUPABASE_KEY) return {};
  const out = {};
  try {
    for (let from = 0; ; from += 1000) {
      const res = await fetch(
        `${SUPABASE_URL}/rest/v1/market_books?select=type_id,book&at=gt.${encodeURIComponent(sinceIso)}&order=type_id`,
        { headers: { ...supabaseHeaders(), Range: `${from}-${from + 999}` } },
      );
      if (!res.ok) throw new Error(`HTTP ${res.status} ${await res.text()}`);
      const rows = await res.json();
      for (const r of rows) out[r.type_id] = r.book;
      if (rows.length < 1000) break;
    }
    console.log(`fetch-orderbook: ${Object.keys(out).length} shared books newer than ${sinceIso}`);
  } catch (err) {
    console.warn(`fetch-orderbook: shared books unavailable — ${err.message}`);
  }
  return out;
}

/** Uploads freshly fetched books to the shared table (the table's trigger keeps the newer one). */
async function uploadShared(entries) {
  if (!SUPABASE_URL || !SUPABASE_KEY || entries.length === 0) return;
  try {
    for (let i = 0; i < entries.length; i += 500) {
      const res = await fetch(`${SUPABASE_URL}/rest/v1/market_books?on_conflict=type_id`, {
        method: "POST",
        headers: { ...supabaseHeaders(), Prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify(entries.slice(i, i + 500)),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status} ${await res.text()}`);
    }
    console.log(`fetch-orderbook: ${entries.length} books shared`);
  } catch (err) {
    console.warn(`fetch-orderbook: sharing books failed — ${err.message}`);
  }
}

async function main() {
  if (process.argv.includes("--if-missing") && (await exists(OUT))) {
    console.log("fetch-orderbook: snapshot present, skipping (--if-missing)");
    return;
  }
  const started = Date.now();
  const fetchedAt = new Date(started).toISOString();
  const allIds = await allItemIds();
  const [prev, shared] = await Promise.all([
    loadPrev(arg("--prev")),
    loadShared(new Date(started - SHARED_FRESH_MIN * 60_000).toISOString()),
  ]);
  // Books someone fetched minutes ago: no need to ask echoes.mobi again.
  const ids = allIds.filter((id) => !(id in shared));
  const books = {};
  /** Fetched live this run, to share: [{ type_id, at, book }]. */
  const toShare = [];
  const failedIds = [];
  let done = 0;
  let next = 0;
  const worker = async () => {
    while (next < ids.length && Date.now() - started < BUDGET_MS) {
      const id = ids[next++];
      try {
        const b = await fetchBook(id);
        if (b) books[id] = b;
        toShare.push({ type_id: id, at: new Date().toISOString(), book: b ?? { m: 0, o: [] } });
      } catch (err) {
        failedIds.push(id);
        if (failedIds.length <= 10) console.warn(`fetch-orderbook: ${id} — ${err.message}`);
      }
      if (++done % 500 === 0) console.log(`fetch-orderbook: ${done}/${ids.length}`);
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  const notReached = ids.slice(next);

  // Failed items: a few more rounds after a pause, slower (fewer in parallel).
  for (let round = 1; round <= RETRY_ROUNDS && failedIds.length > 0 && Date.now() - started < BUDGET_MS; round++) {
    const retry = failedIds.splice(0);
    console.log(`fetch-orderbook: retry round ${round}: ${retry.length} failed items`);
    await sleep(RETRY_PAUSE_MS);
    let i = 0;
    const retryWorker = async () => {
      while (i < retry.length) {
        const id = retry[i++];
        try {
          const b = await fetchBook(id);
          if (b) books[id] = b;
          toShare.push({ type_id: id, at: new Date().toISOString(), book: b ?? { m: 0, o: [] } });
        } catch (err) {
          failedIds.push(id);
          if (round === RETRY_ROUNDS) console.warn(`fetch-orderbook: ${id} — still failing: ${err.message}`);
        }
      }
    };
    await Promise.all(Array.from({ length: Math.max(1, Math.floor(CONCURRENCY / 4)) }, retryWorker));
  }

  // Not fetched live (shared, failed, out of time): the shared book, else the previous snapshot's.
  let fromShared = 0;
  let fromPrev = 0;
  let missing = 0;
  // The previous snapshot omits items without orders: when it loaded, absent = no orders then.
  const havePrev = Object.keys(prev).length > 0;
  for (const id of [...allIds.filter((id) => id in shared), ...failedIds, ...notReached]) {
    const b = shared[id] ?? prev[id];
    if (b?.o?.length > 0) books[id] = b;
    if (shared[id]) fromShared++;
    else if (b || havePrev) fromPrev++;
    else missing++;
  }

  const secs = ((Date.now() - started) / 1000).toFixed(0);
  console.log(
    `fetch-orderbook: ${allIds.length} items in ${secs}s — live ${done - failedIds.length}, shared ${fromShared}, ` +
      `previous snapshot ${fromPrev}, failed ${failedIds.length}, not reached ${notReached.length}, ` +
      `no book ${missing}; ${Object.keys(books).length} with orders`,
  );
  // Hollow rating guard: items with neither a live nor a fallback book.
  if (missing > allIds.length * MAX_FAILURE_SHARE) {
    throw new Error(`too many items without a book (${missing}/${allIds.length})`);
  }
  const out = { fetched_at: fetchedAt, count: Object.keys(books).length, books };
  await writeFile(OUT, JSON.stringify(out));
  await uploadShared(toShare);
  const ordersOut = arg("--orders-out");
  if (ordersOut) {
    // Items not fetched live keep their previous orders in track-sales (as if their request failed).
    const notLive = [...allIds.filter((id) => id in shared), ...failedIds, ...notReached];
    await writeFile(
      ordersOut,
      JSON.stringify({ fetched_at: fetchedAt, failed: notLive, orders: rawOrders, books: rawBooks }),
    );
    console.log(`fetch-orderbook: ${Object.keys(rawOrders).length} player orders → ${ordersOut}`);
  }
}

main().catch((err) => {
  console.error("fetch-orderbook: error —", err.message);
  process.exit(1);
});

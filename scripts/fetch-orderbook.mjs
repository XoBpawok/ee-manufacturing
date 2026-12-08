#!/usr/bin/env node
// Snapshot of live market sell orders for the rating page.
//
// echoes.mobi has no bulk order endpoint, and the rating needs a book for every item of
// every recipe (~5k), which is too many requests for a browser. CI runs this script next
// to fetch-data.mjs and ships public/data/orderbook.json: the FIRST page (cheapest ~16
// orders) of each item's sell book. The calculator itself loads orders live.
//
// Format: { fetched_at, count, books: { [type_id]: { m: hasMore 0|1, o: [[price, remaining, entered, issued]] } } }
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

import { readFile, writeFile, access } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = join(__dirname, "..", "public", "data");
const OUT = join(DATA_DIR, "orderbook.json");

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";
const URL = (id) => `https://echoes.mobi/api/market/orderbook/${id}/sellers?page=0`;
const CONCURRENCY = 8;
const MAX_RETRIES = 6;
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

async function fetchBook(id) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(URL(id), { headers: { Accept: "application/json", "User-Agent": UA } });
    if (res.status === 429 || res.status >= 500) {
      if (attempt >= MAX_RETRIES) throw new Error(`HTTP ${res.status}`);
      const ra = Number(res.headers.get("retry-after"));
      await sleep(Number.isFinite(ra) && ra > 0 ? ra * 1000 : 1000 * 2 ** attempt);
      continue;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const j = await res.json();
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
    return orders.length > 0 ? { m: j.has_more ? 1 : 0, o: orders } : null;
  }
}

async function main() {
  if (process.argv.includes("--if-missing") && (await exists(OUT))) {
    console.log("fetch-orderbook: snapshot present, skipping (--if-missing)");
    return;
  }
  const ids = await allItemIds();
  const books = {};
  let failed = 0;
  const failedIds = [];
  let done = 0;
  const started = Date.now();
  let next = 0;
  const worker = async () => {
    while (next < ids.length) {
      const id = ids[next++];
      try {
        const b = await fetchBook(id);
        if (b) books[id] = b;
      } catch (err) {
        failed++;
        failedIds.push(id);
        if (failed <= 10) console.warn(`fetch-orderbook: ${id} — ${err.message}`);
      }
      if (++done % 500 === 0) console.log(`fetch-orderbook: ${done}/${ids.length}`);
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));

  const secs = ((Date.now() - started) / 1000).toFixed(0);
  console.log(
    `fetch-orderbook: ${ids.length} items in ${secs}s, ${Object.keys(books).length} with orders, ${failed} failed`,
  );
  if (failed > ids.length * MAX_FAILURE_SHARE) {
    throw new Error(`too many failures (${failed}/${ids.length})`);
  }
  const out = { fetched_at: new Date().toISOString(), count: Object.keys(books).length, books };
  await writeFile(OUT, JSON.stringify(out));
  const ordersOut = process.argv[process.argv.indexOf("--orders-out") + 1];
  if (process.argv.includes("--orders-out") && ordersOut) {
    await writeFile(
      ordersOut,
      JSON.stringify({ fetched_at: out.fetched_at, failed: failedIds, orders: rawOrders, books: rawBooks }),
    );
    console.log(`fetch-orderbook: ${Object.keys(rawOrders).length} player orders → ${ordersOut}`);
  }
}

main().catch((err) => {
  console.error("fetch-orderbook: error —", err.message);
  process.exit(1);
});

// Hourly PLEX job (.github/workflows/plex.yml): pages the whole sell book of every id in PLEX_IDS and writes
// one row per item to Supabase plex_ticks (pure logic — plex-tick.mjs). Orders of the last run (for sales
// between runs) live in plex_state (service role only).
//   --dry-run — print the ticks, read/write nothing in Supabase
// Env: SUPABASE_URL (or VITE_SUPABASE_URL), SUPABASE_SERVICE_ROLE_KEY.
// A slow echoes.mobi (`source:"stored"`) or a page that failed → the tick has no sales, the item's state is kept.

import { buildTick } from "./plex-tick.mjs";

const PLEX_IDS = [28007000000];
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";
const PAGE_URL = (id, page) => `https://echoes.mobi/api/market/orderbook/${id}/sellers?page=${page}`;
const MAX_PAGES = 60;
const MAX_RETRIES = 6;
const REQUEST_TIMEOUT_MS = 60_000;
/** Stop paging after this (the workflow is killed at 10 min). */
const BUDGET_MS = 8 * 60_000;
/** Between pages, so echoes.mobi does not throttle us into its stored book. */
const PAGE_PAUSE_MS = 500;
/** A page answered from the stored book is retried after 2, 4, 8, 16 s. */
const STORED_RETRIES = 4;
const STORED_PAUSE_MS = 2000;
const DRY_RUN = process.argv.includes("--dry-run");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const started = Date.now();
const overBudget = () => Date.now() - started > BUDGET_MS;

/** Retry/backoff as in fetch-orderbook.mjs: 429/5xx/network/timeout/bad JSON retried, other 4xx final. */
async function fetchJson(url) {
  for (let attempt = 0; ; attempt++) {
    let wait = 1000 * 2 ** attempt;
    try {
      const res = await fetch(url, {
        headers: { Accept: "application/json", "User-Agent": UA },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (res.ok) return await res.json();
      if (res.status !== 429 && res.status < 500) throw Object.assign(new Error(`HTTP ${res.status}`), { final: true });
      const ra = Number(res.headers.get("retry-after"));
      if (Number.isFinite(ra) && ra > 0) wait = ra * 1000;
      if (attempt >= MAX_RETRIES) throw new Error(`HTTP ${res.status}`);
    } catch (err) {
      if (err.final || attempt >= MAX_RETRIES || overBudget()) throw err;
    }
    await sleep(Math.min(wait, 60_000));
  }
}

/**
 * Every page of one item's sell book. orders null = not even page 0.
 * echoes.mobi answers a request it won't serve live (`reason` throttled / over_budget / offline) with its stored
 * book (`source:"stored"`, all orders, older) — that page is retried after a pause; still stored → the stored book
 * is the result, marked stale. Orders are deduplicated by order_id (the book moves while it is paged).
 */
async function fetchWholeBook(id) {
  const byId = new Map();
  let stale = false;
  let complete = false;
  let pages = 0;
  let cutoff = null;
  let supply = null;
  try {
    for (let page = 0; page < MAX_PAGES; page++) {
      if (overBudget()) break;
      if (page > 0) await sleep(PAGE_PAUSE_MS);
      let j = await fetchJson(PAGE_URL(id, page));
      for (let i = 0; j.source === "stored" && i < STORED_RETRIES && !overBudget(); i++) {
        await sleep(STORED_PAUSE_MS * 2 ** i);
        j = await fetchJson(PAGE_URL(id, page));
      }
      pages++;
      const sm = j.summary;
      if (page === 0 && sm && !(sm.unlimited_orders > 0))
        supply = {
          units: Math.max(0, (sm.volume ?? 0) - (sm.npc_volume ?? 0)),
          orders: Math.max(0, (sm.order_count ?? 0) - (sm.npc_orders ?? 0)),
        };
      if (j.source === "stored") {
        console.warn(`  ${id}: page ${page} still stored (${j.reason ?? "?"}), using the stored book`);
        stale = true;
        byId.clear();
        for (const o of j.orders ?? []) byId.set(o.order_id, o);
        complete = j.complete !== false && !j.has_more;
        break;
      }
      const before = byId.size;
      for (const o of j.orders ?? []) if (!byId.has(o.order_id)) byId.set(o.order_id, o);
      if (j.has_more && byId.size === before) {
        cutoff = Math.max(...[...byId.values()].map((o) => o.price));
        complete = true;
        break;
      }
      if (!j.has_more) {
        complete = true;
        break;
      }
    }
  } catch (err) {
    console.warn(`  ${id}: page ${pages} failed: ${err.message}`);
  }
  return { orders: pages > 0 ? [...byId.values()] : null, complete, stale, pages, cutoff, supply };
}

function supabase() {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  const rest = `${url.replace(/\/$/, "")}/rest/v1`;
  const headers = { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
  return {
    async loadState() {
      const res = await fetch(`${rest}/plex_state?id=eq.1&select=state`, { headers });
      if (!res.ok) throw new Error(`load plex_state → HTTP ${res.status}: ${await res.text()}`);
      const rows = await res.json();
      return rows.length > 0 ? rows[0].state : null;
    },
    async saveState(state) {
      const res = await fetch(`${rest}/plex_state?on_conflict=id`, {
        method: "POST",
        headers: { ...headers, Prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify({ id: 1, state, updated_at: new Date().toISOString() }),
      });
      if (!res.ok) throw new Error(`save plex_state → HTTP ${res.status}: ${await res.text()}`);
    },
    async insertTicks(ticks) {
      const res = await fetch(`${rest}/plex_ticks`, {
        method: "POST",
        headers: { ...headers, Prefer: "resolution=ignore-duplicates,return=minimal" },
        body: JSON.stringify(ticks),
      });
      if (!res.ok) throw new Error(`insert plex_ticks → HTTP ${res.status}: ${await res.text()}`);
    },
  };
}

async function main() {
  const nowIso = new Date(started).toISOString();
  const db = DRY_RUN ? null : supabase();
  if (!DRY_RUN && !db) throw new Error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required (or --dry-run)");

  /** @type {{ at: string, items: Record<string, import("./plex-tick.mjs").PrevOrders> } | null} */
  let state = null;
  let stateOk = true;
  if (db) {
    try {
      state = await db.loadState();
    } catch (err) {
      stateOk = false; // never overwrite a state we could not read
      console.warn(`state not loaded, sales skipped: ${err.message}`);
    }
  }

  const ticks = [];
  const nextItems = { ...(state?.items ?? {}) };
  for (const id of PLEX_IDS) {
    const book = await fetchWholeBook(id);
    const prev = stateOk ? (state?.items?.[id] ?? null) : null;
    const { tick, nextOrders } = buildTick({
      typeId: id,
      nowIso,
      orders: book.orders,
      complete: book.complete,
      stale: book.stale,
      cutoff: book.cutoff,
      supply: book.supply,
      prev,
      prevAt: prev ? state.at : null,
    });
    console.log(
      `${id}: ${book.pages} pages, ${book.orders?.length ?? 0} orders seen, complete ${book.complete}, ` +
        `cutoff ${book.cutoff}, stale ${book.stale}, ask ${tick.ask}, ` +
        `orders ${tick.orders}, units ${tick.units}, sold ${tick.sold}, probable ${tick.probable}`,
    );
    if (book.orders != null) ticks.push(tick);
    // An item whose state did not advance keeps its old orders; they are compared at the next good run.
    if (nextOrders) nextItems[id] = nextOrders;
  }

  if (DRY_RUN) {
    console.log(JSON.stringify(ticks, null, 2));
  } else if (ticks.length > 0) {
    await db.insertTicks(ticks);
    // The state's `at` is the run the orders were seen; an item kept from an older run would compare against the
    // wrong time — so `at` moves only when every item advanced, otherwise the state is not saved.
    const allAdvanced = PLEX_IDS.every((id) => ticks.some((t) => t.type_id === id && t.units != null && !t.stale));
    if (stateOk && allAdvanced) await db.saveState({ at: nowIso, items: nextItems });
    else console.warn("state not saved (load failed, or a book was incomplete/stale)");
  }
  if (ticks.length === 0) {
    console.error("no tick could be built");
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

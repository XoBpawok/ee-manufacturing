import type { Book, Books, SellOrder, Supply } from "../domain/orderbook";

// Live sell orders from echoes.mobi (undocumented, CORS *, per-IP rate limit → 429 with
// Retry-After). Pages hold ~10–16 orders, cheapest first. There is no bulk endpoint, so
// the calculator loads one book per item of its tree; the rating page uses a CI snapshot
// (scripts/fetch-orderbook.mjs → public/data/orderbook.json).
const ORDERBOOK_URL = (typeId: number, page: number) =>
  `https://echoes.mobi/api/market/orderbook/${typeId}/sellers?page=${page}`;
const STATIONS_URL = "https://echoes.mobi/data/stations.en.json";
const SNAPSHOT_URL = `${import.meta.env.BASE_URL}data/orderbook.json`;

/** In-memory cache lifetime: live orders change, but reopening a page shouldn't refetch. */
const TTL_MS = 5 * 60 * 1000;
/** Latency-bound when echoes.mobi's game link is down (~8 s a request), so more in flight helps. */
const MAX_CONCURRENT = 16;
const MAX_RETRIES = 4;
const REQUEST_TIMEOUT_MS = 60_000;
/** Pause before the refresh's second pass over failed items. */
const RETRY_PAUSE_MS = 10_000;

export interface OrderBookPage {
  orders: SellOrder[];
  /** More orders exist beyond this page. */
  hasMore: boolean;
  fetchedAt?: string;
  /** All pages' player volume (from the summary; page 0 carries it). */
  supply?: Supply;
}
/** Page 0 — what the market popover shows. */
export type OrderBookSnapshot = OrderBookPage;

export class RateLimitedError extends Error {
  constructor() {
    super("echoes.mobi rate limit (429)");
  }
}

interface RawOrder {
  order_id: number;
  bid: number;
  price: number;
  vol_remaining: number | null;
  vol_remaining_unlimited?: boolean;
  vol_entered: number | null;
  vol_entered_unlimited?: boolean;
  station_id: number;
  npc?: boolean;
  issue_date?: string;
}

interface RawSummary {
  swept_at?: string;
  order_count?: number;
  volume?: number;
  unlimited_orders?: number;
  npc_orders?: number;
  npc_volume?: number | null;
  truncated?: boolean;
}

interface RawResponse {
  orders?: RawOrder[];
  summary?: RawSummary;
  has_more?: boolean;
  fetched_at?: string;
  /** When echoes.mobi swept the book (also on a stored, older copy). */
  swept_at?: string;
}

/** issue_date is UTC without a zone ("2026-12-04T13:26:18"). */
export function parseIssueDate(v: string | undefined): number | undefined {
  if (!v) return undefined;
  const ms = Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(v) ? v : `${v}Z`);
  return Number.isFinite(ms) ? ms : undefined;
}

/** Pure: raw response → page (sell orders only, sorted by price). */
export function parseOrderBook(raw: RawResponse): OrderBookPage {
  const orders: SellOrder[] = (raw.orders ?? [])
    .filter((o) => o.bid === 0 && o.price > 0)
    .map((o) => {
      const unlimited = !!o.vol_remaining_unlimited || !!o.npc;
      return {
        id: o.order_id,
        price: o.price,
        remaining: unlimited ? Infinity : (o.vol_remaining ?? 0),
        entered: unlimited || o.vol_entered_unlimited ? Infinity : (o.vol_entered ?? 0),
        stationId: o.station_id,
        npc: !!o.npc,
        issuedAt: parseIssueDate(o.issue_date),
      };
    })
    .sort((a, b) => a.price - b.price);
  // raw.summary prices are ignored: it is an older sweep and contradicts the live orders.
  // Only its volume and order count are used, for the market supply.
  const page: OrderBookPage = { orders, hasMore: !!raw.has_more, fetchedAt: raw.fetched_at ?? raw.swept_at };
  const supply = parseSupply(raw.summary);
  if (supply) page.supply = supply;
  return page;
}

/** Pure: summary → player supply of all pages; undefined without a volume. */
export function parseSupply(s: RawSummary | undefined): Supply | undefined {
  if (!s || typeof s.volume !== "number") return undefined;
  const supply: Supply = {
    units: Math.max(0, s.volume - (s.npc_volume ?? 0)),
    orders: Math.max(0, (s.order_count ?? 0) - (s.npc_orders ?? 0)),
    unlimited: (s.unlimited_orders ?? 0) > 0,
  };
  if (s.truncated) supply.partial = true;
  const at = s.swept_at ? Date.parse(s.swept_at) : NaN;
  if (Number.isFinite(at)) supply.at = at;
  return supply;
}

/** Merges pages into one book (dedupe by order id, cheapest first). */
export function mergePages(pages: OrderBookPage[]): Book {
  const byId = new Map<number, SellOrder>();
  for (const p of pages) for (const o of p.orders) byId.set(o.id, o);
  const book: Book = {
    orders: [...byId.values()].sort((a, b) => a.price - b.price),
    hasMore: pages.length > 0 && pages[pages.length - 1].hasMore,
  };
  if (pages[0]?.supply) book.supply = pages[0].supply;
  return book;
}

// ---- Request limiter: at most MAX_CONCURRENT requests in flight ----

let active = 0;
const waiting: Array<() => void> = [];

async function limited<T>(fn: () => Promise<T>): Promise<T> {
  if (active >= MAX_CONCURRENT) await new Promise<void>((r) => waiting.push(r));
  active++;
  try {
    return await fn();
  } finally {
    active--;
    waiting.shift()?.();
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Thrown for HTTP errors that a retry won't fix (4xx other than 429). */
class FinalError extends Error {}

/**
 * One page. 429 (Retry-After when given), 5xx, network errors, timeouts and broken JSON are retried
 * with backoff; other HTTP errors fail at once.
 */
async function fetchPageRaw(typeId: number, page: number): Promise<OrderBookPage> {
  for (let attempt = 0; ; attempt++) {
    let wait = 1000 * 2 ** attempt;
    try {
      const res = await limited(() =>
        fetch(ORDERBOOK_URL(typeId, page), {
          headers: { Accept: "application/json" },
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        }),
      );
      if (res.ok) return parseOrderBook((await res.json()) as RawResponse);
      if (res.status !== 429 && res.status < 500)
        throw new FinalError(`orderbook ${typeId}/${page} → HTTP ${res.status}`);
      const retryAfter = Number(res.headers.get("Retry-After"));
      if (Number.isFinite(retryAfter) && retryAfter > 0) wait = retryAfter * 1000;
      if (attempt >= MAX_RETRIES) {
        throw res.status === 429
          ? new RateLimitedError()
          : new Error(`orderbook ${typeId}/${page} → HTTP ${res.status}`);
      }
    } catch (e) {
      if (e instanceof FinalError || attempt >= MAX_RETRIES) throw e;
    }
    await sleep(Math.min(wait, 30_000));
  }
}

const cache = new Map<string, { at: number; promise: Promise<OrderBookPage> }>();

/** One page of an item's sell orders (cached for a few minutes; failures are not cached). */
export function fetchBookPage(typeId: number, page: number): Promise<OrderBookPage> {
  const key = `${typeId}:${page}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.promise;
  const promise = fetchPageRaw(typeId, page);
  cache.set(key, { at: Date.now(), promise });
  promise.catch(() => cache.delete(key));
  return promise;
}

/** First page — the cheapest orders. */
export function fetchSellOrders(typeId: number): Promise<OrderBookSnapshot> {
  return fetchBookPage(typeId, 0);
}

// ---- CI snapshot (rating page, and fallback when a live book fails) ----

/**
 * public/data/orderbook.json: first page per item. Order = [price, remaining, entered,
 * issued (unix seconds)]; remaining −1 = unlimited. Older snapshots carry only
 * [price, remaining].
 */
/** One book in the snapshot format: has_more 0|1 and orders [price, remaining, entered?, issued?]. */
export interface RawBook {
  m: 0 | 1;
  o: Array<[number, number, number?, number?]>;
  /** Supply of all pages: [player units (−1 = unlimited NPC), orders, swept (unix s, −1 unknown), truncated 0|1?]. */
  v?: [number, number, number] | [number, number, number, 0 | 1];
}

export interface RawSnapshot {
  fetched_at: string;
  books: Record<string, RawBook>;
}

export interface BooksSnapshot {
  fetchedAt: string;
  books: Books;
}

/** Pure: snapshot-format book → book (order ids are positions, stations unknown). */
export function decodeBook(b: RawBook): Book {
  const book: Book = {
    hasMore: b.m === 1,
    orders: b.o.map(([price, rem, entered, issued], i) => ({
      id: i,
      price,
      remaining: rem < 0 ? Infinity : rem,
      entered: rem < 0 ? Infinity : (entered ?? rem),
      stationId: 0,
      npc: rem < 0,
      issuedAt: rem >= 0 && issued != null && issued >= 0 ? issued * 1000 : undefined,
    })),
  };
  // Shared books are written by anyone: a malformed v is dropped, never thrown on.
  const v: unknown = b.v;
  if (Array.isArray(v) && (v.length === 3 || v.length === 4) && v.every((x) => Number.isFinite(x))) {
    const [units, orders, at, partial] = v as number[];
    const supply: Supply = { units: Math.max(0, units), orders, unlimited: units < 0 };
    if (at >= 0) supply.at = at * 1000;
    if (partial === 1) supply.partial = true;
    book.supply = supply;
  }
  return book;
}

/** Pure: book → snapshot format (as scripts/fetch-orderbook.mjs writes it). */
export function encodeBook(book: Book): RawBook {
  const raw: RawBook = {
    m: book.hasMore ? 1 : 0,
    o: book.orders.map((o) =>
      o.npc || o.remaining === Infinity
        ? [o.price, -1]
        : [
            o.price,
            o.remaining,
            Number.isFinite(o.entered) ? o.entered : o.remaining,
            o.issuedAt != null ? Math.round(o.issuedAt / 1000) : -1,
          ],
    ),
  };
  const s = book.supply;
  if (s) {
    const v: [number, number, number] = [
      s.unlimited ? -1 : s.units,
      s.orders,
      s.at != null ? Math.round(s.at / 1000) : -1,
    ];
    raw.v = s.partial ? [...v, 1] : v;
  }
  return raw;
}

/** Pure: snapshot file → books. */
export function parseSnapshot(raw: RawSnapshot): BooksSnapshot {
  const books: Books = new Map();
  for (const [id, b] of Object.entries(raw.books)) books.set(Number(id), decodeBook(b));
  return { fetchedAt: raw.fetched_at, books };
}

let snapshotPromise: Promise<BooksSnapshot | null> | null = null;

/** Loads the snapshot once; null when it is missing (e.g. local dev without the script). */
export function loadBooksSnapshot(): Promise<BooksSnapshot | null> {
  snapshotPromise ??= fetch(SNAPSHOT_URL)
    .then(async (r) => (r.ok ? parseSnapshot((await r.json()) as RawSnapshot) : null))
    .catch(() => null);
  return snapshotPromise;
}

/**
 * Live refresh of many books at once (the rating's "refresh now" button): first page of
 * each item, through the shared limiter. Items whose request fails keep the `fallback`
 * book (the CI snapshot), so a few errors don't hollow out the rating.
 */
export async function fetchAllBooks(
  itemIds: number[],
  fallback: Books | null,
  onProgress: (done: number, total: number) => void,
  isCancelled: () => boolean = () => false,
  /** Each book fetched live, as it arrives (`at` = ms). */
  onBook?: (itemId: number, book: Book, at: number) => void,
): Promise<{ snapshot: BooksSnapshot; failed: number }> {
  // Dated by the start: books fetched over a long run are at least this fresh.
  const startedAt = new Date().toISOString();
  const books: Books = new Map();
  let done = 0;
  let failed = 0;
  let next = 0;
  const retry: number[] = [];
  const load = async (id: number): Promise<boolean> => {
    try {
      const book = mergePages([await fetchBookPage(id, 0)]);
      books.set(id, book);
      onBook?.(id, book, Date.now());
      return true;
    } catch {
      return false;
    }
  };
  // A pool of workers (not one promise per item) so cancelling stops queued requests too.
  const worker = async () => {
    while (next < itemIds.length && !isCancelled()) {
      const id = itemIds[next++];
      if (!(await load(id))) retry.push(id);
      onProgress(++done, itemIds.length);
    }
  };
  await Promise.all(Array.from({ length: MAX_CONCURRENT }, worker));
  // Failed items: one more pass after a pause (each request already retried itself), then the fallback.
  if (retry.length > 0 && !isCancelled()) await sleep(RETRY_PAUSE_MS);
  for (const id of retry) {
    if (isCancelled() || !(await load(id))) {
      failed++;
      const fb = fallback?.get(id);
      if (fb) books.set(id, fb);
    }
  }
  return { snapshot: { fetchedAt: startedAt, books }, failed };
}

let stationsPromise: Promise<Record<string, string>> | null = null;

/** Station names (~320 KB), loaded once on first use; empty map on failure. */
export function fetchStationNames(): Promise<Record<string, string>> {
  stationsPromise ??= fetch(STATIONS_URL)
    .then((r) => (r.ok ? (r.json() as Promise<Record<string, string>>) : {}))
    .catch(() => {
      stationsPromise = null;
      return {};
    });
  return stationsPromise;
}

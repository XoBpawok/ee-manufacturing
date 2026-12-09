import { useMemo, useSyncExternalStore } from "react";
import { fetchAllBooks, type BooksSnapshot } from "../api/orderbook";
import type { Book, Books } from "../domain/orderbook";

// Live order books fetched by the "refresh live" button, shared by the rating and the
// cheap-orders pages: refreshing on one shows live orders on the other too. A refresh keeps
// running when the page is left. The last fetch is saved in IndexedDB, so it survives a
// reload; pages use it only while it is newer than the CI snapshot (`pickBooks`).
// The calculator adds the first pages it loads (`recordFreshBook`, also saved), and so does the
// rating's "refresh selected" (`refreshSomeBooks`): pages use
// each of them while it is newer than the snapshot they show.

export interface LiveBooksState {
  /** Last live fetch; null = pages use the CI snapshot. */
  live: BooksSnapshot | null;
  /** Refresh in progress. */
  progress: { done: number; total: number } | null;
  /** First pages the calculator loaded. */
  fresh: FreshBooks;
}

/** itemId → first page of its book and when it was fetched (ms). */
export type FreshBooks = Map<number, { book: Book; at: number }>;

let state: LiveBooksState = { live: null, progress: null, fresh: new Map() };
const listeners = new Set<() => void>();
let running: Promise<{ failed: number }> | null = null;

// --- IndexedDB persistence (structured clone keeps the Map; ~1 MB, too big for localStorage).
const DB_NAME = "ec-manufacturing";
const STORE = "liveBooks";
const LIVE_KEY = "last";
const FRESH_KEY = "fresh";
/** Calculator books older than this are dropped: the CI snapshot (every 6 h) is newer anyway. */
const FRESH_MAX_AGE_MS = 24 * 3600 * 1000;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function save(key: string, value: unknown): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

async function load(key: string): Promise<unknown> {
  const db = await openDb();
  const value = await new Promise<unknown>((resolve, reject) => {
    const req = db.transaction(STORE, "readonly").objectStore(STORE).get(key);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  db.close();
  return value;
}

function asLive(value: unknown): BooksSnapshot | null {
  const v = value as BooksSnapshot | undefined;
  return v && typeof v.fetchedAt === "string" && v.books instanceof Map ? v : null;
}

/** Keeps the calculator books newer than `since` (ms). */
function pruneFresh(fresh: FreshBooks, since: number): FreshBooks {
  const out: FreshBooks = new Map();
  for (const [id, e] of fresh) if (e.at > since) out.set(id, e);
  return out;
}

// Restore the saved books at startup (unless newer ones arrived meanwhile).
if (typeof indexedDB !== "undefined") {
  Promise.all([load(LIVE_KEY), load(FRESH_KEY)])
    .then(([live, fresh]) => {
      const saved = asLive(live);
      if (saved && !state.live) set({ live: saved });
      if (fresh instanceof Map) {
        const merged = pruneFresh(fresh as FreshBooks, Date.now() - FRESH_MAX_AGE_MS);
        for (const [id, e] of state.fresh) merged.set(id, e);
        set({ fresh: merged });
      }
    })
    .catch(() => {
      // IndexedDB unavailable (private mode etc.) — live books stay in memory only
    });
}

let saveFreshTimer: ReturnType<typeof setTimeout> | null = null;

/** Saves the calculator books shortly after the last change (a tree loads many at once). */
function saveFreshSoon() {
  if (typeof indexedDB === "undefined" || saveFreshTimer) return;
  saveFreshTimer = setTimeout(() => {
    saveFreshTimer = null;
    save(FRESH_KEY, state.fresh).catch(() => {
      // not persisted — still used until the page is reloaded
    });
  }, 1000);
}

/** A first page the calculator loaded live: the rating and cheap orders use it while it is newer. */
export function recordFreshBook(itemId: number, book: Book, at: number): void {
  const prev = state.fresh.get(itemId);
  if (prev && prev.at >= at) return;
  set({ fresh: new Map(state.fresh).set(itemId, { book, at }) });
  saveFreshSoon();
}

export interface PickedBooks {
  snapshot: BooksSnapshot | null;
  /** The base is the live fetch, not the CI snapshot. */
  isLive: boolean;
  /** Books replaced by newer ones the calculator loaded. */
  freshCount: number;
}

/**
 * The books a page should use: the saved live fetch while it is newer than the CI snapshot,
 * and over it each calculator book newer than that base. `fetchedAt` stays the base's.
 */
export function pickBooks(
  live: BooksSnapshot | null,
  ci: BooksSnapshot | null,
  fresh: FreshBooks = new Map(),
): PickedBooks {
  const isLive = !!live && (!ci || Date.parse(live.fetchedAt) > Date.parse(ci.fetchedAt));
  const base = isLive ? live : ci;
  const since = base ? Date.parse(base.fetchedAt) || 0 : 0;
  let books: Books | null = null;
  let newest = 0;
  let freshCount = 0;
  for (const [id, e] of fresh) {
    if (e.at <= since) continue;
    books ??= new Map(base?.books);
    books.set(id, e.book);
    newest = Math.max(newest, e.at);
    freshCount++;
  }
  if (!books) return { snapshot: base, isLive, freshCount: 0 };
  // No snapshot at all: the calculator books alone, dated by the newest.
  const fetchedAt = base?.fetchedAt ?? new Date(newest).toISOString();
  return { snapshot: { fetchedAt, books }, isLive, freshCount };
}

/** `pickBooks` over the shared live state, memoized (pages key their computations on it). */
export function usePickedBooks(ci: BooksSnapshot | null): PickedBooks & { progress: LiveBooksState["progress"] } {
  const { live, fresh, progress } = useLiveBooks();
  const picked = useMemo(() => pickBooks(live, ci, fresh), [live, ci, fresh]);
  return { ...picked, progress };
}

function set(next: Partial<LiveBooksState>) {
  state = { ...state, ...next };
  for (const l of listeners) l();
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useLiveBooks(): LiveBooksState {
  return useSyncExternalStore(subscribe, () => state);
}

/**
 * Fetches the first page of each item's book with a progress bar, then `apply`s the result.
 * A second call (of either refresh) while one is running joins it.
 */
function runRefresh(
  itemIds: number[],
  fallback: Books | null,
  apply: (snapshot: BooksSnapshot) => void,
): Promise<{ failed: number }> {
  if (running) return running;
  set({ progress: { done: 0, total: itemIds.length } });
  let last = 0;
  running = fetchAllBooks(itemIds, fallback, (done, total) => {
    // Throttle re-renders: ~100 progress updates for the whole run.
    if (done === total || done - last >= total / 100) {
      last = done;
      set({ progress: { done, total } });
    }
  })
    .then(({ snapshot, failed }) => {
      apply(snapshot);
      return { failed };
    })
    .catch((e: unknown) => {
      set({ progress: null });
      throw e;
    })
    .finally(() => {
      running = null;
    });
  return running;
}

/**
 * Fetches the first page of every item's book; failed items keep their book from the newer
 * of the saved live fetch and the CI snapshot `ci`.
 */
export function refreshLiveBooks(itemIds: number[], ci: BooksSnapshot | null): Promise<{ failed: number }> {
  return runRefresh(itemIds, pickBooks(state.live, ci, state.fresh).snapshot?.books ?? null, (snapshot) => {
    // Calculator books fetched before this refresh are older than it now.
    set({ live: snapshot, progress: null, fresh: pruneFresh(state.fresh, Date.parse(snapshot.fetchedAt)) });
    saveFreshSoon();
    save(LIVE_KEY, snapshot).catch(() => {
      // not persisted — still used until the page is reloaded
    });
  });
}

/**
 * Fetches only some items (the rating's "refresh selected"); they join the calculator books,
 * used over the snapshot. Failed items keep what they had.
 */
export function refreshSomeBooks(itemIds: number[]): Promise<{ failed: number }> {
  return runRefresh(itemIds, null, (snapshot) => {
    const at = Date.parse(snapshot.fetchedAt);
    const fresh = new Map(state.fresh);
    for (const [id, book] of snapshot.books) fresh.set(id, { book, at });
    set({ fresh, progress: null });
    saveFreshSoon();
  });
}

import { useSyncExternalStore } from "react";
import { fetchAllBooks, type BooksSnapshot } from "../api/orderbook";

// Live order books fetched by the "refresh live" button, shared by the rating and the
// cheap-orders pages: refreshing on one shows live orders on the other too. A refresh keeps
// running when the page is left. The last fetch is saved in IndexedDB, so it survives a
// reload; pages use it only while it is newer than the CI snapshot (`pickBooks`).

export interface LiveBooksState {
  /** Last live fetch; null = pages use the CI snapshot. */
  live: BooksSnapshot | null;
  /** Refresh in progress. */
  progress: { done: number; total: number } | null;
}

let state: LiveBooksState = { live: null, progress: null };
const listeners = new Set<() => void>();
let running: Promise<{ failed: number }> | null = null;

// --- IndexedDB persistence (structured clone keeps the Map; ~1 MB, too big for localStorage).
const DB_NAME = "ec-manufacturing";
const STORE = "liveBooks";
const KEY = "last";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function saveLive(snapshot: BooksSnapshot): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(snapshot, KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

async function loadLive(): Promise<BooksSnapshot | null> {
  const db = await openDb();
  const value = await new Promise<unknown>((resolve, reject) => {
    const req = db.transaction(STORE, "readonly").objectStore(STORE).get(KEY);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  db.close();
  const v = value as BooksSnapshot | undefined;
  return v && typeof v.fetchedAt === "string" && v.books instanceof Map ? v : null;
}

// Restore the last live fetch at startup (unless a refresh already finished meanwhile).
if (typeof indexedDB !== "undefined") {
  loadLive()
    .then((saved) => {
      if (saved && !state.live) set({ live: saved });
    })
    .catch(() => {
      // IndexedDB unavailable (private mode etc.) — live books stay in memory only
    });
}

/** The books a page should use: the saved live fetch while it is newer than the CI snapshot. */
export function pickBooks(
  live: BooksSnapshot | null,
  ci: BooksSnapshot | null,
): { snapshot: BooksSnapshot | null; isLive: boolean } {
  if (live && (!ci || Date.parse(live.fetchedAt) > Date.parse(ci.fetchedAt))) return { snapshot: live, isLive: true };
  return { snapshot: ci, isLive: false };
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
 * Fetches the first page of every item's book; failed items keep their book from the newer
 * of the saved live fetch and the CI snapshot `ci`.
 * A second call while one is running joins it.
 */
export function refreshLiveBooks(itemIds: number[], ci: BooksSnapshot | null): Promise<{ failed: number }> {
  if (running) return running;
  set({ progress: { done: 0, total: itemIds.length } });
  let last = 0;
  running = fetchAllBooks(itemIds, pickBooks(state.live, ci).snapshot?.books ?? null, (done, total) => {
    // Throttle re-renders: ~100 progress updates for the whole run.
    if (done === total || done - last >= total / 100) {
      last = done;
      set({ progress: { done, total } });
    }
  })
    .then(({ snapshot, failed }) => {
      set({ live: snapshot, progress: null });
      saveLive(snapshot).catch(() => {
        // not persisted — still used until the page is reloaded
      });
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

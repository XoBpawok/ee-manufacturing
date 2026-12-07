import { useSyncExternalStore } from "react";
import { fetchAllBooks, type BooksSnapshot } from "../api/orderbook";
import type { Books } from "../domain/orderbook";

// Live order books fetched by the "refresh live" button, shared by the rating and the
// cheap-orders pages: refreshing on one shows live orders on the other too. Kept in
// memory until the page is reloaded; a refresh keeps running when the page is left.

export interface LiveBooksState {
  /** Last live fetch; null = pages use the CI snapshot. */
  live: BooksSnapshot | null;
  /** Refresh in progress. */
  progress: { done: number; total: number } | null;
}

let state: LiveBooksState = { live: null, progress: null };
const listeners = new Set<() => void>();
let running: Promise<{ failed: number }> | null = null;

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
 * Fetches the first page of every item's book; failed items keep the `fallback` book.
 * A second call while one is running joins it.
 */
export function refreshLiveBooks(itemIds: number[], fallback: Books | null): Promise<{ failed: number }> {
  if (running) return running;
  set({ progress: { done: 0, total: itemIds.length } });
  let last = 0;
  running = fetchAllBooks(itemIds, state.live?.books ?? fallback, (done, total) => {
    // Throttle re-renders: ~100 progress updates for the whole run.
    if (done === total || done - last >= total / 100) {
      last = done;
      set({ progress: { done, total } });
    }
  })
    .then(({ snapshot, failed }) => {
      set({ live: snapshot, progress: null });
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

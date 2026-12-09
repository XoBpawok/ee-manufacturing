import { useEffect, useMemo, useRef, useState } from "react";
import { fetchBookPage, loadBooksSnapshot, mergePages, type OrderBookPage } from "../api/orderbook";
import type { Book, Books } from "../domain/orderbook";
import { recordFreshBook } from "./liveBooks";

/** Safety cap on pages per item (~16 orders each). Beyond it the book counts as exhausted. */
const MAX_PAGES = 25;

interface Entry {
  pages: OrderBookPage[];
  book: Book;
  /** Loaded from the CI snapshot because the live request failed. */
  fromSnapshot: boolean;
}

export interface MarketBooksState {
  books: Books;
  /** Items whose first page is still loading. */
  pending: number;
  /** Items of `itemIds` with a book (loaded or failed). */
  loaded: number;
  /** Items deeper pages are being loaded for. */
  loadingMore: number;
  /** Items whose live book failed: snapshot used, or treated as not on the market. */
  failed: number[];
}

/**
 * Live sell orders for a set of items: the first page of each, plus further pages for the
 * items in `wantMore` (whose loaded orders do not cover the needed quantity).
 */
export function useMarketBooks(itemIds: number[], wantMore: Set<number>): MarketBooksState {
  const [entries, setEntries] = useState<Map<number, Entry>>(new Map());
  const [failed, setFailed] = useState<Set<number>>(new Set());
  const inFlight = useRef<Set<number>>(new Set());
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const put = (id: number, e: Entry) => {
    if (alive.current) setEntries((prev) => new Map(prev).set(id, e));
  };

  // First page of every item not loaded yet.
  useEffect(() => {
    for (const id of itemIds) {
      if (entries.has(id) || failed.has(id) || inFlight.current.has(id)) continue;
      inFlight.current.add(id);
      fetchBookPage(id, 0)
        .then((p) => {
          const book = mergePages([p]);
          // Shared with the rating and cheap orders (saved): they use it while it is newer.
          recordFreshBook(id, book, Date.parse(p.fetchedAt ?? "") || Date.now());
          put(id, { pages: [p], book, fromSnapshot: false });
        })
        .catch(async () => {
          const snap = await loadBooksSnapshot();
          const book = snap?.books.get(id);
          if (book) put(id, { pages: [], book, fromSnapshot: true });
          if (alive.current) setFailed((prev) => new Set(prev).add(id));
        })
        .finally(() => inFlight.current.delete(id));
    }
  }, [itemIds]);

  // Next page for items whose loaded orders are not enough.
  useEffect(() => {
    for (const id of wantMore) {
      const e = entries.get(id);
      if (!e || e.fromSnapshot || !e.book.hasMore || inFlight.current.has(id)) continue;
      const page = e.pages.length;
      inFlight.current.add(id);
      fetchBookPage(id, page)
        .then((p) => {
          const pages = [...e.pages, p];
          const book = mergePages(pages);
          // Cap reached: stop paging; the loaded orders are all we count on.
          if (pages.length >= MAX_PAGES) book.hasMore = false;
          put(id, { pages, book, fromSnapshot: false });
        })
        .catch(() => {
          // Deeper page failed: stop paging this item rather than retrying forever.
          put(id, { ...e, book: { ...e.book, hasMore: false } });
          if (alive.current) setFailed((prev) => new Set(prev).add(id));
        })
        .finally(() => inFlight.current.delete(id));
    }
  }, [wantMore, entries]);

  const books = useMemo(() => {
    const m: Books = new Map();
    for (const [id, e] of entries) m.set(id, e.book);
    // A failed item without a snapshot book counts as "no orders".
    for (const id of failed) if (!m.has(id)) m.set(id, { orders: [], hasMore: false });
    return m;
  }, [entries, failed]);

  const loaded = itemIds.filter((id) => books.has(id)).length;
  const loadingMore = [...wantMore].filter((id) => books.get(id)?.hasMore).length;
  return {
    books,
    pending: itemIds.length - loaded,
    loaded,
    loadingMore,
    failed: [...failed],
  };
}

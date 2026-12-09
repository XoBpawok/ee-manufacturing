import type { Book } from "../domain/orderbook";
import { decodeBook, encodeBook, type RawBook } from "./orderbook";
import { getClient, pricesConfigured } from "./prices";

// Shared market books (Supabase table `market_books`, supabase/schema.sql): every first page fetched
// live in any browser (and by CI) is uploaded, so the others get fresh prices without syncing
// themselves. The table's trigger keeps only a newer book per item. Without Supabase — a no-op.

const TABLE = "market_books";
const PAGE = 1000;
const CHUNK = 500;
const FLUSH_MS = 3000;

interface Row {
  type_id: number;
  at: string;
  book: RawBook;
}

/** Books uploaded after `sinceMs`: itemId → book and when it was fetched (ms). Empty on any error. */
export async function fetchSharedBooks(sinceMs: number): Promise<Map<number, { book: Book; at: number }>> {
  const out = new Map<number, { book: Book; at: number }>();
  if (!pricesConfigured()) return out;
  try {
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await getClient()
        .from(TABLE)
        .select("type_id, at, book")
        .gt("at", new Date(sinceMs).toISOString())
        .order("type_id")
        .range(from, from + PAGE - 1);
      if (error) throw new Error(error.message);
      for (const r of (data ?? []) as Row[]) {
        const at = Date.parse(r.at);
        if (Number.isFinite(at) && Array.isArray(r.book?.o))
          out.set(Number(r.type_id), { book: decodeBook(r.book), at });
      }
      if (!data || data.length < PAGE) break;
    }
  } catch (e) {
    console.warn("shared market books unavailable:", e);
  }
  return out;
}

const pending = new Map<number, Row>();
let timer: ReturnType<typeof setTimeout> | null = null;

async function flush(): Promise<void> {
  if (timer) clearTimeout(timer);
  timer = null;
  const rows = [...pending.values()];
  pending.clear();
  if (rows.length === 0) return;
  for (let i = 0; i < rows.length; i += CHUNK) {
    const { error } = await getClient()
      .from(TABLE)
      .upsert(rows.slice(i, i + CHUNK), { onConflict: "type_id", ignoreDuplicates: false });
    if (error) {
      console.warn("sharing market books failed:", error.message);
      return;
    }
  }
}

/** Queues a book fetched live from echoes.mobi for upload (batched every few seconds). */
export function shareBook(itemId: number, book: Book, at: number): void {
  if (!pricesConfigured()) return;
  const prev = pending.get(itemId);
  if (prev && Date.parse(prev.at) >= at) return;
  pending.set(itemId, { type_id: itemId, at: new Date(at).toISOString(), book: encodeBook(book) });
  if (pending.size >= CHUNK) void flush();
  else timer ??= setTimeout(() => void flush(), FLUSH_MS);
}

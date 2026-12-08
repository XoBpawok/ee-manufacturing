import type { Book, Books, SellOrder } from "./orderbook";

// Corp market stock (Google Sheet, see api/corpStock.ts): items the corporation sells to its
// members at the Jita price, in limited quantity. With the "corp market" switch on, the stock
// joins each item's order book as one more sell order:
// - "tie": placed before market orders of the same price — at a tie the corp is bought from
//   first; cheaper market orders still come before it;
// - "always": bought before every market order whatever the price; the market supplies the rest.

/** How the corp stock competes with market orders. */
export type CorpMode = "tie" | "always";

/** One row of the corp sheet. */
export interface CorpStockRow {
  name: string;
  /** ISK per unit (the sheet's Jita sell price). */
  price: number;
  /** Units the corp has. */
  quantity: number;
}

export interface CorpStockEntry {
  price: number;
  quantity: number;
}

/** itemId → what the corp sells. */
export type CorpStock = Map<number, CorpStockEntry>;

const normName = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();

/**
 * Matches sheet rows to items by English name (case and spacing ignored). Rows without a price
 * or quantity, and names no recipe knows, are dropped (the latter are returned in `unknown`).
 */
export function corpStockById(
  rows: CorpStockRow[],
  nameByItemId: Map<number, string>,
): { stock: CorpStock; unknown: string[] } {
  const idByName = new Map<string, number>();
  for (const [id, name] of nameByItemId) if (!idByName.has(normName(name))) idByName.set(normName(name), id);
  const stock: CorpStock = new Map();
  const unknown: string[] = [];
  for (const r of rows) {
    if (!(r.price > 0) || !(r.quantity > 0)) continue;
    const id = idByName.get(normName(r.name));
    if (id == null) {
      unknown.push(r.name);
      continue;
    }
    const prev = stock.get(id);
    // A name listed twice: same price → add up; otherwise keep the cheaper row.
    if (prev && prev.price === r.price) prev.quantity += r.quantity;
    else if (!prev || r.price < prev.price) stock.set(id, { price: r.price, quantity: r.quantity });
  }
  return { stock, unknown };
}

/** Order id of the corp pseudo-order (market ids are ≥ 0). */
export const CORP_ORDER_ID = -1;

/** The book with the corp stock as one more sell order (see CorpMode). */
export function addCorpOrder(book: Book, entry: CorpStockEntry, mode: CorpMode = "tie"): Book {
  const { orders } = book;
  const always = mode === "always";
  // "tie": unloaded pages may hold cheaper orders than the corp price — leave the book alone
  // until they are loaded (the calculator pages deeper when the loaded orders run short).
  if (!always && book.hasMore && orders.length > 0 && entry.price > orders[orders.length - 1].price) return book;
  const corp: SellOrder = {
    id: CORP_ORDER_ID,
    price: entry.price,
    remaining: entry.quantity,
    entered: entry.quantity,
    stationId: 0,
    npc: false,
    corp: true,
    ...(always && { first: true }),
  };
  if (always) return { ...book, orders: [corp, ...orders] };
  const at = orders.findIndex((o) => o.price >= entry.price);
  const next = at < 0 ? [...orders, corp] : [...orders.slice(0, at), corp, ...orders.slice(at)];
  return { ...book, orders: next };
}

/**
 * Books with the corp stock added to every loaded book of a stocked item. Items whose book is
 * not loaded stay unloaded (an empty book — no market orders — becomes a corp-only book).
 */
export function withCorpStock(books: Books, stock: CorpStock | null, mode: CorpMode = "tie"): Books {
  if (!stock || stock.size === 0) return books;
  let out: Books | null = null;
  for (const [id, entry] of stock) {
    const book = books.get(id);
    if (!book) continue;
    const next = addCorpOrder(book, entry, mode);
    if (next === book) continue;
    out ??= new Map(books);
    out.set(id, next);
  }
  return out ?? books;
}

/** Units of `qty` that come from the corp when buying through the book (books keep fill order). */
export function corpUnits(book: Book | undefined, qty: number): number {
  if (!book) return 0;
  let left = qty;
  for (const o of book.orders) {
    if (left <= 1e-9) break;
    const take = Math.min(left, o.remaining);
    if (o.corp) return take;
    left -= take;
  }
  return 0;
}

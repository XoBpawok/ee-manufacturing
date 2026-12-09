/** One live sell order (bid === 0) from the echoes.mobi orderbook. */
export interface SellOrder {
  id: number;
  price: number;
  /** Units still on sale; Infinity for unlimited (NPC) orders. */
  remaining: number;
  /** Units the order was listed with; Infinity for unlimited. */
  entered: number;
  stationId: number;
  npc: boolean;
  /** When the order was listed (ms since epoch); undefined when unknown. */
  issuedAt?: number;
  /** Corp market stock (domain/corpStock.ts), not a market order: bought from, never a sell price. */
  corp?: boolean;
  /** Bought before every other order whatever its price ("corp market only" mode). */
  first?: boolean;
}

/** Order in which a book is bought from: `first` orders, then cheapest first (stable). */
export function byFillOrder(a: SellOrder, b: SellOrder): number {
  return (b.first ? 1 : 0) - (a.first ? 1 : 0) || a.price - b.price;
}

/** Player units on sale over all pages, from echoes.mobi's summary (an older sweep than the orders). */
export interface Supply {
  units: number;
  orders: number;
  /** When echoes.mobi swept the book (ms). */
  at?: number;
  /** Unlimited NPC orders exist: supply is endless. */
  unlimited?: boolean;
  /** echoes.mobi truncated the sweep: the true supply is larger. */
  partial?: boolean;
}

/** Sell side of an item's order book, as far as it is loaded. */
export interface Book {
  /** Sorted by price, cheapest first. */
  orders: SellOrder[];
  /** More (pricier) orders exist beyond the loaded pages. */
  hasMore: boolean;
  /** Total of all pages (domain/supply.ts); missing on old snapshots or without a summary. */
  supply?: Supply;
}

/** itemId → book. A missing entry means "not loaded"; an empty book means "no orders". */
export type Books = Map<number, Book>;

export interface FillResult {
  /** Units that the given orders can supply (≤ needed). */
  filled: number;
  /** ISK to buy `filled` units walking the book from the cheapest order. */
  cost: number;
  /** cost / filled, or null when nothing can be bought. */
  avgPrice: number | null;
  /** Number of orders touched. */
  ordersUsed: number;
}

/**
 * Walks the sell orders from the cheapest (`first` orders before all) and buys up to `needed`
 * units. Orders need not be pre-sorted.
 */
export function fillFromOrders(orders: SellOrder[], needed: number): FillResult {
  const sorted = [...orders].sort(byFillOrder);
  let left = Math.max(0, needed);
  let cost = 0;
  let ordersUsed = 0;
  for (const o of sorted) {
    if (left <= 0) break;
    const take = Math.min(left, o.remaining);
    if (take <= 0) continue;
    cost += take * o.price;
    left -= take;
    ordersUsed++;
  }
  const filled = Math.max(0, needed) - left;
  return { filled, cost, avgPrice: filled > 0 ? cost / filled : null, ordersUsed };
}

/** Units sold from an order since it was listed (0 for unlimited orders). */
export function soldFromOrder(o: SellOrder): number {
  return Number.isFinite(o.entered) && Number.isFinite(o.remaining) ? Math.max(0, o.entered - o.remaining) : 0;
}

/** Orders younger than this still count as this old, so a fresh sale doesn't look like a flood. */
const MIN_SALES_WINDOW_DAYS = 1;

/**
 * Estimated units sold per day, from the loaded player orders: Σ(entered − remaining)
 * over the age of the oldest of them. A lower bound — fully sold orders have left the
 * book and only loaded pages are seen. null = no player order with a listing date
 * (nothing to judge by); NPC orders are ignored.
 */
export function salesPerDay(book: Book | undefined, asOf: number): number | null {
  if (!book) return null;
  let sold = 0;
  let oldest: number | null = null;
  for (const o of book.orders) {
    if (o.npc || o.issuedAt == null) continue;
    sold += soldFromOrder(o);
    oldest = oldest == null ? o.issuedAt : Math.min(oldest, o.issuedAt);
  }
  if (oldest == null) return null;
  const days = Math.max(MIN_SALES_WINDOW_DAYS, (asOf - oldest) / 86_400_000);
  return sold / days;
}

/** What buying `qty` units of an item costs. */
export interface Quote {
  /** The whole quantity can be bought (or the price is a manual override). */
  known: boolean;
  /** Average price per unit over the units bought (0 when nothing can be bought). */
  unit: number;
  /** Total ISK for `qty` units (only meaningful when known). */
  cost: number;
  /** Units on the loaded orders (Infinity for NPC orders, also for overrides). */
  available: number;
  /** The price is a manual override (unlimited quantity at that price). */
  override: boolean;
  /** Loaded orders do not cover `qty`, but the book has more pages. */
  needsMore: boolean;
}

/**
 * Prices `qty` units: a manual override wins (fixed price, any quantity); otherwise the
 * order book is walked from the cheapest order. If the loaded orders cannot supply the
 * whole quantity, the item counts as not buyable (`known: false`).
 */
export function quote(books: Books, overrides: Map<number, number>, itemId: number, qty: number): Quote {
  const need = Math.max(qty, 1e-9);
  const ov = overrides.get(itemId);
  if (ov != null) {
    return { known: true, unit: ov, cost: ov * qty, available: Infinity, override: true, needsMore: false };
  }
  const book = books.get(itemId);
  if (!book || book.orders.length === 0) {
    return { known: false, unit: 0, cost: 0, available: 0, override: false, needsMore: !!book?.hasMore };
  }
  const fill = fillFromOrders(book.orders, need);
  const available = book.orders.reduce((s, o) => s + o.remaining, 0);
  const enough = fill.filled >= need - 1e-9;
  return {
    known: enough,
    unit: fill.avgPrice ?? 0,
    cost: enough ? (fill.avgPrice ?? 0) * qty : 0,
    available,
    override: false,
    needsMore: !enough && book.hasMore,
  };
}

/** Cheapest live market sell order (corp stock aside) — the price a seller has to match. */
export function lowestAsk(books: Books, itemId: number): number | undefined {
  return books.get(itemId)?.orders.find((o) => !o.corp)?.price;
}

/** Lowest asks of every loaded book, for "market value" captions. */
export function lowestAsks(books: Books): Map<number, number> {
  const out = new Map<number, number>();
  for (const [id, b] of books) {
    const p = b.orders.find((o) => !o.corp)?.price;
    if (p != null) out.set(id, p);
  }
  return out;
}

import type { GameData } from "../api/types";
import type { Books, SellOrder } from "./orderbook";

/** Test fixtures: game data plus the order books its prices come from. */
export type TestData = GameData & { books: Books };

/** Books with one unlimited (NPC) order per item at a fixed price. */
export function unlimitedBooks(entries: Iterable<[number, number]>): Books {
  const books: Books = new Map();
  for (const [id, price] of entries) {
    if (price > 0) books.set(id, { orders: [order(price, Infinity)], hasMore: false });
  }
  return books;
}

let nextId = 1;
export function order(price: number, remaining: number): SellOrder {
  return { id: nextId++, price, remaining, entered: remaining, stationId: 0, npc: !Number.isFinite(remaining) };
}

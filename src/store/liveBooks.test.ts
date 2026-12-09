import { describe, expect, it } from "vitest";
import type { BooksSnapshot } from "../api/orderbook";
import type { Book } from "../domain/orderbook";
import { pickBooks, type FreshBooks } from "./liveBooks";

const book = (price: number): Book => ({
  orders: [{ id: 1, price, remaining: 1, entered: 1, stationId: 0, npc: false }],
  hasMore: false,
});
const snap = (at: string, entries: [number, Book][]): BooksSnapshot => ({ fetchedAt: at, books: new Map(entries) });
const ms = (at: string) => Date.parse(at);

describe("pickBooks", () => {
  const ci = snap("2026-12-09T06:00:00Z", [
    [1, book(10)],
    [2, book(20)],
  ]);
  const live = snap("2026-12-09T08:00:00Z", [
    [1, book(11)],
    [2, book(21)],
  ]);

  it("uses the newer of the live fetch and the CI snapshot", () => {
    expect(pickBooks(live, ci)).toEqual({ snapshot: live, isLive: true, freshCount: 0 });
    expect(pickBooks(snap("2026-12-09T05:00:00Z", []), ci)).toEqual({ snapshot: ci, isLive: false, freshCount: 0 });
  });

  it("puts calculator books newer than the base over it", () => {
    const fresh: FreshBooks = new Map([
      [1, { book: book(12), at: ms("2026-12-09T09:00:00Z") }], // newer than live → used
      [2, { book: book(5), at: ms("2026-12-09T07:00:00Z") }], // older than live → ignored
      [3, { book: book(30), at: ms("2026-12-09T09:00:00Z") }], // not in the base → added
    ]);
    const { snapshot, isLive, freshCount } = pickBooks(live, ci, fresh);
    expect(isLive).toBe(true);
    expect(freshCount).toBe(2);
    expect(snapshot?.fetchedAt).toBe(live.fetchedAt);
    expect(snapshot?.books.get(1)?.orders[0].price).toBe(12);
    expect(snapshot?.books.get(2)?.orders[0].price).toBe(21);
    expect(snapshot?.books.get(3)?.orders[0].price).toBe(30);
    // The saved live fetch itself is not changed.
    expect(live.books.get(1)?.orders[0].price).toBe(11);
  });

  it("the same base object when no calculator book is newer", () => {
    const fresh: FreshBooks = new Map([[1, { book: book(1), at: ms("2026-12-09T05:00:00Z") }]]);
    expect(pickBooks(null, ci, fresh).snapshot).toBe(ci);
  });

  it("calculator books alone when there is no snapshot, dated by the newest", () => {
    const fresh: FreshBooks = new Map([
      [1, { book: book(1), at: ms("2026-12-09T09:00:00Z") }],
      [2, { book: book(2), at: ms("2026-12-09T10:00:00Z") }],
    ]);
    const { snapshot, freshCount } = pickBooks(null, null, fresh);
    expect(freshCount).toBe(2);
    expect(snapshot?.fetchedAt).toBe("2026-12-09T10:00:00.000Z");
  });
});

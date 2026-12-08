import { describe, expect, it } from "vitest";
import { addCorpOrder, corpStockById, corpUnits, withCorpStock } from "./corpStock";
import { fillFromOrders, lowestAsk, lowestAsks, quote, type Book, type Books, type SellOrder } from "./orderbook";

const order = (id: number, price: number, remaining: number): SellOrder => ({
  id,
  price,
  remaining,
  entered: remaining,
  stationId: 1,
  npc: false,
});

describe("corpStockById", () => {
  const names = new Map([
    [1, "Isogen"],
    [2, "Nocxium"],
  ]);
  it("matches names ignoring case/spacing and drops empty rows", () => {
    const { stock, unknown } = corpStockById(
      [
        { name: " isogen ", price: 215, quantity: 100 },
        { name: "Nocxium", price: 575, quantity: 0 },
        { name: "Silicates", price: 0, quantity: 5 },
        { name: "Mystery", price: 10, quantity: 5 },
      ],
      names,
    );
    expect([...stock]).toEqual([[1, { price: 215, quantity: 100 }]]);
    expect(unknown).toEqual(["Mystery"]);
  });
});

describe("addCorpOrder", () => {
  it("goes before market orders of the same price", () => {
    const book: Book = { orders: [order(1, 100, 5), order(2, 200, 5), order(3, 200, 5)], hasMore: false };
    const next = addCorpOrder(book, { price: 200, quantity: 3 });
    expect(next.orders.map((o) => o.id)).toEqual([1, -1, 2, 3]);
    // the fill keeps that order (stable sort): 5 @100 from market, then 3 @200 from corp
    expect(corpUnits(next, 9)).toBe(3);
    expect(corpUnits(next, 4)).toBe(0);
    expect(fillFromOrders(next.orders, 9).cost).toBe(5 * 100 + 4 * 200);
  });

  it("leaves a book alone when unloaded pages may be cheaper than the corp", () => {
    const book: Book = { orders: [order(1, 100, 5)], hasMore: true };
    expect(addCorpOrder(book, { price: 150, quantity: 3 })).toBe(book);
    expect(addCorpOrder(book, { price: 100, quantity: 3 }).orders.map((o) => o.id)).toEqual([-1, 1]);
  });
});

describe("withCorpStock", () => {
  it("adds stock to loaded books only and keeps the map when nothing changes", () => {
    const books: Books = new Map([
      [1, { orders: [order(1, 220, 10)], hasMore: false }],
      [2, { orders: [], hasMore: false }],
    ]);
    expect(withCorpStock(books, null)).toBe(books);
    const out = withCorpStock(
      books,
      new Map([
        [1, { price: 215, quantity: 100 }],
        [2, { price: 500, quantity: 7 }],
        [3, { price: 1, quantity: 1 }],
      ]),
    );
    expect(out.has(3)).toBe(false);
    // 100 from corp at 215, the rest from the market
    expect(quote(out, new Map(), 1, 105).cost).toBe(100 * 215 + 5 * 220);
    expect(corpUnits(out.get(1), 105)).toBe(100);
    // corp-only item becomes buyable, up to the stock
    expect(quote(out, new Map(), 2, 7).known).toBe(true);
    expect(quote(out, new Map(), 2, 8).known).toBe(false);
  });

  it("never turns corp stock into a sell price", () => {
    const out = withCorpStock(
      new Map([
        [1, { orders: [order(1, 220, 10)], hasMore: false }],
        [2, { orders: [], hasMore: false }],
      ]),
      new Map([
        [1, { price: 215, quantity: 1 }],
        [2, { price: 9, quantity: 1 }],
      ]),
    );
    expect(lowestAsk(out, 1)).toBe(220);
    expect(lowestAsk(out, 2)).toBeUndefined();
    expect([...lowestAsks(out)]).toEqual([[1, 220]]);
  });
});

describe('mode "always"', () => {
  it("buys the whole corp stock first whatever the price, the market supplies the rest", () => {
    const book: Book = { orders: [order(1, 100, 5), order(2, 200, 5)], hasMore: true };
    const next = addCorpOrder(book, { price: 300, quantity: 3 }, "always");
    expect(next.orders.map((o) => o.id)).toEqual([-1, 1, 2]);
    expect(corpUnits(next, 2)).toBe(2);
    expect(corpUnits(next, 9)).toBe(3);
    // fill order kept even after a price sort: 3 @300 corp, then 5 @100, 1 @200
    expect(fillFromOrders([...next.orders].reverse(), 9).cost).toBe(3 * 300 + 5 * 100 + 1 * 200);
    expect(lowestAsk(new Map([[1, next]]), 1)).toBe(100);
  });
});

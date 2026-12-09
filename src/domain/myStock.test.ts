import { describe, expect, it } from "vitest";
import { mergeOwned, parseStock, serializeStock } from "./myStock";

describe("parseStock / serializeStock", () => {
  it("keeps only positive numeric quantities", () => {
    expect(parseStock('{"5":3,"6":0,"x":2,"7":"a"}')).toEqual(new Map([[5, 3]]));
  });
  it("empty on missing or broken input", () => {
    expect(parseStock(null)).toEqual(new Map());
    expect(parseStock("{bad")).toEqual(new Map());
    expect(parseStock("[1,2]")).toEqual(new Map());
  });
  it("round-trips", () => {
    const m = new Map([
      [10701000201, 5],
      [3, 1200],
    ]);
    expect(parseStock(serializeStock(m))).toEqual(m);
  });
});

describe("mergeOwned", () => {
  it("a mark replaces the stock quantity of its item, 0 included", () => {
    const stock = new Map([
      [1, 5],
      [2, 3],
    ]);
    const marks = new Map([
      [1, 1],
      [2, 0],
      [3, 4],
    ]);
    expect(mergeOwned(stock, marks)).toEqual(
      new Map([
        [1, 1],
        [3, 4],
      ]),
    );
  });
  it("no stock → the marks of at least 1", () => {
    expect(
      mergeOwned(
        null,
        new Map([
          [1, 0],
          [2, 2],
        ]),
      ),
    ).toEqual(new Map([[2, 2]]));
  });
});

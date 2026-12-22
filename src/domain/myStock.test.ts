import { describe, expect, it } from "vitest";
import { enabledTotal, mergeOwned, newStationId, stationsFrom, stationsToJson, type StockStation } from "./myStock";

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

describe("stations", () => {
  const st = (id: string, enabled: boolean, items: [number, number][]): StockStation => ({
    id,
    name: id,
    enabled,
    items: new Map(items),
  });

  it("drops bad items and bad stations", () => {
    const raw = [
      { id: "g1", name: "A", enabled: true, items: { "5": 0, x: 2, "6": 4, "7": "a" } },
      { name: "no id" },
      "junk",
    ];
    expect(stationsFrom(raw)).toEqual([{ id: "g1", name: "A", enabled: true, items: new Map([[6, 4]]) }]);
    expect(stationsFrom(null)).toEqual([]);
    expect(stationsFrom({ a: 1 })).toEqual([]);
  });
  it("round-trips through JSON", () => {
    const s = [st("g1", true, [[1, 2]]), st("g3", false, [])];
    expect(stationsFrom(JSON.parse(JSON.stringify(stationsToJson(s))))).toEqual(s);
  });
  it("enabledTotal sums only enabled stations", () => {
    expect(
      enabledTotal([
        st("A", true, [
          [1, 5],
          [2, 1],
        ]),
        st("B", true, [[1, 3]]),
        st("C", false, [[2, 100]]),
      ]),
    ).toEqual(
      new Map([
        [1, 8],
        [2, 1],
      ]),
    );
  });
  it("newStationId continues the numbering", () => {
    expect(newStationId([st("g1", true, []), st("g7", true, [])])).toBe("g8");
    expect(newStationId([])).toBe("g1");
  });
});

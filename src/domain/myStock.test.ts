import { describe, expect, it } from "vitest";
import {
  enabledTotal,
  mergeOwned,
  newStationId,
  parseStations,
  parseStock,
  serializeStations,
  serializeStock,
  type StockStation,
} from "./myStock";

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

describe("stations", () => {
  const st = (id: string, enabled: boolean, items: [number, number][]): StockStation => ({
    id,
    name: id,
    enabled,
    items: new Map(items),
  });

  it("migrates the flat v1 stock into one enabled station", () => {
    expect(parseStations(null, '{"5":3}', "Склад")).toEqual([
      { id: "g1", name: "Склад", enabled: true, items: new Map([[5, 3]]) },
    ]);
  });
  it("v2 wins over v1; broken v2 falls back to v1; nothing → []", () => {
    const v2 = serializeStations([st("g2", false, [[7, 1]])]);
    expect(parseStations(v2, '{"5":3}', "S")).toEqual([st("g2", false, [[7, 1]])]);
    expect(parseStations("{bad", '{"5":3}', "S")).toEqual([
      { id: "g1", name: "S", enabled: true, items: new Map([[5, 3]]) },
    ]);
    expect(parseStations(null, null, "S")).toEqual([]);
    expect(parseStations(null, "{}", "S")).toEqual([]);
  });
  it("drops bad items and bad stations", () => {
    const raw = JSON.stringify([
      { id: "g1", name: "A", enabled: true, items: { "5": 0, x: 2, "6": 4 } },
      { name: "no id" },
      "junk",
    ]);
    expect(parseStations(raw, null, "S")).toEqual([{ id: "g1", name: "A", enabled: true, items: new Map([[6, 4]]) }]);
  });
  it("an empty v2 list stays empty (all stations deleted), even with v1 present", () => {
    expect(parseStations("[]", '{"5":3}', "S")).toEqual([]);
  });
  it("round-trips", () => {
    const s = [st("g1", true, [[1, 2]]), st("g3", false, [])];
    expect(parseStations(serializeStations(s), null, "S")).toEqual(s);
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

import { describe, expect, it } from "vitest";
import { parseCorpSheet, parseCsv, parseSheetNumber } from "./corpStock";

const CSV = [
  "1 corp coin to ISK rate,1000000,,",
  ",,,",
  "name,price corp coins,price ISK,count",
  "Tritanium,,0,",
  'Isogen,"0,00023",230,20 000 000',
  'Zydrine,"0,0018","1 800,00",2000000',
  "Heavy Water,,,",
].join("\r\n");

describe("parseCsv", () => {
  it("handles quotes, escaped quotes and CRLF", () => {
    expect(parseCsv('a,"b,c","d ""e"""\r\n1,2,3')).toEqual([
      ["a", "b,c", 'd "e"'],
      ["1", "2", "3"],
    ]);
  });
});

describe("parseSheetNumber", () => {
  it("reads space-grouped, comma-decimal numbers", () => {
    expect(parseSheetNumber("1 900,00")).toBe(1900);
    expect(parseSheetNumber("140 000 000")).toBe(140_000_000);
    expect(parseSheetNumber("")).toBeNaN();
  });
});

describe("parseCorpSheet", () => {
  it("finds the columns by header and reads every row", () => {
    const sheet = parseCorpSheet(CSV);
    expect(sheet.updatedAt).toBeNull();
    expect(sheet.rows).toEqual([
      { name: "Tritanium", price: 0, quantity: NaN },
      { name: "Isogen", price: 230, quantity: 20_000_000 },
      { name: "Zydrine", price: 1800, quantity: 2_000_000 },
      { name: "Heavy Water", price: NaN, quantity: NaN },
    ]);
  });

  it("throws without a header row", () => {
    expect(() => parseCorpSheet("a,b\n1,2")).toThrow();
  });
});

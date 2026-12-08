import { describe, expect, it } from "vitest";
import { parseCorpSheet, parseCsv, parseSheetNumber } from "./corpStock";

const CSV = [
  "Статус цен:,Останнє оновлення: 2026-12-01 19:50:40,,,,,,,,",
  'РАЗОМ:,,,,,,,"64 856 325 600,00","64 856,33",',
  "Категорія,Item (EN),Ціна Jita (Sell),Корп. %,Викуп ISK/шт,Бали/шт,Кількість (шт),Всього ISK,Всього Балів,Як давно оновлювалась ціна ",
  'Minerals,Tritanium,"1,00","0,85","0,85","0,000001",0,"0,00","0,000000000",170:07:08',
  'Minerals,Isogen,"215,00","0,82","176,30","0,000176",140 000 000,"24 682 000 000,00","24682,000000000",164:12:27',
  'Minerals,Zydrine,"1 900,00","0,82","1 558,00","0,001558",4 400 000,"6 855 200 000,00","6855,2",164:12:24',
  'Implants ,Ascension Neural Compiler,"23 099 999,00","0,85","19 634 999,15","19,634999",0,"0,00","0,00",164:18:08',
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
    expect(sheet.updatedAt).toBe("2026-12-01 19:50:40");
    expect(sheet.rows).toEqual([
      { name: "Tritanium", price: 1, quantity: 0 },
      { name: "Isogen", price: 215, quantity: 140_000_000 },
      { name: "Zydrine", price: 1900, quantity: 4_400_000 },
      { name: "Ascension Neural Compiler", price: 23_099_999, quantity: 0 },
    ]);
  });

  it("throws without a header row", () => {
    expect(() => parseCorpSheet("a,b\n1,2")).toThrow();
  });
});

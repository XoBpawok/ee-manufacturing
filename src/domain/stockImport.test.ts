import { describe, expect, it } from "vitest";
import { parseGameExport } from "./stockImport";

const names = new Map<number, string>([
  [1, "Reaper"],
  [2, "Resource Extraction Management Center"],
  [3, "Condensed Alloy"],
  [9, "Liquid Ozone"],
  [11, "Widget 2"],
]);

describe("parseGameExport", () => {
  it("parses the in-game export, skipping the header; unknown names are reported", () => {
    const text = `ID Names Quantity Valuation 
1 Reaper 1 3684.0 
2 Resource Extraction Management Center 2 3220610686.14 
3 Condensed Alloy 1073507 419483595.32 
4 Precious Alloy 365607 408123438.03 
9 Liquid Ozone 2203935 989456618.25`;
    expect(parseGameExport(text, names)).toEqual({
      items: new Map([
        [1, 1],
        [2, 2],
        [3, 1073507],
        [9, 2203935],
      ]),
      unknown: ["4 Precious Alloy 365607 408123438.03"],
    });
  });
  it("names match without case; duplicates add up", () => {
    expect(parseGameExport("1 condensed alloy 5 1.0\n2 Condensed Alloy 7 2", names).items).toEqual(new Map([[3, 12]]));
  });
  it("tabs, CRLF and several spaces", () => {
    expect(parseGameExport("1\tReaper\t1\t3684.0\r\n2  Liquid   Ozone  3  4.5\r\n", names).items).toEqual(
      new Map([
        [1, 1],
        [9, 3],
      ]),
    );
  });
  it("thousands separators in the quantity", () => {
    expect(parseGameExport("3 Condensed Alloy 1,073,507 419483595.32", names).items).toEqual(new Map([[3, 1073507]]));
    expect(parseGameExport("3 Condensed Alloy 1 073 507 419483595.32", names).items).toEqual(new Map([[3, 1073507]]));
  });
  it("a name ending in a number", () => {
    expect(parseGameExport("1 Widget 2 40 10.5", names).items).toEqual(new Map([[11, 40]]));
  });
  it("valuation in scientific notation", () => {
    expect(parseGameExport("2 Resource Extraction Management Center 2 3.22061E+09", names).items).toEqual(
      new Map([[2, 2]]),
    );
  });
  it("garbage and empty input", () => {
    expect(parseGameExport("garbage", names)).toEqual({ items: new Map(), unknown: ["garbage"] });
    expect(parseGameExport("  \n", names)).toEqual({ items: new Map(), unknown: [] });
  });
});

import { describe, expect, it } from "vitest";
import { brushRange } from "./brush";

// plot from x = 50 to x = 950 shows [1000, 10000] ms
const plot = { left: 50, right: 950, from: 1000, to: 10000 };

describe("brushRange", () => {
  it("maps a drag to times, in either direction", () => {
    expect(brushRange(50, 500, plot)).toEqual({ from: 1000, to: 5500 });
    expect(brushRange(500, 50, plot)).toEqual({ from: 1000, to: 5500 });
  });
  it("clamps to the plot", () => {
    expect(brushRange(0, 2000, plot)).toEqual({ from: 1000, to: 10000 });
  });
  it("a click or a tiny drag selects nothing", () => {
    expect(brushRange(300, 305, plot)).toBeNull();
  });
});

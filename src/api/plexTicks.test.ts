import { describe, expect, it } from "vitest";
import { toTick } from "./plexTicks";

describe("toTick", () => {
  it("maps a PostgREST row, bigint strings and null fill entries included", () => {
    expect(
      toTick({
        at: "2026-12-10T00:17:00+00:00",
        ask: 8305000,
        fill: { "100": 8380951, "10000": null },
        units: "205373",
        orders: 220,
        sold: null,
        probable: "3",
        vwap: null,
        stale: false,
      }),
    ).toEqual({
      at: Date.UTC(2026, 11, 10, 0, 17),
      ask: 8305000,
      fill: { "100": 8380951, "10000": null },
      units: 205373,
      orders: 220,
      sold: null,
      probable: 3,
      vwap: null,
      stale: false,
    });
  });

  it("unreadable at → null", () => {
    expect(toTick({ at: "x" })).toBeNull();
  });
});

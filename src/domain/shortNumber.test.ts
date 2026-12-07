import { describe, expect, it } from "vitest";
import { formatISKShort } from "./shortNumber";

describe("formatISKShort", () => {
  it("abbreviates to K / M / B with up to 3 significant digits", () => {
    expect(formatISKShort(159_900_069)).toBe("160M");
    expect(formatISKShort(1_234_000_000)).toBe("1.23B");
    expect(formatISKShort(12_340)).toBe("12.3K");
    expect(formatISKShort(950)).toBe("950");
  });
});

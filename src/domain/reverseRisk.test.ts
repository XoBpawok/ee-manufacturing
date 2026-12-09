import { describe, expect, it } from "vitest";
import { attemptsForConfidence } from "./reverseRisk";

describe("attemptsForConfidence", () => {
  it("1 прогін, шанс 40%: 90% — 5 спроб (1 − 0.6⁵ = 92%, 1 − 0.6⁴ = 87%)", () => {
    expect(attemptsForConfidence(1, 0.4, 0.9)).toBe(5);
    expect(attemptsForConfidence(1, 0.4, 0.5)).toBe(2);
  });

  it("шанс 100% — рівно стільки, скільки прогонів", () => {
    expect(attemptsForConfidence(7, 1)).toBe(7);
  });

  it("багато прогонів: близько до середнього, але вище", () => {
    const n = attemptsForConfidence(100, 0.4, 0.9);
    expect(n).toBeGreaterThan(250);
    expect(n).toBeLessThan(290);
  });

  it("дуже багато прогонів не падає (p^r не обнуляється)", () => {
    const n = attemptsForConfidence(1000, 0.3, 0.9);
    expect(n).toBeGreaterThan(1000 / 0.3);
    expect(Number.isFinite(n)).toBe(true);
  });
});

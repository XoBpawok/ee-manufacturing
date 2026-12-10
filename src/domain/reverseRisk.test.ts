import { describe, expect, it } from "vitest";
import { attemptsForConfidence, successesAtConfidence } from "./reverseRisk";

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

describe("successesAtConfidence", () => {
  it("is the binomial lower bound at 90%", () => {
    expect(successesAtConfidence(10, 1)).toBe(10);
    expect(successesAtConfidence(10, 0)).toBe(0);
    expect(successesAtConfidence(0, 0.4)).toBe(0);
    expect(successesAtConfidence(10, 0.4)).toBe(2); // P(≥2)=0.954, P(≥3)=0.833
    expect(successesAtConfidence(1, 0.4)).toBe(0);
  });
});

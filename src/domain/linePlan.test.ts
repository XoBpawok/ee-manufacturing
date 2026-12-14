import { describe, expect, it } from "vitest";
import { planLines, type PlanItem } from "./linePlan";

const item = (p: Partial<PlanItem> & { id: number }): PlanItem => ({
  profit: 1,
  demand: 1,
  tm: 0,
  tr: 0,
  unitCost: 1,
  runUnits: 1,
  ...p,
});

describe("planLines", () => {
  it("fills the most profitable per line first", () => {
    const plan = planLines(
      [item({ id: 1, profit: 100, tm: 86400, demand: 1 }), item({ id: 2, profit: 150, tm: 43200, demand: 1 })],
      1,
      1,
    );
    expect(plan.perDay).toBeCloseTo(200, 6);
  });

  it("respects the reverse queue separately", () => {
    const plan = planLines(
      [item({ id: 1, profit: 100, tr: 86400, demand: 2 }), item({ id: 2, profit: 60, tm: 86400, demand: 1 })],
      1,
      1,
    );
    expect(plan.perDay).toBeCloseTo(160, 6);
  });

  it("matches brute force on small instances", () => {
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let n = 0; n < 30; n++) {
      const items = [1, 2, 3].map((id) =>
        item({
          id,
          profit: 1 + rnd() * 100,
          demand: 1 + rnd() * 3,
          tm: rnd() * 86400,
          tr: rnd() < 0.5 ? 0 : rnd() * 86400,
        }),
      );
      const M = 1,
        R = 1;
      let best = 0;
      const steps = 10;
      for (let a = 0; a <= steps; a++)
        for (let b = 0; b <= steps; b++)
          for (let c = 0; c <= steps; c++) {
            const x = [a, b, c].map((k, i) => (k / steps) * items[i].demand);
            const m = x.reduce((s, v, i) => s + v * items[i].tm, 0);
            const r = x.reduce((s, v, i) => s + v * items[i].tr, 0);
            if (m > 86400 * M + 1e-6 || r > 86400 * R + 1e-6) continue;
            best = Math.max(
              best,
              x.reduce((s, v, i) => s + v * items[i].profit, 0),
            );
          }
      expect(planLines(items, M, R).perDay).toBeGreaterThanOrEqual(best - 1e-6);
    }
  });

  it("items without a queue need no lines", () => {
    const plan = planLines([item({ id: 1, profit: 5, demand: 3 })], 1, 1);
    expect(plan.units.get(1)).toBe(3);
    expect(plan.usedM).toBe(0);
    expect(plan.usedR).toBe(0);
  });

  it("capital is at least one run per planned item", () => {
    const plan = planLines([item({ id: 1, profit: 10, demand: 0.01, tm: 60, unitCost: 1000, runUnits: 10 })], 1, 1);
    expect(plan.capital).toBe(10000);
  });

  it("skips unprofitable items", () => {
    const plan = planLines([item({ id: 1, profit: 0, tm: 10 }), item({ id: 2, profit: -5, tm: 10 })], 1, 1);
    expect(plan.units.size).toBe(0);
    expect(plan.perDay).toBe(0);
  });
});

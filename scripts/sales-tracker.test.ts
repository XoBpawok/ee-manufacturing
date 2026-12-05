import { describe, expect, it } from "vitest";
import { advance, summarize } from "./sales-tracker.mjs";

const H = 3_600_000;
const T0 = Date.UTC(2026, 11, 1, 0);
const at = (hours: number) => new Date(T0 + hours * H).toISOString();
const sec = (hours: number) => Math.round((T0 + hours * H) / 1000);

type Orders = Record<string, [number, number, number]>;
const obs = (hours: number, orders: Orders, failed: number[] = []) => ({ fetched_at: at(hours), failed, orders });

describe("sales tracker", () => {
  it("first run only records state; later runs count sold increases", () => {
    let s = advance(null, obs(0, { 1: [7, 3, sec(-50)] }));
    expect(s.started_at).toBe(at(0));
    expect(summarize(s).items).toEqual({});

    s = advance(s, obs(6, { 1: [7, 5, sec(-50)] })); // +2 on a known order
    expect(summarize(s).items).toEqual({ 7: [2, 2, 2] });
  });

  it("counts a new order fully only if it was listed after the previous run", () => {
    let s = advance(null, obs(0, {}));
    s = advance(s, obs(6, {
      2: [7, 4, sec(3)], // listed between runs → 4 sold in this interval
      3: [7, 9, sec(-100)], // old order just reached page 0 → unknown when sold
    }));
    expect(summarize(s).items).toEqual({ 7: [4, 4, 4] });
  });

  it("splits windows by age and drops buckets older than 31 days", () => {
    let s = advance(null, obs(0, { 1: [7, 0, sec(-1)] }));
    s = advance(s, obs(6, { 1: [7, 1, sec(-1)] })); // 1 sold at h6
    s = advance(s, obs(6 + 24 * 3, { 1: [7, 3, sec(-1)] })); // +2 three days later
    s = advance(s, obs(6 + 24 * 3 + 6, { 1: [7, 6, sec(-1)] })); // +3 six hours later
    expect(summarize(s).items).toEqual({ 7: [5, 6, 6] });

    s = advance(s, obs(6 + 24 * 40, { 1: [7, 6, sec(-1)] }));
    expect(Object.keys(s.buckets)).toHaveLength(0);
    expect(summarize(s).items).toEqual({});
  });

  it("keeps previous orders of items whose request failed", () => {
    let s = advance(null, obs(0, { 1: [7, 1, sec(-1)], 2: [8, 0, sec(-1)] }));
    s = advance(s, obs(6, { 2: [8, 0, sec(-1)] }, [7])); // item 7 failed
    expect(s.orders[1]).toEqual([7, 1, sec(-1)]);
    s = advance(s, obs(12, { 1: [7, 4, sec(-1)], 2: [8, 0, sec(-1)] }));
    expect(summarize(s).items).toEqual({ 7: [3, 3, 3] });
  });
});

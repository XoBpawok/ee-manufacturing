import { describe, expect, it } from "vitest";
import { buildTick } from "./plex-tick.mjs";

const T0 = Date.UTC(2026, 11, 10, 12);
const iso = (hours: number) => new Date(T0 + hours * 3_600_000).toISOString();
/** issue_date as echoes.mobi gives it: UTC without a zone. */
const issue = (hours: number) => iso(hours).replace(/\.\d+Z$/, "");
const sec = (hours: number) => Math.round((T0 + hours * 3_600_000) / 1000);

type O = { id: number; price: number; rem: number; entered: number; issued: number; npc?: boolean; bid?: number };
const order = (o: O) => ({
  order_id: o.id,
  bid: o.bid ?? 0,
  price: o.price,
  vol_remaining: o.rem,
  vol_entered: o.entered,
  issue_date: issue(o.issued),
  npc: o.npc ?? false,
  vol_remaining_unlimited: false,
  vol_entered_unlimited: false,
});

const base = { typeId: 28007000000, nowIso: iso(0), complete: true, stale: false, cutoff: null, supply: null };

describe("buildTick", () => {
  it("first run: ask/fill/units set, sold null, nextOrders built", () => {
    const orders = [order({ id: 1, price: 10, rem: 60, entered: 70, issued: -5 })];
    const { tick, nextOrders } = buildTick({ ...base, orders, prev: null, prevAt: null });
    expect(tick).toMatchObject({ type_id: 28007000000, at: iso(0), ask: 10, units: 60, orders: 1, stale: false });
    expect(tick.sold).toBeNull();
    expect(tick.probable).toBeNull();
    expect(tick.vwap).toBeNull();
    expect(nextOrders).toEqual({ 1: [10, sec(-5), 10, 60] });
  });

  it("fill walks the book", () => {
    const orders = [
      order({ id: 2, price: 20, rem: 100, entered: 100, issued: -5 }),
      order({ id: 1, price: 10, rem: 60, entered: 60, issued: -5 }),
    ];
    const { tick } = buildTick({ ...base, orders, prev: null, prevAt: null });
    expect(tick.ask).toBe(10);
    expect(tick.fill).toEqual({ 100: 14, 1000: null, 10000: null });
  });

  it("sold = increment of known order + new order after prev run", () => {
    const orders = [
      order({ id: 1, price: 10, rem: 92, entered: 100, issued: -10 }), // sold 8, was 5 → +3
      order({ id: 2, price: 20, rem: 7, entered: 10, issued: -0.5 }), // new after prevAt, sold 3
      order({ id: 3, price: 30, rem: 5, entered: 9, issued: -5 }), // new but issued before prevAt → unknown
    ];
    const prev = { 1: [5, sec(-10), 10, 95] as [number, number, number, number] };
    const { tick, nextOrders } = buildTick({ ...base, orders, prev, prevAt: iso(-1) });
    expect(tick.sold).toBe(6);
    expect(tick.vwap).toBeCloseTo((3 * 10 + 3 * 20) / 6);
    expect(tick.probable).toBe(0);
    expect(nextOrders?.[2]).toEqual([3, sec(-0.5), 20, 7]);
  });

  it("vanished young order → probable = its remaining; expired-age order ignored", () => {
    const orders = [order({ id: 1, price: 10, rem: 50, entered: 50, issued: -5 })];
    const prev = {
      1: [0, sec(-5), 10, 50] as [number, number, number, number],
      2: [0, sec(-24), 12, 40] as [number, number, number, number], // young, vanished
      3: [0, sec(-7 * 24), 12, 99] as [number, number, number, number], // ~7 days old: may have expired
    };
    const { tick } = buildTick({ ...base, orders, prev, prevAt: iso(-1) });
    expect(tick.sold).toBe(0);
    expect(tick.vwap).toBeNull();
    expect(tick.probable).toBe(40);
  });

  it("incomplete book → fill/units/orders/sold null, nextOrders null, ask still set", () => {
    const orders = [order({ id: 1, price: 10, rem: 60, entered: 60, issued: -5 })];
    const prev = { 1: [0, sec(-5), 10, 60] as [number, number, number, number] };
    const { tick, nextOrders } = buildTick({ ...base, complete: false, orders, prev, prevAt: iso(-1) });
    expect(tick.ask).toBe(10);
    expect(tick.fill).toBeNull();
    expect(tick.units).toBeNull();
    expect(tick.orders).toBeNull();
    expect(tick.sold).toBeNull();
    expect(tick.probable).toBeNull();
    expect(nextOrders).toBeNull();
  });

  it("stale → sold null, nextOrders null, stale true", () => {
    const orders = [order({ id: 1, price: 10, rem: 50, entered: 60, issued: -5 })];
    const prev = { 1: [0, sec(-5), 10, 60] as [number, number, number, number] };
    const { tick, nextOrders } = buildTick({ ...base, stale: true, orders, prev, prevAt: iso(-1) });
    expect(tick.stale).toBe(true);
    expect(tick.sold).toBeNull();
    expect(nextOrders).toBeNull();
  });

  it("no orders fetched at all → ask null, nothing else", () => {
    const { tick, nextOrders } = buildTick({ ...base, complete: false, orders: null, prev: null, prevAt: null });
    expect(tick.ask).toBeNull();
    expect(tick.units).toBeNull();
    expect(nextOrders).toBeNull();
  });

  it("ignores NPC and bid orders", () => {
    const orders = [
      order({ id: 1, price: 5, rem: 10, entered: 10, issued: -5, npc: true }),
      order({ id: 2, price: 4, rem: 10, entered: 10, issued: -5, bid: 1 }),
      order({ id: 3, price: 10, rem: 10, entered: 10, issued: -5 }),
    ];
    const { tick, nextOrders } = buildTick({ ...base, orders, prev: null, prevAt: null });
    expect(tick.ask).toBe(10);
    expect(tick.units).toBe(10);
    expect(tick.orders).toBe(1);
    expect(Object.keys(nextOrders ?? {})).toEqual(["3"]);
  });

  it("units/orders = the larger of summary supply and the visible book", () => {
    const orders = [order({ id: 1, price: 10, rem: 60, entered: 60, issued: -5 })];
    const big = buildTick({ ...base, orders, supply: { units: 500, orders: 9 }, prev: null, prevAt: null }).tick;
    expect(big).toMatchObject({ units: 500, orders: 9 });
    const small = buildTick({ ...base, orders, supply: { units: 5, orders: 0 }, prev: null, prevAt: null }).tick;
    expect(small).toMatchObject({ units: 60, orders: 1 });
  });

  it("paging stalled at a cutoff: vanished orders at or above it are kept, not probable", () => {
    const orders = [order({ id: 1, price: 10, rem: 50, entered: 50, issued: -5 })];
    const prev = {
      1: [0, sec(-5), 10, 50] as [number, number, number, number],
      2: [0, sec(-24), 20, 40] as [number, number, number, number], // at the cutoff: just not visible now
      3: [0, sec(-24), 12, 30] as [number, number, number, number], // below it: vanished → probable
    };
    const { tick, nextOrders } = buildTick({ ...base, cutoff: 20, orders, prev, prevAt: iso(-1) });
    expect(tick.probable).toBe(30);
    expect(nextOrders?.[2]).toEqual(prev[2]);
    expect(nextOrders?.[3]).toBeUndefined();
  });

  it("orders carried beyond the cutoff are dropped once older than an order's 7-day life", () => {
    const orders = [order({ id: 1, price: 10, rem: 50, entered: 50, issued: -5 })];
    const prev = {
      1: [0, sec(-5), 10, 50] as [number, number, number, number],
      2: [0, sec(-24), 20, 40] as [number, number, number, number],
      3: [0, sec(-7 * 24 - 1), 20, 40] as [number, number, number, number], // expired by now
    };
    const { tick, nextOrders } = buildTick({ ...base, cutoff: 20, orders, prev, prevAt: iso(-1) });
    expect(nextOrders?.[2]).toEqual(prev[2]);
    expect(nextOrders?.[3]).toBeUndefined();
    expect(tick.probable).toBe(0);
  });
});

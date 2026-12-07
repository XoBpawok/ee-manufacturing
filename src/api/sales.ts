import type { SaleDeal, SalesData } from "../domain/sales";
import type { AskPoint } from "../domain/marketHistory";

// public/data/sales.json — written by CI (scripts/track-sales.mjs), absent locally unless
// the tracker was run. Format: { updated_at, started_at, items: { [type_id]: [day, week, month] },
// prices?: { [type_id]: ([avg, min, max] | null)[3] }, probable?: { [type_id]: [day, week, month] },
// real?: { [type_id]: [vwap7d, units7d] } } — the optional parts are absent in files from before they were tracked.
const SALES_URL = `${import.meta.env.BASE_URL}data/sales.json`;

interface RawSales {
  updated_at: string;
  started_at: string;
  items: Record<string, [number, number, number]>;
  prices?: Record<string, ([number, number, number] | null)[]>;
  probable?: Record<string, [number, number, number]>;
  real?: Record<string, [number, number]>;
}

/** Pure: file → domain. */
export function parseSales(raw: RawSales): SalesData {
  return {
    updatedAt: Date.parse(raw.updated_at),
    startedAt: Date.parse(raw.started_at),
    items: new Map(Object.entries(raw.items).map(([id, v]) => [Number(id), v])),
    prices: new Map(
      Object.entries(raw.prices ?? {}).map(([id, ws]) => [
        Number(id),
        ws.map((w) => (w ? { avg: w[0], min: w[1], max: w[2] } : null)),
      ]),
    ),
    probable: new Map(Object.entries(raw.probable ?? {}).map(([id, v]) => [Number(id), v])),
    real: new Map(Object.entries(raw.real ?? {}).map(([id, [vwap, units]]) => [Number(id), { vwap, units }])),
  };
}

let salesPromise: Promise<SalesData | null> | null = null;

/** Loads the sales summary once; null when it is missing or broken. */
export function loadSales(): Promise<SalesData | null> {
  salesPromise ??= fetch(SALES_URL)
    .then(async (r) => (r.ok ? parseSales((await r.json()) as RawSales) : null))
    .catch(() => null);
  return salesPromise;
}

// public/data/market/{type_id}.json — an item's deals (newest first) and cheapest-ask history
// (oldest first) over 30 days, loaded when its market card opens. Format: { updated_at,
// started_at, deals: [[run_unix_s, units, price, probable 0|1?]], asks: [[run_unix_s, price, volume]] }.
const MARKET_URL = (itemId: number) => `${import.meta.env.BASE_URL}data/market/${itemId}.json`;

interface RawMarket {
  updated_at: string;
  started_at: string;
  deals: [number, number, number, number?][];
  asks: [number, number, number][];
}

export interface MarketHistory {
  updatedAt: number;
  startedAt: number;
  /** Newest first. */
  deals: SaleDeal[];
  /** Oldest first. */
  asks: AskPoint[];
}

/** Pure: file → domain. */
export function parseMarketHistory(raw: RawMarket): MarketHistory {
  return {
    updatedAt: Date.parse(raw.updated_at),
    startedAt: Date.parse(raw.started_at),
    deals: raw.deals.map(([t, units, price, probable]) => ({ at: t * 1000, units, price, probable: probable === 1 })),
    asks: raw.asks.map(([t, price, volume]) => ({ at: t * 1000, price, volume })),
  };
}

const marketCache = new Map<number, Promise<MarketHistory | null>>();

/** An item's market history; null when it has none (no file) or loading failed (then a retry is allowed). */
export function loadMarketHistory(itemId: number): Promise<MarketHistory | null> {
  let p = marketCache.get(itemId);
  if (!p) {
    p = fetch(MARKET_URL(itemId))
      .then(async (r) => (r.ok ? parseMarketHistory((await r.json()) as RawMarket) : null))
      .catch(() => null)
      .then((h) => {
        if (!h) marketCache.delete(itemId);
        return h;
      });
    marketCache.set(itemId, p);
  }
  return p;
}

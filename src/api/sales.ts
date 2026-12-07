import type { SaleDeal, SalesData } from "../domain/sales";

// public/data/sales.json — written by CI (scripts/track-sales.mjs), absent locally unless
// the tracker was run. Format: { updated_at, started_at, items: { [type_id]: [day, week, month] },
// prices?: { [type_id]: ([avg, min, max] | null)[3] } } — prices absent in files from before they were tracked.
const SALES_URL = `${import.meta.env.BASE_URL}data/sales.json`;

interface RawSales {
  updated_at: string;
  started_at: string;
  items: Record<string, [number, number, number]>;
  prices?: Record<string, ([number, number, number] | null)[]>;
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

// public/data/sales-deals.json — every tracked priced deal of the last 30 days, loaded only when
// a user opens the list. Format: { updated_at, items: { [type_id]: [[run_unix_s, units, price]] } }.
const DEALS_URL = `${import.meta.env.BASE_URL}data/sales-deals.json`;

interface RawDeals {
  updated_at: string;
  items: Record<string, [number, number, number][]>;
}

/** Pure: file → domain (deals stay newest first, as written). */
export function parseSaleDeals(raw: RawDeals): Map<number, SaleDeal[]> {
  return new Map(
    Object.entries(raw.items).map(([id, list]) => [
      Number(id),
      list.map(([t, units, price]) => ({ at: t * 1000, units, price })),
    ]),
  );
}

let dealsPromise: Promise<Map<number, SaleDeal[]> | null> | null = null;

/** Loads all deals once; null when the file is missing or broken (then a retry is allowed). */
export function loadSaleDeals(): Promise<Map<number, SaleDeal[]> | null> {
  dealsPromise ??= fetch(DEALS_URL)
    .then(async (r) => (r.ok ? parseSaleDeals((await r.json()) as RawDeals) : null))
    .catch(() => null)
    .then((d) => {
      if (!d) dealsPromise = null;
      return d;
    });
  return dealsPromise;
}

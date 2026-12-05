import type { SalesData } from "../domain/sales";

// public/data/sales.json — written by CI (scripts/track-sales.mjs), absent locally unless
// the tracker was run. Format: { updated_at, started_at, items: { [type_id]: [day, week, month] } }.
const SALES_URL = `${import.meta.env.BASE_URL}data/sales.json`;

interface RawSales {
  updated_at: string;
  started_at: string;
  items: Record<string, [number, number, number]>;
}

/** Pure: file → domain. */
export function parseSales(raw: RawSales): SalesData {
  return {
    updatedAt: Date.parse(raw.updated_at),
    startedAt: Date.parse(raw.started_at),
    items: new Map(Object.entries(raw.items).map(([id, v]) => [Number(id), v])),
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

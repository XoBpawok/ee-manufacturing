// Weekly average trade prices from echoes.mobi (/data/prices.json). Not used for costing
// (they lie for rarely traded items — see CLAUDE.md «Ціни»), only as a second reference
// for "what does this item normally cost" on the cheap-orders page. Live first, then the
// CI snapshot (scripts/fetch-data.mjs); an empty map when both fail.

const LIVE_URL = "https://echoes.mobi/data/prices.json";
const SNAPSHOT_URL = `${import.meta.env.BASE_URL}data/prices.json`;

interface RawPrices {
  fetched_at?: string;
  prices: Record<string, { avg?: number | null; avg_no_outliers?: number | null }>;
}

export interface WeeklyPrices {
  /** When echoes.mobi computed them (ms); null if unknown. */
  asOf: number | null;
  /** itemId → average price without outliers (or the plain average). */
  prices: Map<number, number>;
}

/** Pure: file → domain. */
export function parseWeeklyPrices(raw: RawPrices): WeeklyPrices {
  const prices = new Map<number, number>();
  for (const [id, p] of Object.entries(raw.prices ?? {})) {
    const v = p?.avg_no_outliers ?? p?.avg;
    if (typeof v === "number" && v > 0) prices.set(Number(id), v);
  }
  const asOf = raw.fetched_at ? Date.parse(raw.fetched_at) : NaN;
  return { asOf: Number.isFinite(asOf) ? asOf : null, prices };
}

async function load(url: string): Promise<WeeklyPrices> {
  const res = await fetch(url, { cache: "no-cache", headers: { Accept: "application/json" } });
  if (!res.ok) throw new Error(`${url} → HTTP ${res.status}`);
  return parseWeeklyPrices((await res.json()) as RawPrices);
}

let promise: Promise<WeeklyPrices> | null = null;

export function loadWeeklyPrices(): Promise<WeeklyPrices> {
  promise ??= load(LIVE_URL)
    .catch(() => load(SNAPSHOT_URL))
    .catch(() => ({ asOf: null, prices: new Map<number, number>() }));
  return promise;
}

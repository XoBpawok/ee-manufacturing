// Shared types of the PLEX page (see CLAUDE.md «PLEX»).

/** PLEX — the only PLEX item with market orders (packs, Omega, licence extension have none). */
export const PLEX_ID = 28007000000;

/** One price at a moment (ms UTC). */
export interface PricePoint {
  t: number;
  price: number;
}

/** One hourly row of Supabase plex_ticks (scripts/fetch-plex.mjs), `at` in ms. */
export interface PlexTick {
  at: number;
  /** Cheapest player sell order. */
  ask: number | null;
  /** Depth (units, as string) → average buy price walking the book; null when the book is thinner. */
  fill: Record<string, number | null> | null;
  units: number | null;
  orders: number | null;
  /** Confirmed sales since the previous tick; null = unknown. */
  sold: number | null;
  /** Remaining units of vanished orders (bought out or cancelled) — shown only. */
  probable: number | null;
  vwap: number | null;
  /** echoes.mobi answered from its stored book. */
  stale: boolean;
}

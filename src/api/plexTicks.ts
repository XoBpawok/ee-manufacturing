// Hourly PLEX ticks (Supabase plex_ticks, written by .github/workflows/plex.yml). Anon reads; [] without Supabase.
import { PLEX_ID, type PlexTick } from "../domain/plexTypes";
import { getClient, pricesConfigured } from "./prices";

const TABLE = "plex_ticks";
const PAGE = 1000;

const num = (v: unknown): number | null => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));

/** Pure: a row as PostgREST returns it (bigint may come as a string) → PlexTick; null when `at` is unreadable. */
export function toTick(r: Record<string, unknown>): PlexTick | null {
  const at = typeof r.at === "string" ? Date.parse(r.at) : NaN;
  if (!Number.isFinite(at)) return null;
  let fill: Record<string, number | null> | null = null;
  if (r.fill && typeof r.fill === "object") {
    fill = {};
    for (const [k, v] of Object.entries(r.fill as Record<string, unknown>)) fill[k] = num(v);
  }
  return {
    at,
    ask: num(r.ask),
    fill,
    units: num(r.units),
    orders: num(r.orders),
    sold: num(r.sold),
    probable: num(r.probable),
    vwap: num(r.vwap),
    stale: r.stale === true,
  };
}

/** Ticks of PLEX ordered by time (after `sinceMs` when given). [] when Supabase is off or on any error. */
export async function fetchPlexTicks(sinceMs?: number): Promise<PlexTick[]> {
  if (!pricesConfigured()) return [];
  const out: PlexTick[] = [];
  try {
    for (let from = 0; ; from += PAGE) {
      let q = getClient()
        .from(TABLE)
        .select("at, ask, fill, units, orders, sold, probable, vwap, stale")
        .eq("type_id", PLEX_ID);
      if (sinceMs != null) q = q.gt("at", new Date(sinceMs).toISOString());
      const { data, error } = await q.order("at").range(from, from + PAGE - 1);
      if (error) throw new Error(error.message);
      for (const r of (data ?? []) as Record<string, unknown>[]) {
        const t = toTick(r);
        if (t) out.push(t);
      }
      if (!data || data.length < PAGE) break;
    }
  } catch (e) {
    console.warn("PLEX ticks unavailable:", e);
    return [];
  }
  return out;
}

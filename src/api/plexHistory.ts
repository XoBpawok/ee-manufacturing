// Weekly PLEX history from echoes.mobi (/api/market/history/{id}: weekly average trade prices since 2020-08).
// Live first, then the CI snapshot (scripts/fetch-data.mjs → public/data/plex-history.json), else empty.
import { PLEX_ID, type PricePoint } from "../domain/plexTypes";

const LIVE_URL = `https://echoes.mobi/api/market/history/${PLEX_ID}`;
const SNAPSHOT_URL = `${import.meta.env.BASE_URL}data/plex-history.json`;

export interface PlexHistory {
  /** When echoes.mobi last updated the series (ms), null if unknown. */
  updatedAt: number | null;
  weekly: PricePoint[];
}

const EMPTY: PlexHistory = { updatedAt: null, weekly: [] };

/** Pure: `{updated_at, points: [[date, avg, avgNoOutliers]]}` → sorted points (no-outlier value preferred). */
export function parsePlexHistory(raw: unknown): PlexHistory {
  if (!raw || typeof raw !== "object") return { ...EMPTY, weekly: [] };
  const r = raw as { updated_at?: unknown; points?: unknown };
  if (!Array.isArray(r.points)) return { ...EMPTY, weekly: [] };
  const weekly: PricePoint[] = [];
  for (const p of r.points) {
    if (!Array.isArray(p) || typeof p[0] !== "string") continue;
    const t = Date.parse(`${p[0]}T00:00:00Z`);
    const v = typeof p[2] === "number" && p[2] > 0 ? p[2] : p[1];
    if (Number.isFinite(t) && typeof v === "number" && v > 0) weekly.push({ t, price: v });
  }
  weekly.sort((a, b) => a.t - b.t);
  const at = typeof r.updated_at === "string" ? Date.parse(r.updated_at) : NaN;
  return { updatedAt: weekly.length && Number.isFinite(at) ? at : null, weekly };
}

async function load(url: string): Promise<PlexHistory> {
  const res = await fetch(url, { cache: "no-cache", headers: { Accept: "application/json" } });
  if (!res.ok) throw new Error(`${url} → HTTP ${res.status}`);
  const h = parsePlexHistory(await res.json());
  if (h.weekly.length === 0) throw new Error(`${url} → no points`);
  return h;
}

let promise: Promise<PlexHistory> | null = null;

export function loadPlexHistory(): Promise<PlexHistory> {
  promise ??= load(LIVE_URL)
    .catch(() => load(SNAPSHOT_URL))
    .catch(() => ({ updatedAt: null, weekly: [] }));
  return promise;
}

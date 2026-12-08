import { normalizeGameData, type RawBundle } from "./normalize";
import type { GameData } from "./types";

// Game data comes from the echoes.mobi static dataset (the old /api/v2 was retired
// on 2026-10-28). It is loaded LIVE from echoes.mobi (CORS is open). Prices are not part
// of it: they come from live market orders (src/api/orderbook.ts).
// If that fails, the whole set is loaded from the same-origin CI snapshot
// (scripts/fetch-data.mjs → public/data/), never mixing the two sources.
const LIVE_BASE = "https://echoes.mobi/data";
const SNAPSHOT_BASE = `${import.meta.env.BASE_URL}data`;

/** Old localStorage cache (pre-v1 data) — removed on load, it no longer fits the quota. */
const LEGACY_CACHE_KEY = "ec-manufacturing:gamedata:v3";

async function getJson<T>(base: string, file: string, cache: RequestCache): Promise<T> {
  const res = await fetch(`${base}/${file}`, { cache, headers: { Accept: "application/json" } });
  if (!res.ok) throw new Error(`${base}/${file} → HTTP ${res.status}`);
  return (await res.json()) as T;
}

async function loadBundle(base: string, cache: RequestCache): Promise<RawBundle> {
  const [blueprints, reRecipes, skills, names, items, facilities, reSkills] = await Promise.all([
    getJson<RawBundle["blueprints"]>(base, "blueprints.json", cache),
    getJson<RawBundle["reRecipes"]>(base, "re-recipes.json", cache),
    getJson<RawBundle["skills"]>(base, "skills.json", cache),
    getJson<RawBundle["names"]>(base, "names.en.json", cache),
    getJson<RawBundle["items"]>(base, "items.json", cache),
    getJson<NonNullable<RawBundle["facilities"]>>(base, "facilities.json", cache),
    getJson<NonNullable<RawBundle["reSkills"]>>(base, "re-skills.json", cache),
  ]);
  return { blueprints, reRecipes, skills, names, items, facilities, reSkills };
}

/**
 * Loads all game data: live from echoes.mobi ("no-cache" = revalidate, cheap 304),
 * falling back to the bundled snapshot. forceRefresh bypasses the HTTP cache.
 */
export async function loadGameData(forceRefresh = false): Promise<GameData> {
  try {
    localStorage.removeItem(LEGACY_CACHE_KEY);
  } catch {
    // storage unavailable — nothing to clean
  }
  try {
    // Normalizing inside the try: a format change on echoes.mobi (valid JSON,
    // different shape) also falls back to the snapshot instead of crashing.
    return normalizeGameData(await loadBundle(LIVE_BASE, forceRefresh ? "reload" : "no-cache"));
  } catch (err) {
    console.warn("echoes.mobi unavailable or changed, using bundled snapshot:", err);
    return normalizeGameData(await loadBundle(SNAPSHOT_BASE, "default"));
  }
}

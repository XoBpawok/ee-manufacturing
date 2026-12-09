// "My stock": items the player owns (itemId → units). With its header switch on, the
// calculator takes them free of charge (TreeParams.owned); a mark in the craft tree replaces
// the stock quantity of its item for that calculation only. The stock is split into named
// stations (one per in-game station); the calculator takes the sum of the enabled ones.

/** Reads the stored stock; anything malformed (or not a positive quantity) is dropped. */
export function parseStock(raw: string | null): Map<number, number> {
  if (!raw) return new Map();
  try {
    return itemsFrom(JSON.parse(raw));
  } catch {
    return new Map();
  }
}

/** `{itemId: qty}` → Map of the positive quantities; anything else → empty. */
function itemsFrom(obj: unknown): Map<number, number> {
  const out = new Map<number, number>();
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return out;
  for (const [k, v] of Object.entries(obj)) {
    const id = Number(k);
    if (Number.isFinite(id) && id > 0 && typeof v === "number" && Number.isFinite(v) && v > 0) out.set(id, v);
  }
  return out;
}

export function serializeStock(stock: Map<number, number>): string {
  return JSON.stringify(Object.fromEntries(stock));
}

/** What the calculator owns: the stock (null = switched off) with the tree's marks on top. */
export function mergeOwned(stock: Map<number, number> | null, marks: Map<number, number>): Map<number, number> {
  const out = new Map(stock ?? []);
  for (const [id, qty] of marks) out.set(id, qty);
  for (const [id, qty] of out) if (!(qty > 0)) out.delete(id);
  return out;
}

/** One station of "my stock": its items and whether the calculator counts them. */
export interface StockStation {
  id: string;
  name: string;
  enabled: boolean;
  items: Map<number, number>;
}

/**
 * Reads the stations (v2). No valid v2 → the flat v1 stock becomes one enabled station named
 * `defaultName` (nothing in v1 → no stations). Malformed stations and items are dropped.
 */
export function parseStations(rawV2: string | null, rawV1: string | null, defaultName: string): StockStation[] {
  if (rawV2) {
    let arr: unknown;
    try {
      arr = JSON.parse(rawV2);
    } catch {
      arr = null;
    }
    if (Array.isArray(arr)) {
      const out: StockStation[] = [];
      for (const s of arr) {
        if (!s || typeof s !== "object" || typeof s.id !== "string" || !s.id) continue;
        out.push({
          id: s.id,
          name: typeof s.name === "string" ? s.name : s.id,
          enabled: s.enabled !== false,
          items: itemsFrom(s.items),
        });
      }
      return out;
    }
  }
  const items = parseStock(rawV1);
  return items.size > 0 ? [{ id: "g1", name: defaultName, enabled: true, items }] : [];
}

export function serializeStations(stations: StockStation[]): string {
  return JSON.stringify(stations.map((s) => ({ ...s, items: Object.fromEntries(s.items) })));
}

/** What the calculator owns from the stock: the sum over the enabled stations. */
export function enabledTotal(stations: StockStation[]): Map<number, number> {
  const out = new Map<number, number>();
  for (const s of stations) if (s.enabled) for (const [id, qty] of s.items) out.set(id, (out.get(id) ?? 0) + qty);
  return out;
}

/** A fresh station id: "g" + one past the highest number in use. */
export function newStationId(stations: StockStation[]): string {
  let max = 0;
  for (const s of stations) {
    const n = Number(s.id.replace(/^g/, ""));
    if (Number.isInteger(n) && n > max) max = n;
  }
  return `g${max + 1}`;
}

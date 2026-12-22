// "My stock": items the player owns (itemId → units). With its header switch on, the
// calculator takes them free of charge (TreeParams.owned); a mark in the craft tree replaces
// the stock quantity of its item for that calculation only. The stock is split into named
// stations (one per in-game station); the calculator takes the sum of the enabled ones.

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

/** Plain JSON stations → StockStation[]; malformed stations and items are dropped. */
export function stationsFrom(raw: unknown): StockStation[] {
  if (!Array.isArray(raw)) return [];
  const out: StockStation[] = [];
  for (const s of raw) {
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

export function stationsToJson(stations: StockStation[]): unknown[] {
  return stations.map((s) => ({ ...s, items: Object.fromEntries(s.items) }));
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

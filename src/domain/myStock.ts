// "My stock": items the player owns (itemId → units). With its header switch on, the
// calculator takes them free of charge (TreeParams.owned); a mark in the craft tree replaces
// the stock quantity of its item for that calculation only.

/** Reads the stored stock; anything malformed (or not a positive quantity) is dropped. */
export function parseStock(raw: string | null): Map<number, number> {
  const out = new Map<number, number>();
  if (!raw) return out;
  let obj: unknown;
  try {
    obj = JSON.parse(raw);
  } catch {
    return out;
  }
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

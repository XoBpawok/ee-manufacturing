// A production batch saved from the calculator: its costs as plain, editable lines.
import { newLineId, type Batch, type CostLine, type CostLineKind } from "./batches";
import { byFillOrder, lowestAsk, type Books } from "./orderbook";
import type { BuildNode, TreeSummary } from "./tree";

export interface SnapshotInput {
  tree: BuildNode;
  summary: TreeSummary;
  books: Books; // the calculator's books (corp stock included)
  priceOverrides: Map<number, number>;
  itemId: number;
  name: string;
  now: Date;
}

/**
 * Lines for buying `qty` units of an item (rounded up: whole units are bought): one line per price
 * the book walk takes (same price and source merged), a manual override as one line. Units past
 * the loaded orders go at the last price taken.
 */
function boughtLines(
  kind: CostLineKind,
  itemId: number,
  name: string,
  qty: number,
  books: Books,
  overrides: Map<number, number>,
): CostLine[] {
  const need = Math.ceil(qty - 1e-9);
  if (need <= 0) return [];
  const base = { kind, itemId, name };
  const ov = overrides.get(itemId);
  if (ov != null) return [{ ...base, id: newLineId(), qty: need, unitPrice: ov, marketPrice: ov, override: true }];
  const lines: CostLine[] = [];
  let left = need;
  for (const o of [...(books.get(itemId)?.orders ?? [])].sort(byFillOrder)) {
    if (left <= 0) break;
    const take = Math.min(left, o.remaining);
    if (take <= 0) continue;
    left -= take;
    const last = lines[lines.length - 1];
    if (last && last.unitPrice === o.price && !!last.corp === !!o.corp) last.qty += take;
    else
      lines.push({
        ...base,
        id: newLineId(),
        qty: take,
        unitPrice: o.price,
        marketPrice: o.price,
        ...(o.corp ? { corp: true } : {}),
      });
  }
  if (left > 0) {
    const last = lines[lines.length - 1];
    if (last) last.qty += left;
    else lines.push({ ...base, id: newLineId(), qty: left, unitPrice: 0, marketPrice: 0 });
  }
  // Fractional order remainders (rounding up past them) leave whole units on the last line.
  for (const l of lines) l.qty = Math.round(l.qty * 1e6) / 1e6;
  return lines;
}

/** Bought blueprints per id: bought nodes in full, crafted ones for their bought part. */
function boughtBlueprints(tree: BuildNode): Map<number, { name: string; qty: number }> {
  const out = new Map<number, { name: string; qty: number }>();
  const walk = (n: BuildNode): void => {
    if (n.isBlueprint) {
      const qty = n.mode === "buy" ? n.quantity : n.partialBuyQty;
      if (qty > 0) {
        const acc = out.get(n.itemId);
        if (acc) acc.qty += qty;
        else out.set(n.itemId, { name: n.name, qty });
      }
    }
    n.children.forEach(walk);
  };
  walk(tree);
  return out;
}

function treeNames(tree: BuildNode): Map<number, string> {
  const names = new Map<number, string>();
  const walk = (n: BuildNode): void => {
    if (!names.has(n.itemId)) names.set(n.itemId, n.name);
    n.children.forEach(walk);
  };
  walk(tree);
  return names;
}

/** The calculator's result as a batch: materials, blueprints, owned units, jobs. */
export function snapshotBatch(input: SnapshotInput): Batch {
  const { tree, summary, books, priceOverrides } = input;
  const lines: CostLine[] = [];
  for (const m of summary.shoppingList) {
    lines.push(...boughtLines("material", m.itemId, m.name, m.quantity, books, priceOverrides));
  }
  for (const [id, bp] of boughtBlueprints(tree)) {
    lines.push(...boughtLines("blueprint", id, bp.name, bp.qty, books, priceOverrides));
  }
  const names = treeNames(tree);
  for (const [id, qty] of summary.ownedUsed) {
    if (qty <= 0) continue;
    const price = lowestAsk(books, id) ?? 0;
    lines.push({
      id: newLineId(),
      kind: "owned",
      itemId: id,
      name: names.get(id) ?? String(id),
      qty,
      unitPrice: price,
      marketPrice: price,
    });
  }
  for (const j of summary.jobs) {
    if (j.runs <= 0) continue;
    const price = j.jobCost / j.runs;
    lines.push({
      id: newLineId(),
      kind: "job",
      itemId: j.itemId,
      name: j.name,
      qty: j.runs,
      unitPrice: price,
      marketPrice: price,
    });
  }
  return {
    v: 1,
    itemId: input.itemId,
    name: input.name,
    quantity: summary.producedQty,
    createdAt: input.now.toISOString(),
    note: "",
    lines,
    sales: [],
  };
}

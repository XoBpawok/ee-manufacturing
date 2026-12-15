// Production batches: a snapshot of what is being made, its costs (editable lines) and its sales.
// Stored in Supabase (api/batches.ts); this file is pure logic.
import { channelFeeFraction, channelFeePct, type SaleChannel, type SaleFees } from "./fees";

export type CostLineKind = "material" | "owned" | "blueprint" | "job" | "other";

export interface CostLine {
  id: string;
  kind: CostLineKind;
  itemId?: number;
  name: string;
  qty: number;
  unitPrice: number; // ISK per unit (job: per run)
  marketPrice?: number; // price at snapshot time
  corp?: boolean; // from the corp stock
  override?: boolean; // manual price override
  /** "other" line: a middleman's share, % of the gross sale price (not a fixed cost; qty/unitPrice unused). */
  salePct?: number;
}

export interface Sale {
  id: string;
  date: string; // ISO date
  qty: number;
  unitPrice: number; // gross price per unit
  channel: SaleChannel;
  feePct: number; // fee of this sale, %
}

export interface Batch {
  v: 1;
  itemId: number;
  name: string;
  quantity: number;
  createdAt: string;
  note: string;
  lines: CostLine[];
  sales: Sale[];
}

export type BatchStatus = "unsold" | "selling" | "sold";

export interface BatchTotals {
  cost: number;
  unitCost: number | null;
  breakeven: number | null; // unit price that covers the cost after the channel fee (no undercut)
  feePct: number; // channel fee the breakeven uses
  salePct: number; // middlemen's share of the gross sale price, % (sum of the % lines)
  intermediary: number; // paid to middlemen: % of sold gross + of the forecast gross (when known)
  soldQty: number;
  revenue: number; // net of each sale's fee
  remaining: number;
  oversold: boolean;
  forecast: number | null; // remaining × sell price, net of fee and undercut; null = no price
  realizedProfit: number | null; // revenue − unit cost × sold
  expectedProfit: number | null; // revenue + forecast − cost
  status: BatchStatus;
}

const KINDS: readonly CostLineKind[] = ["material", "owned", "blueprint", "job", "other"];

export function newLineId(): string {
  return crypto.randomUUID();
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown, d = ""): string => (typeof v === "string" ? v : d);
const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

function parseLine(raw: unknown): CostLine | null {
  const o = obj(raw);
  const kind = o.kind as CostLineKind;
  const qty = num(o.qty);
  const unitPrice = num(o.unitPrice);
  if (!KINDS.includes(kind) || qty == null || unitPrice == null) return null;
  const line: CostLine = {
    id: str(o.id) || newLineId(),
    kind,
    name: str(o.name),
    qty: Math.max(0, qty),
    unitPrice: Math.max(0, unitPrice),
  };
  const itemId = num(o.itemId);
  if (itemId != null) line.itemId = itemId;
  const marketPrice = num(o.marketPrice);
  if (marketPrice != null) line.marketPrice = Math.max(0, marketPrice);
  if (o.corp === true) line.corp = true;
  if (o.override === true) line.override = true;
  const salePct = num(o.salePct);
  if (salePct != null) line.salePct = Math.min(100, Math.max(0, salePct));
  return line;
}

function parseSale(raw: unknown): Sale | null {
  const o = obj(raw);
  const qty = num(o.qty);
  const unitPrice = num(o.unitPrice);
  if (qty == null || unitPrice == null) return null;
  return {
    id: str(o.id) || newLineId(),
    date: str(o.date),
    qty: Math.max(0, qty),
    unitPrice: Math.max(0, unitPrice),
    channel: o.channel === "contract" ? "contract" : "market",
    feePct: Math.min(100, Math.max(0, num(o.feePct) ?? 0)),
  };
}

/** A batch from stored data; anything broken is dropped or defaulted, never thrown. */
export function parseBatch(raw: unknown): Batch {
  const o = obj(raw);
  const list = (v: unknown) => (Array.isArray(v) ? v : []);
  return {
    v: 1,
    itemId: num(o.itemId) ?? 0,
    name: str(o.name),
    quantity: Math.max(0, num(o.quantity) ?? 0),
    createdAt: str(o.createdAt),
    note: str(o.note),
    lines: list(o.lines)
      .map(parseLine)
      .filter((l): l is CostLine => l != null),
    sales: list(o.sales)
      .map(parseSale)
      .filter((s): s is Sale => s != null),
  };
}

/**
 * Batch figures. `sellPrice` = the product's current sell price (override, else cheapest order).
 * Fees always follow the channel chosen in the fee settings, whatever the fees switch.
 */
export function batchTotals(b: Batch, sellPrice: number | null, fees: SaleFees): BatchTotals {
  const cost = b.lines.reduce((s, l) => s + (l.salePct != null ? 0 : l.qty * l.unitPrice), 0);
  const pct = Math.min(
    100,
    b.lines.reduce((s, l) => s + (l.salePct ?? 0), 0),
  );
  const share = pct / 100;
  const unitCost = b.quantity > 0 ? cost / b.quantity : null;
  const keep = 1 - channelFeeFraction(fees, fees.channel, false) - share;
  const breakeven = unitCost != null && keep > 0 ? unitCost / keep : null;
  const soldQty = b.sales.reduce((s, x) => s + x.qty, 0);
  const soldGross = b.sales.reduce((s, x) => s + x.qty * x.unitPrice, 0);
  const revenue = b.sales.reduce((s, x) => s + x.qty * x.unitPrice * (1 - x.feePct / 100), 0);
  const remaining = Math.max(0, b.quantity - soldQty);
  const undercut = Math.min(50, Math.max(0, fees.undercutPct)) / 100;
  // Gross the rest should fetch: listed below the cheapest order by the undercut.
  const forecastGross = remaining === 0 ? 0 : sellPrice == null ? null : remaining * sellPrice * (1 - undercut);
  const forecast = forecastGross == null ? null : forecastGross * (1 - channelFeeFraction(fees, fees.channel, false));
  const intermediary = share * (soldGross + (forecastGross ?? 0));
  const realizedProfit =
    unitCost == null ? null : revenue - unitCost * Math.min(soldQty, b.quantity) - share * soldGross;
  const expectedProfit = forecast == null ? null : revenue + forecast - cost - intermediary;
  return {
    cost,
    unitCost,
    breakeven,
    feePct: channelFeePct(fees, fees.channel),
    salePct: pct,
    intermediary,
    soldQty,
    revenue,
    remaining,
    oversold: soldQty > b.quantity,
    forecast,
    realizedProfit,
    expectedProfit,
    status: soldQty <= 0 ? "unsold" : remaining > 0 ? "selling" : "sold",
  };
}

/** Splits `qty` units off a line into a new line at the same price, right after it. */
export function splitLine(b: Batch, lineId: string, qty: number): Batch {
  const i = b.lines.findIndex((l) => l.id === lineId);
  if (i < 0 || !(qty > 0) || qty >= b.lines[i].qty) return b;
  const l = b.lines[i];
  const lines = [...b.lines];
  lines.splice(i, 1, { ...l, qty: l.qty - qty }, { ...l, id: newLineId(), qty });
  return { ...b, lines };
}

export function updateLine(b: Batch, lineId: string, patch: Partial<Omit<CostLine, "id">>): Batch {
  return { ...b, lines: b.lines.map((l) => (l.id === lineId ? { ...l, ...patch } : l)) };
}

export function addLine(b: Batch, line: Omit<CostLine, "id">): Batch {
  return { ...b, lines: [...b.lines, { ...line, id: newLineId() }] };
}

export function removeLine(b: Batch, lineId: string): Batch {
  return { ...b, lines: b.lines.filter((l) => l.id !== lineId) };
}

export function addSale(b: Batch, sale: Omit<Sale, "id">): Batch {
  return { ...b, sales: [...b.sales, { ...sale, id: newLineId() }] };
}

export function updateSale(b: Batch, saleId: string, patch: Partial<Omit<Sale, "id">>): Batch {
  return { ...b, sales: b.sales.map((s) => (s.id === saleId ? { ...s, ...patch } : s)) };
}

export function removeSale(b: Batch, saleId: string): Batch {
  return { ...b, sales: b.sales.filter((s) => s.id !== saleId) };
}

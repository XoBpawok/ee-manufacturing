// Selling fees: what the seller actually receives for an item sold at a given price.
//
// EVE Echoes: a market sell order pays the transaction (sales) tax plus the broker's fee;
// an item-exchange contract pays its own fee instead. Rates depend on skills / patches,
// so all of them are user-editable (see store/saleFees.tsx).

export type SaleChannel = "market" | "contract";

export interface SaleFees {
  enabled: boolean; // off = profit at the gross market price (no fees)
  channel: SaleChannel;
  salesTaxPct: number; // market: transaction tax, %
  brokerPct: number; // market: broker's fee, %
  contractPct: number; // contract: fee, %
  undercutPct: number; // list this % below the cheapest order to actually sell (0..50)
}

export const DEFAULT_SALE_FEES: SaleFees = {
  enabled: false,
  channel: "market",
  salesTaxPct: 12,
  brokerPct: 1,
  contractPct: 4,
  undercutPct: 0,
};

const clampPct = (v: unknown, fallback: number): number =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(100, Math.max(0, v)) : fallback;

/** Parses stored settings, falling back to defaults field by field. */
export function parseSaleFees(raw: unknown): SaleFees {
  const o = (raw && typeof raw === "object" ? raw : {}) as Partial<Record<keyof SaleFees, unknown>>;
  const d = DEFAULT_SALE_FEES;
  return {
    enabled: typeof o.enabled === "boolean" ? o.enabled : d.enabled,
    channel: o.channel === "contract" || o.channel === "market" ? o.channel : d.channel,
    salesTaxPct: clampPct(o.salesTaxPct, d.salesTaxPct),
    brokerPct: clampPct(o.brokerPct, d.brokerPct),
    contractPct: clampPct(o.contractPct, d.contractPct),
    undercutPct: Math.min(50, clampPct(o.undercutPct, d.undercutPct)),
  };
}

/**
 * Share of the market price lost before it reaches the seller (0..1): fees, then the undercut
 * (the item is listed `undercutPct`% below the cheapest order). 0 while the fees switch is off —
 * the undercut is part of the same switch.
 */
export function saleFeeFraction(f: SaleFees): number {
  if (!f.enabled) return 0;
  const pct = f.channel === "market" ? f.salesTaxPct + f.brokerPct : f.contractPct;
  const fees = Math.min(100, Math.max(0, pct)) / 100;
  const undercut = Math.min(50, Math.max(0, f.undercutPct)) / 100;
  return 1 - (1 - fees) * (1 - undercut);
}

/** A channel's fee rate in %, whatever the fees switch (a sale in the game always pays it). */
export function channelFeePct(f: SaleFees, channel: SaleChannel): number {
  const pct = channel === "market" ? f.salesTaxPct + f.brokerPct : f.contractPct;
  return Math.min(100, Math.max(0, pct));
}

/**
 * Production batches: share of the price lost to the channel's fee — always, whatever the fees
 * switch — plus the undercut when `withUndercut` (a forecast lists below the cheapest order; a
 * breakeven price does not).
 */
export function channelFeeFraction(f: SaleFees, channel: SaleChannel, withUndercut: boolean): number {
  const fees = channelFeePct(f, channel) / 100;
  const undercut = withUndercut ? Math.min(50, Math.max(0, f.undercutPct)) / 100 : 0;
  return 1 - (1 - fees) * (1 - undercut);
}

/** What the seller receives for `price` after fees. */
export function netSale(price: number, feeFraction: number): number {
  return price * (1 - feeFraction);
}

/**
 * Profit from crafting `qty` units and selling them at `sellPrice` each after fees.
 * Cost is per unit (a multi-output run's surplus is not charged). null = unknown price or cost.
 */
export function saleProfit(
  sellPrice: number | null,
  unitCraftCost: number | null,
  qty: number,
  feeFraction: number,
): number | null {
  if (sellPrice == null || unitCraftCost == null) return null;
  return (netSale(sellPrice, feeFraction) - unitCraftCost) * Math.max(1, qty);
}

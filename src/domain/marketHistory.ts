import type { SaleDeal } from "./sales";

// Aggregations behind the item market card (components/MarketHistoryModal.tsx). Times are ms;
// `tzOffsetMin` is Date#getTimezoneOffset() (minutes to add to local time to get UTC, so
// UTC+2 → −120), passed in so the functions stay pure.

const H = 3_600_000;
const D = 24 * H;
/**
 * A deal is stamped with the tracker run that saw it (every 6 h, on the hour); the sale
 * happened during the 6 h before. Days and weekday slots take the middle of that interval.
 */
const SOLD_BEFORE_RUN = 3 * H;

/** One point of the cheapest-ask history; price 0 = no sell orders then. */
export interface AskPoint {
  at: number;
  price: number;
  volume: number;
}

export interface DayUnits {
  /** Start of the local day (ms, UTC instant). */
  day: number;
  confirmed: number;
  probable: number;
}

/** Start of the local day containing `t`. */
function localDayStart(t: number, tzOffsetMin: number): number {
  const off = tzOffsetMin * 60_000;
  return Math.floor((t - off) / D) * D + off;
}

/** Units sold per local day over [from, to): every day of the range, empty ones too. */
export function dailyUnits(deals: SaleDeal[], from: number, to: number, tzOffsetMin: number): DayUnits[] {
  const days: DayUnits[] = [];
  const index = new Map<number, DayUnits>();
  for (let d = localDayStart(from, tzOffsetMin); d < to; d += D) {
    const row = { day: d, confirmed: 0, probable: 0 };
    days.push(row);
    index.set(d, row);
  }
  for (const deal of deals) {
    if (deal.at < from || deal.at >= to) continue;
    const row = index.get(localDayStart(deal.at - SOLD_BEFORE_RUN, tzOffsetMin));
    if (!row) continue;
    if (deal.probable) row.probable += deal.units;
    else row.confirmed += deal.units;
  }
  return days;
}

/**
 * Average units sold per slot: rows Monday..Sunday, columns local 00–06, 06–12, 12–18, 18–24.
 * Each slot's total over [from, to) divided by how many times that slot occurs in the range.
 */
export function weekSlots(deals: SaleDeal[], from: number, to: number, tzOffsetMin: number): number[][] {
  const off = tzOffsetMin * 60_000;
  const slotOf = (t: number): [number, number] => {
    const local = new Date(t - off); // read with UTC getters = local wall clock
    return [(local.getUTCDay() + 6) % 7, Math.floor(local.getUTCHours() / 6)];
  };
  const sums = Array.from({ length: 7 }, () => [0, 0, 0, 0]);
  const counts = Array.from({ length: 7 }, () => [0, 0, 0, 0]);
  const first = Math.ceil((from - off) / (6 * H)) * 6 * H + off;
  for (let t = first; t < to; t += 6 * H) {
    const [d, s] = slotOf(t);
    counts[d][s]++;
  }
  for (const deal of deals) {
    if (deal.at < from || deal.at >= to) continue;
    const [d, s] = slotOf(deal.at - SOLD_BEFORE_RUN);
    sums[d][s] += deal.units;
  }
  return sums.map((row, d) => row.map((v, s) => (counts[d][s] > 0 ? v / counts[d][s] : 0)));
}

/** VWAP of the deals in (t − windowMs, t] for each t; null where the window has none. */
export function rollingVwap(deals: SaleDeal[], windowMs: number, at: number[]): (number | null)[] {
  return at.map((t) => {
    let units = 0;
    let isk = 0;
    for (const d of deals) {
      if (d.at > t || d.at <= t - windowMs) continue;
      units += d.units;
      isk += d.units * d.price;
    }
    return units > 0 ? isk / units : null;
  });
}

/** Ask points within [from, to], led by the last earlier point moved onto `from` (a step line). */
export function askSteps(asks: AskPoint[], from: number, to: number): AskPoint[] {
  const sorted = [...asks].sort((a, b) => a.at - b.at);
  const before = sorted.filter((p) => p.at < from).pop();
  const inside = sorted.filter((p) => p.at >= from && p.at <= to);
  return before && (inside.length === 0 || inside[0].at > from) ? [{ ...before, at: from }, ...inside] : inside;
}

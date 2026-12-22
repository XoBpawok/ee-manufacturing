// Production plan over two kinds of queues: manufacturing lines and reverse-engineering lines are
// separate in the game. Each item (per unit: profit, manufacture time tm, reverse time tr, demand)
// gets x units/day so that Σ x·tm ≤ 86400·M and Σ x·tr ≤ 86400·R, maximising Σ profit·x — a linear
// program with two constraints, solved exactly through the dual price λ of a reverse second:
// for a given λ the problem is a fractional knapsack on manufacture time with profits p − λ·tr;
// reverse use falls as λ grows, so bisect λ to the point where it meets R and blend the plans on
// both sides of that point so the reverse queue is exactly full (strong duality).

export interface PlanItem {
  id: number;
  profit: number; // per unit
  demand: number; // units/day the market buys
  tm: number; // manufacture seconds per unit
  tr: number; // reverse seconds per unit
  unitCost: number; // ISK to make one unit (materials + jobs + blueprints)
  runUnits: number; // units one run makes (the least that can be launched)
}

export interface LinePlan {
  perDay: number; // profit per day
  units: Map<number, number>; // item → units/day
  capital: number; // ISK to launch it (see workingCapital)
  usedM: number; // manufacturing lines busy
  usedR: number; // reverse lines busy
}

const DAY = 86_400;

/** Fractional knapsack on manufacture time with profits reduced by λ per reverse second. */
function knapsack(items: PlanItem[], capM: number, lambda: number): Map<number, number> {
  const reduced = (i: PlanItem) => i.profit - lambda * i.tr;
  const take = items.filter((i) => reduced(i) > 0);
  // Free of manufacture time first, then by reduced profit per manufacture second.
  take.sort((a, b) => (a.tm === 0 || b.tm === 0 ? a.tm - b.tm : reduced(b) / b.tm - reduced(a) / a.tm));
  let m = capM;
  const units = new Map<number, number>();
  for (const i of take) {
    const x = i.tm > 0 ? Math.min(i.demand, m / i.tm) : i.demand;
    if (x <= 0) continue;
    units.set(i.id, x);
    m -= x * i.tm;
  }
  return units;
}

const reverseUse = (items: PlanItem[], u: Map<number, number>) =>
  items.reduce((s, i) => s + (u.get(i.id) ?? 0) * i.tr, 0);

/** ISK to launch a plan: each planned item's units in work at once (at least one run) × its unit cost. */
export function workingCapital(items: PlanItem[], units: Map<number, number>): number {
  let capital = 0;
  for (const i of items) {
    const x = units.get(i.id);
    if (!x) continue;
    capital += Math.max(i.runUnits, (x * (i.tm + i.tr)) / DAY) * i.unitCost;
  }
  return capital;
}

export function planLines(items: PlanItem[], manLines: number, revLines: number): LinePlan {
  const useful = items.filter((i) => i.profit > 0 && i.demand > 0);
  const capM = DAY * Math.max(0, manLines);
  const capR = DAY * Math.max(0, revLines);
  let best = knapsack(useful, capM, 0);
  const r0 = reverseUse(useful, best);
  if (r0 > capR + 1e-9) {
    // λ high enough that no reverse-using item is worth taking.
    let hi = Math.max(...useful.filter((i) => i.tr > 0).map((i) => i.profit / i.tr)) * 1.000001;
    let lo = 0;
    for (let k = 0; k < 100 && hi - lo > hi * 1e-12; k++) {
      const mid = (lo + hi) / 2;
      if (reverseUse(useful, knapsack(useful, capM, mid)) > capR) lo = mid;
      else hi = mid;
    }
    const under = knapsack(useful, capM, hi); // reverse use ≤ capR
    const over = knapsack(useful, capM, lo); // reverse use > capR
    const rUnder = reverseUse(useful, under);
    const rOver = reverseUse(useful, over);
    const theta = rOver > rUnder ? (capR - rUnder) / (rOver - rUnder) : 0; // share of `over`
    best = new Map();
    for (const i of useful) {
      const x = theta * (over.get(i.id) ?? 0) + (1 - theta) * (under.get(i.id) ?? 0);
      if (x > 1e-12) best.set(i.id, x);
    }
  }
  let perDay = 0;
  let usedM = 0;
  let usedR = 0;
  for (const i of useful) {
    const x = best.get(i.id) ?? 0;
    perDay += x * i.profit;
    usedM += (x * i.tm) / DAY;
    usedR += (x * i.tr) / DAY;
  }
  return { perDay, units: best, capital: workingCapital(useful, best), usedM, usedR };
}

// Skills value page (#/skills-value): which industry skills pay the most to train next.
//
// From the player's current levels, every skill family (base / Advanced / Expert) is raised to
// 553, 554 and 555 — alone, and in kits (a manufacture family + the reverse families that make
// its blueprints). For each, the sold items whose chains it touches are re-priced with the
// calculator (auto plan, one run) and the production plan over the two queues is re-solved
// (linePlan.ts). The plan sells everything the market buys: competitors are not modelled.
// See docs/superpowers/specs/2026-12-14-skills-value-design.md.

import type { GameData } from "../api/types";
import type { SkillMeta } from "../api/skillMeta";
import { lowestAsk, salesPerDay, type Books } from "./orderbook";
import { planLines, type PlanItem } from "./linePlan";
import { PLEX_ID } from "./plexTypes";
import { itemSellPrice, ratingCalcParams } from "./rating";
import { observedPerDay, type SalesData } from "./sales";
import { upgradePoints } from "./skillPoints";
import { baseSkillName, effectiveSkillLevel, MAX_SKILL_LEVEL, type SkillLevels } from "./skills";
import { computeCalculation } from "./tree";

export type Target = "553" | "554" | "555";
export const TARGETS: Target[] = ["553", "554", "555"];
/** Base Omega: 170 PLEX a month (user, 2026-12-14). */
export const OMEGA_PLEX = 170;

const DAY = 86_400;

const tierRank = (name: string) => (name.startsWith("Expert ") ? 2 : name.startsWith("Advanced ") ? 1 : 0);

/** Base skill name → its tier names (base, Advanced, Expert order). */
export function skillFamilies(data: GameData): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const name of data.skillByName.keys()) {
    const base = baseSkillName(name);
    if (!out.has(base)) out.set(base, []);
    out.get(base)!.push(name);
  }
  for (const tiers of out.values()) tiers.sort((a, b) => tierRank(a) - tierRank(b));
  return out;
}

/**
 * Item → base skill families of every recipe its plan could use: its own skills (and job-cost
 * skills), its materials' recipes and, for manufacture, its blueprint's recipe — recursively.
 */
export function familyReach(data: GameData): Map<number, Set<string>> {
  const memo = new Map<number, Set<string>>();
  const visit = (id: number, stack: Set<number>): Set<string> => {
    const known = memo.get(id);
    if (known) return known;
    const recipe = data.recipeByItemId.get(id);
    const out = new Set<string>();
    if (!recipe || stack.has(id)) return out;
    stack.add(id);
    for (const s of [...recipe.skills, ...(recipe.moneySkills ?? [])]) out.add(baseSkillName(s));
    const subs = recipe.materials.map((m) => m.id);
    if (recipe.kind === "manufacture" && recipe.blueprintId) subs.push(recipe.blueprintId);
    for (const m of subs) if (m !== id) for (const f of visit(m, stack)) out.add(f);
    stack.delete(id);
    memo.set(id, out);
    return out;
  };
  for (const id of data.recipeByItemId.keys()) visit(id, new Set());
  return memo;
}

/** Kits: a manufacture family + every reverse family that makes a blueprint for one of its recipes. */
export function skillKits(data: GameData): { manufacture: string; reverse: string[] }[] {
  const byFamily = new Map<string, Set<string>>();
  for (const recipe of data.recipeByItemId.values()) {
    if (recipe.kind !== "manufacture" || !recipe.blueprintId) continue;
    const bp = data.recipeByItemId.get(recipe.blueprintId);
    if (!bp || bp.kind !== "reverse") continue;
    for (const s of recipe.skills) {
      const fam = baseSkillName(s);
      if (!byFamily.has(fam)) byFamily.set(fam, new Set());
      for (const r of bp.skills) byFamily.get(fam)!.add(baseSkillName(r));
    }
  }
  return [...byFamily]
    .filter(([, rev]) => rev.size > 0)
    .map(([manufacture, rev]) => ({ manufacture, reverse: [...rev].sort() }))
    .sort((a, b) => a.manufacture.localeCompare(b.manufacture));
}

/** Levels with the family's tiers raised to the target's digits (never lowered); null if nothing changes. */
export function levelsForTarget(current: SkillLevels, tiers: string[], target: Target): SkillLevels | null {
  const next = new Map(current);
  let changed = false;
  for (const name of tiers) {
    const want = Number(target[tierRank(name)]);
    const have = current.get(name) ?? MAX_SKILL_LEVEL;
    if (want > have) {
      next.set(name, want);
      changed = true;
    }
  }
  return changed ? next : null;
}

/** Job slots gained between two level sets (bonuses are totals per level; level 0 → none). */
export function lineBonus(
  jobs: SkillMeta["jobsByName"],
  tiers: string[],
  from: SkillLevels,
  to: SkillLevels,
): { m: number; r: number } {
  let m = 0;
  let r = 0;
  for (const name of tiers) {
    const j = jobs.get(name);
    if (!j) continue;
    const at = (levels: SkillLevels, arr: number[]) => {
      const l = effectiveSkillLevel(name, levels);
      return l > 0 ? (arr[l - 1] ?? 0) : 0;
    };
    m += at(to, j.m) - at(from, j.m);
    r += at(to, j.r) - at(from, j.r);
  }
  return { m, r };
}

export interface SkillsValueInput {
  data: GameData;
  books: Books;
  priceOverrides: Map<number, number>;
  sales: SalesData | null;
  levels: SkillLevels;
  saleFee: number;
  sellBasis: "real" | "ask";
  manLines: number;
  revLines: number;
  meta: SkillMeta;
  asOf: number;
  /** PLEX price for the Omega comparison (the page takes the latest PLEX tick); else the books' PLEX ask. */
  plexPrice?: number | null;
}

export interface PlanSummary {
  perDay: number; // profit/day of the plan over the lines
  perDayUnlimited: number; // one line per item (as the rating)
  continuousBest: number; // best item made non-stop on one line, ISK/day (no demand limit)
  iskPerHourBest: number;
  capital: number; // ISK to launch the plan
  usedM: number;
  usedR: number;
}

export interface OptionTopItem {
  itemId: number;
  name: string;
  profitBefore: number | null;
  profitAfter: number;
  demand: number;
  gainPerDay: number;
}

export interface SkillOption {
  key: string;
  kind: "single" | "kit";
  families: string[];
  target: Target;
  /** Current levels of the (first) family, e.g. "540". */
  from: string;
  sp: number | null;
  lines: { m: number; r: number };
  plan: PlanSummary;
  gain: PlanSummary; // plan − baseline
  unitGainBest: { itemId: number; delta: number } | null;
  top: OptionTopItem[];
  /** Kits only: gain.perDay − Σ gain.perDay of its families trained alone to the same target. */
  synergy?: number;
}

export interface SkillsValueResult {
  baseline: PlanSummary;
  options: SkillOption[];
  omegaIsk: number | null;
  soldItems: number;
  /** Every family touching a sold item, with the player's levels (e.g. "555" = nothing to train). */
  profileFamilies: { family: string; level: string }[];
}

export interface ItemEval {
  profit: number;
  unitCost: number;
  tm: number;
  tr: number;
  runUnits: number;
}

const levelString = (tiers: string[], levels: SkillLevels) =>
  [0, 1, 2]
    .map((rank) => {
      const name = tiers.find((t) => tierRank(t) === rank);
      return name ? String(levels.get(name) ?? MAX_SKILL_LEVEL) : "-";
    })
    .join("");

/** One line's throughput of an item, units/day (∞ when it takes no job time). */
const capacity = (e: ItemEval) => (e.tm + e.tr > 0 ? DAY / (e.tm + e.tr) : Infinity);

interface SoldItem {
  id: number;
  name: string;
  /** Sell price after fees. */
  sell: number;
  demand: number;
}

/** The parts of the evaluation shared with the SP planner (skillPlan.ts). */
export interface SkillsEvaluator {
  sold: SoldItem[];
  reach: Map<number, Set<string>>;
  evalItem: (item: SoldItem, levels: SkillLevels) => ItemEval | null;
  /** The best production plan over the given lines. */
  summarize: (evals: Map<number, ItemEval | null>, manLines: number, revLines: number) => PlanSummary;
}

export function createSkillsEvaluator(
  input: Pick<SkillsValueInput, "data" | "books" | "priceOverrides" | "sales" | "saleFee" | "sellBasis" | "asOf">,
): SkillsEvaluator {
  const { data, books, priceOverrides, sales, saleFee, sellBasis, asOf } = input;
  // Items the market buys: a sell order, deals in the last 7 days, a demand estimate.
  const sold: SoldItem[] = [];
  for (const [id, recipe] of data.recipeByItemId) {
    const sell = itemSellPrice(id, { books, priceOverrides, sales, sellBasis });
    if (!sell || !((sales?.real.get(id)?.units ?? 0) > 0)) continue;
    const demand = Math.max(salesPerDay(books.get(id), asOf) ?? 0, observedPerDay(sales, id) ?? 0);
    if (demand > 0) sold.push({ id, name: recipe.name, sell: sell.price * (1 - saleFee), demand });
  }

  const evalItem = ({ id, sell }: SoldItem, lv: SkillLevels): ItemEval | null => {
    const recipe = data.recipeByItemId.get(id)!;
    const { summary } = computeCalculation({
      ...ratingCalcParams(data, books, priceOverrides, lv, id),
      desiredQty: recipe.outputNumber,
    });
    if (!summary.feasible || summary.producedQty <= 0) return null;
    const unitCost = summary.grandTotal / summary.producedQty;
    return {
      profit: sell - unitCost,
      unitCost,
      tm: summary.manufactureTime / summary.producedQty,
      tr: summary.reverseTime / summary.producedQty,
      runUnits: recipe.outputNumber,
    };
  };

  const summarize = (evals: Map<number, ItemEval | null>, m: number, r: number): PlanSummary => {
    const items: PlanItem[] = [];
    let perDayUnlimited = 0;
    let continuousBest = 0;
    for (const s of sold) {
      const e = evals.get(s.id);
      if (!e) continue;
      items.push({
        id: s.id,
        profit: e.profit,
        demand: s.demand,
        tm: e.tm,
        tr: e.tr,
        unitCost: e.unitCost,
        runUnits: e.runUnits,
      });
      if (e.profit <= 0) continue;
      perDayUnlimited += e.profit * Math.min(s.demand, capacity(e));
      if (e.tm + e.tr > 0) continuousBest = Math.max(continuousBest, e.profit * capacity(e));
    }
    const plan = planLines(items, m, r);
    return {
      perDay: plan.perDay,
      perDayUnlimited,
      continuousBest,
      iskPerHourBest: continuousBest / 24,
      capital: plan.capital,
      usedM: plan.usedM,
      usedR: plan.usedR,
    };
  };
  return { sold, reach: familyReach(data), evalItem, summarize };
}

/** Families worth looking at: they touch a sold item, or they give job slots. */
export function relevantFamilies(
  families: Map<string, string[]>,
  sold: { id: number }[],
  reach: Map<number, Set<string>>,
  meta: SkillMeta,
): string[] {
  return [...families.keys()].filter(
    (f) => sold.some((s) => reach.get(s.id)?.has(f)) || families.get(f)!.some((t) => meta.jobsByName.has(t)),
  );
}

export function evaluateSkillsValue(
  input: SkillsValueInput,
  onProgress?: (done: number, total: number) => void,
): SkillsValueResult {
  const { data, books, levels, manLines, revLines, meta } = input;
  const families = skillFamilies(data);
  const { sold, reach, evalItem, summarize } = createSkillsEvaluator(input);

  const base = new Map<number, ItemEval | null>();
  for (const s of sold) base.set(s.id, evalItem(s, levels));

  const baseline = summarize(base, manLines, revLines);
  const diff = (a: PlanSummary, b: PlanSummary): PlanSummary => ({
    perDay: a.perDay - b.perDay,
    perDayUnlimited: a.perDayUnlimited - b.perDayUnlimited,
    continuousBest: a.continuousBest - b.continuousBest,
    iskPerHourBest: a.iskPerHourBest - b.iskPerHourBest,
    capital: a.capital - b.capital,
    usedM: a.usedM - b.usedM,
    usedR: a.usedR - b.usedR,
  });

  const relevant = relevantFamilies(families, sold, reach, meta);
  const kits = skillKits(data).filter((k) => relevant.includes(k.manufacture));

  const jobs: { kind: "single" | "kit"; fams: string[]; target: Target }[] = [];
  for (const f of relevant) for (const target of TARGETS) jobs.push({ kind: "single", fams: [f], target });
  for (const k of kits)
    for (const target of TARGETS) jobs.push({ kind: "kit", fams: [k.manufacture, ...k.reverse], target });

  const options: SkillOption[] = [];
  const seen = new Map<string, SkillOption>();
  // A single family's gain at each target, duplicates included (they reach the levels of a listed option).
  const singleGain = new Map<string, number>();
  let done = 0;
  for (const job of jobs) {
    onProgress?.(done++, jobs.length);
    let next: SkillLevels = levels;
    for (const f of job.fams) next = levelsForTarget(next, families.get(f) ?? [], job.target) ?? next;
    if (next === levels) continue;
    // Same levels as an option already listed (a family with fewer tiers): skip the duplicate.
    const sig = `${job.kind}|${job.fams.join("+")}|${job.fams.map((f) => levelString(families.get(f) ?? [], next)).join(",")}`;
    const same = seen.get(sig);
    if (same) {
      if (job.kind === "single") singleGain.set(`${job.fams[0]}:${job.target}`, same.gain.perDay);
      continue;
    }

    const touched = new Set(job.fams);
    const evals = new Map(base);
    for (const s of sold) {
      if ([...(reach.get(s.id) ?? [])].some((f) => touched.has(f))) evals.set(s.id, evalItem(s, next));
    }
    const tiers = job.fams.flatMap((f) => families.get(f) ?? []);
    const lines = lineBonus(meta.jobsByName, tiers, levels, next);
    const plan = summarize(evals, manLines + lines.m, revLines + lines.r);
    const sp = upgradePoints(
      tiers.map((t) => ({
        rank: meta.rankByName.get(t),
        from: levels.get(t) ?? MAX_SKILL_LEVEL,
        to: next.get(t) ?? MAX_SKILL_LEVEL,
      })),
    );

    const top: OptionTopItem[] = [];
    let unitGainBest: SkillOption["unitGainBest"] = null;
    for (const s of sold) {
      const after = evals.get(s.id);
      const before = base.get(s.id);
      if (!after || after === before) continue;
      const perDay = (e: ItemEval | null | undefined) =>
        e && e.profit > 0 ? e.profit * Math.min(s.demand, capacity(e)) : 0;
      const delta = after.profit - (before?.profit ?? 0);
      if (before && (!unitGainBest || delta > unitGainBest.delta)) unitGainBest = { itemId: s.id, delta };
      const gainPerDay = perDay(after) - perDay(before);
      if (gainPerDay > 0)
        top.push({
          itemId: s.id,
          name: s.name,
          profitBefore: before?.profit ?? null,
          profitAfter: after.profit,
          demand: s.demand,
          gainPerDay,
        });
    }
    top.sort((a, b) => b.gainPerDay - a.gainPerDay);

    const option: SkillOption = {
      key: `${job.kind}:${job.fams.join("+")}:${job.target}`,
      kind: job.kind,
      families: job.fams,
      target: job.target,
      from: levelString(families.get(job.fams[0]) ?? [], levels),
      sp,
      lines,
      plan,
      gain: diff(plan, baseline),
      unitGainBest,
      top: top.slice(0, 6),
    };
    seen.set(sig, option);
    if (job.kind === "single") singleGain.set(`${job.fams[0]}:${job.target}`, option.gain.perDay);
    options.push(option);
  }
  onProgress?.(jobs.length, jobs.length);

  // Synergy of a kit: its gain over the sum of its families' gains alone at the same target.
  for (const o of options) {
    if (o.kind !== "kit") continue;
    o.synergy = o.gain.perDay - o.families.reduce((s, f) => s + (singleGain.get(`${f}:${o.target}`) ?? 0), 0);
  }

  const plex = input.plexPrice ?? lowestAsk(books, PLEX_ID);
  return {
    baseline,
    options,
    omegaIsk: plex == null ? null : OMEGA_PLEX * plex,
    soldItems: sold.length,
    profileFamilies: relevant
      .map((f) => ({ family: f, level: levelString(families.get(f)!, levels) }))
      .sort((a, b) => a.family.localeCompare(b.family)),
  };
}

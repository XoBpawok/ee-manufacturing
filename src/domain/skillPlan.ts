// What to train with the SP at hand (skills page): the set of skill levels, within the SP budget,
// that raises the profit/day of the production plan the most (the same plan as skillsValue.ts).
//
// Greedy: each step takes the affordable move with the largest gain per SP, then everything is
// re-priced at the new levels (gains of skills depend on each other). A move raises one tier of one
// family (with the tiers it requires), or a manufacture family together with the reverse families
// of its blueprints — moves that only pay off together would otherwise never be found. A second
// plan starts from the single affordable move with the largest gain, for the case when cheap moves
// eat the SP a big one needs; the better of the two wins. A heuristic: not proven optimal.

import {
  createSkillsEvaluator,
  lineBonus,
  relevantFamilies,
  skillFamilies,
  skillKits,
  type ItemEval,
  type SkillsValueInput,
} from "./skillsValue";
import { skillPointsAt } from "./skillPoints";
import { effectiveSkillLevel, MAX_SKILL_LEVEL, skillPrerequisite, type SkillLevels } from "./skills";

export interface SkillPlanInput extends SkillsValueInput {
  /** Unspent SP. */
  budget: number;
}

export interface SkillChange {
  name: string;
  from: number;
  to: number;
  sp: number;
}

export interface SkillPlanStep {
  /** In training order (a required tier first). */
  changes: SkillChange[];
  sp: number;
  /** Profit/day added by this step, after the steps before it. */
  gain: number;
}

export interface SkillPlanResult {
  steps: SkillPlanStep[];
  spUsed: number;
  spLeft: number;
  before: number; // profit/day now
  after: number; // profit/day with the plan trained
  /** The best move per SP after the plan when it costs more than the SP left: what to save for. */
  next: SkillPlanStep | null;
}

/** Levels as they count now, every skill explicit: a locked tier is 0, a skill never set is 5. */
export function currentLevels(names: Iterable<string>, levels: SkillLevels): Map<string, number> {
  return new Map([...names].map((n) => [n, effectiveSkillLevel(n, levels)]));
}

/** Raises `name` to `to` in place together with the tiers it requires; never lowers. */
function raise(levels: Map<string, number>, name: string, to: number): void {
  const need = skillPrerequisite(name);
  if (need) raise(levels, need.name, need.minLevel);
  if ((levels.get(name) ?? 0) < to) levels.set(name, to);
}

/** Changes from one level set to another, SP included; null when a rank is unknown. */
function changesBetween(
  names: string[],
  from: SkillLevels,
  to: SkillLevels,
  ranks: Map<string, number>,
): SkillChange[] | null {
  const out: SkillChange[] = [];
  for (const name of names) {
    const a = from.get(name) ?? 0;
    const b = to.get(name) ?? 0;
    if (b <= a) continue;
    const rank = ranks.get(name);
    if (rank == null) return null;
    out.push({ name, from: a, to: b, sp: skillPointsAt(rank, b) - skillPointsAt(rank, a) });
  }
  return out;
}

interface Move extends SkillPlanStep {
  /** Same move at any starting levels (families and target). */
  id: string;
  families: string[];
  levels: SkillLevels;
}

/** Level sets (base, Advanced, Expert) a kit is tried at. */
const KIT_LEVELS = [
  [3, 0, 0],
  [4, 0, 0],
  [5, 0, 0],
  [4, 3, 0],
  [5, 4, 0],
  [5, 5, 0],
  [5, 5, 3],
  [5, 5, 4],
  [5, 5, 5],
];

export function planSkillTraining(
  input: SkillPlanInput,
  /** Moves priced so far (how many there will be is not known). */
  onProgress?: (done: number) => void,
): SkillPlanResult {
  const { data, meta, manLines, revLines } = input;
  const budget = Math.max(0, input.budget);
  const families = skillFamilies(data);
  const { sold, reach, evalItem, summarize } = createSkillsEvaluator(input);
  const relevant = relevantFamilies(families, sold, reach, meta);
  const start = currentLevels(data.skillByName.keys(), input.levels);

  const kits: string[][] = [];
  for (const k of skillKits(data)) {
    if (!relevant.includes(k.manufacture)) continue;
    const reverse = k.reverse.filter((r) => relevant.includes(r));
    for (const r of reverse) kits.push([k.manufacture, r]);
    if (reverse.length > 1) kits.push([k.manufacture, ...reverse]);
  }

  // An item's cost depends only on the levels of the families in its chain.
  const tiersOf = new Map(sold.map((s) => [s.id, [...(reach.get(s.id) ?? [])].flatMap((f) => families.get(f) ?? [])]));
  const itemCache = new Map<string, ItemEval | null>();
  const evalAt = (levels: SkillLevels) => {
    const evals = new Map<number, ItemEval | null>();
    for (const s of sold) {
      const key = `${s.id}|${tiersOf
        .get(s.id)!
        .map((t) => levels.get(t) ?? 0)
        .join("")}`;
      let e = itemCache.get(key);
      if (e === undefined) {
        e = evalItem(s, levels);
        itemCache.set(key, e);
      }
      evals.set(s.id, e);
    }
    return evals;
  };
  const allTiers = [...families.values()].flat();
  const perDayCache = new Map<string, number>();
  const perDay = (levels: SkillLevels): number => {
    const key = allTiers.map((n) => levels.get(n) ?? 0).join("");
    let v = perDayCache.get(key);
    if (v === undefined) {
      const lines = lineBonus(meta.jobsByName, allTiers, start, levels);
      v = summarize(evalAt(levels), manLines + lines.m, revLines + lines.r).perDay;
      perDayCache.set(key, v);
    }
    return v;
  };

  /** Every move from `levels` with its price; the gain is filled in by `best`. */
  const movesFrom = (levels: SkillLevels, maxSp: number): Move[] => {
    const out = new Map<string, Move>();
    const add = (id: string, fams: string[], next: SkillLevels) => {
      const names = fams.flatMap((f) => families.get(f)!);
      const changes = changesBetween(names, levels, next, meta.rankByName);
      if (!changes?.length) return;
      const sp = changes.reduce((s, c) => s + c.sp, 0);
      if (sp > maxSp) return;
      const key = changes.map((c) => `${c.name}:${c.to}`).join("|");
      if (!out.has(key)) out.set(key, { id, families: fams, changes, sp, gain: 0, levels: next });
    };
    for (const f of relevant) {
      const tiers = families.get(f)!;
      for (const name of tiers)
        for (let to = (levels.get(name) ?? 0) + 1; to <= MAX_SKILL_LEVEL; to++) {
          const next = new Map(levels);
          raise(next, name, to);
          add(`${name}:${to}`, [f], next);
        }
    }
    for (const kit of kits)
      for (const target of KIT_LEVELS) {
        const next = new Map(levels);
        for (const f of kit)
          families.get(f)!.forEach((name, i) => {
            if (target[i] > 0) raise(next, name, target[i]);
          });
        add(`${kit.join("+")}:${target.join("")}`, kit, next);
      }
    return [...out.values()];
  };

  let done = 0;
  const perSp = (m: Move) => m.gain / m.sp;
  const pick = (moves: Move[], score: (m: Move) => number): Move | null =>
    moves.reduce<Move | null>((b, m) => (!b || score(m) > score(b) ? m : b), null);
  /** Fills in the move's gain; false when it gains nothing (float noise is not a gain). */
  const evaluate = (m: Move, now: number): boolean => {
    m.gain = perDay(m.levels) - now;
    lastGain.set(m.id, m.gain);
    onProgress?.(++done);
    return m.gain > Math.max(1, now * 1e-9);
  };
  const lastGain = new Map<string, number>();
  const evaluateAll = (levels: SkillLevels, maxSp: number): Move[] => {
    const now = perDay(levels);
    return movesFrom(levels, maxSp).filter((m) => evaluate(m, now));
  };

  /**
   * The best affordable move per SP. Re-prices the moves in the order of their last known gain per
   * SP and stops when no other could win at that gain; moves of the families just trained are
   * always re-priced. Only when nothing gains are all of them checked, so a plan never ends early.
   */
  const bestMove = (levels: SkillLevels, maxSp: number, trained: string[]): Move | null => {
    const now = perDay(levels);
    const known = (m: Move) =>
      m.families.some((f) => trained.includes(f)) ? Infinity : (lastGain.get(m.id) ?? Infinity) / m.sp;
    const queue = movesFrom(levels, maxSp)
      .map((m) => ({ m, score: known(m) }))
      .sort((a, b) => (a.score === b.score ? 0 : b.score - a.score));
    let best: Move | null = null;
    for (const { m, score } of queue) {
      if (best && score <= perSp(best)) break;
      if (evaluate(m, now) && (!best || perSp(m) > perSp(best))) best = m;
    }
    return best;
  };

  const run = (first: Move | null) => {
    const steps: Move[] = [];
    let levels: SkillLevels = start;
    let left = budget;
    for (let m = first; m; m = bestMove(levels, left, m.families)) {
      steps.push(m);
      levels = m.levels;
      left -= m.sp;
    }
    return { steps, levels, left, perDay: perDay(levels) };
  };

  const firstMoves = evaluateAll(start, budget);
  let plan = run(pick(firstMoves, perSp));
  const big = pick(firstMoves, (m) => m.gain);
  if (big && big !== plan.steps[0]) {
    const other = run(big);
    if (other.perDay > plan.perDay) plan = other;
  }
  // Nothing affordable is left after the plan, so any move found here costs more than the SP left.
  const next = pick(evaluateAll(plan.levels, Infinity), perSp);

  const step = ({ changes, sp, gain }: Move): SkillPlanStep => ({ changes, sp, gain });
  return {
    steps: plan.steps.map(step),
    spUsed: budget - plan.left,
    spLeft: plan.left,
    before: perDay(start),
    after: plan.perDay,
    next: next && step(next),
  };
}

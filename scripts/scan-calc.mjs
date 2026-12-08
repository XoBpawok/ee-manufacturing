#!/usr/bin/env node
/**
 * Whole-catalog regression scan for calculation changes.
 *
 * Runs the calculator (auto mode, max skills) for every recipe item at several quantities,
 * the run costs for 1..N runs, the rating and «Вигідно до» — once with the code of BASE and
 * once with the code of HEAD, on the same data (public/data) — then prints what changed and
 * the invariants HEAD breaks.
 *
 *   node scripts/scan-calc.mjs                    # HEAD commit vs the working tree
 *   node scripts/scan-calc.mjs bc3e598            # that commit vs the working tree
 *   node scripts/scan-calc.mjs v1 v2              # two refs
 *   node scripts/scan-calc.mjs --check            # only the invariants of the working tree
 *   options: --qty 1,2,3,5,10  --runs 12  --items id,id  --keep (keep the JSON results)
 *
 * A ref other than "." is checked out into a temporary git worktree (node_modules symlinked).
 * Exit code 1 when HEAD breaks something BASE did not (newly infeasible, non-converging,
 * falling run costs, rating/limit mismatches).
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const repo = resolve(import.meta.dirname, "..");
const argv = process.argv.slice(2);
const flags = new Map();
const refs = [];
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === "--check" || a === "--keep") flags.set(a.slice(2), true);
  else if (a.startsWith("--")) flags.set(a.slice(2), argv[++i]);
  else refs.push(a);
}
const checkOnly = flags.has("check");
const [baseRef, headRef] = checkOnly ? [null, refs[0] ?? "."] : [refs[0] ?? "HEAD", refs[1] ?? "."];
const work = mkdtempSync(join(tmpdir(), "scan-calc-"));
const dataDir = join(repo, "public/data");
if (!existsSync(join(dataDir, "orderbook.json"))) {
  console.error("public/data/orderbook.json is missing: run `npm run fetch-data` first");
  process.exit(2);
}

const git = (...args) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" }).trim();
const worktrees = [];

function checkout(ref) {
  if (ref === ".") return { root: repo, label: "working tree" };
  const sha = git("rev-parse", "--short", ref);
  const dir = join(work, `tree-${sha}`);
  git("worktree", "add", "--detach", dir, sha);
  worktrees.push(dir);
  symlinkSync(join(repo, "node_modules"), join(dir, "node_modules"));
  return { root: dir, label: `${ref} (${sha})` };
}

function scan(ref, name) {
  const { root, label } = checkout(ref);
  const out = join(work, `${name}.json`);
  console.error(`scanning ${label}…`);
  const pass = ["qty", "runs", "items"].flatMap((k) => (flags.has(k) ? [`--${k}`, flags.get(k)] : []));
  execFileSync(
    join(repo, "node_modules/.bin/vite-node"),
    [join(repo, "scripts/scan-calc/run.ts"), "--", "--root", root, "--data", dataDir, "--out", out, ...pass],
    { cwd: repo, stdio: ["ignore", "inherit", "inherit"] },
  );
  return { label, ...JSON.parse(readFileSync(out, "utf8")) };
}

const fmt = (x) =>
  x == null
    ? "—"
    : Math.abs(x) >= 1e9
      ? `${(x / 1e9).toFixed(2)}B`
      : Math.abs(x) >= 1e6
        ? `${(x / 1e6).toFixed(2)}M`
        : x.toFixed(0);
const pct = (a, b) => (a ? `${(((b - a) / a) * 100).toFixed(2)}%` : "");

/**
 * A run may cost this much less than the previous one before it is reported: reverse
 * recipes round their expected attempts up to whole materials, so their run costs zig-zag
 * (e.g. 2.0M, 1.2M, 2.0M…) while the average is right.
 */
const RUN_FALL_TOLERANCE = 0.05;

/** Invariants one scan breaks, as {kind → [lines]}. */
function invariants(s) {
  const bad = {
    cycled: [],
    nonConverged: [],
    totalFalls: [],
    runCostFalls: [],
    ratingProfitNoRuns: [],
    ratingLossWithRuns: [],
  };
  for (const [id, it] of Object.entries(s.items)) {
    const tag = `${it.name} (${id})`;
    // Old code may not report passes (null): only a run that used every pass counts.
    const capped = Object.entries(it.byQty).filter(([, r]) => r.converged === false && r.passes >= s.maxPasses);
    if (capped.length) bad.nonConverged.push(`${tag} qty ${capped.map(([q]) => q).join(",")}`);
    const cycled = Object.entries(it.byQty).filter(([, r]) => r.converged === false && r.passes < s.maxPasses);
    if (cycled.length) bad.cycled.push(`${tag} qty ${cycled.map(([q]) => q).join(",")}`);
    const t = it.runTotals;
    for (let k = 1; k < t.length; k++) {
      if (t[k] != null && t[k - 1] != null && t[k] < t[k - 1] * (1 - 1e-9)) {
        bad.totalFalls.push(`${tag}: ${k} runs ${fmt(t[k - 1])} > ${k + 1} runs ${fmt(t[k])}`);
        break;
      }
    }
    for (let k = 1; k < t.length - 1; k++) {
      if (t[k - 1] == null || t[k] == null || t[k + 1] == null) break;
      const prev = k === 1 ? t[0] : t[k] - t[k - 1];
      const cur = k === 1 ? t[1] - t[0] : t[k + 1] - t[k];
      if (cur < prev * (1 - RUN_FALL_TOLERANCE)) {
        bad.runCostFalls.push(`${tag}: run ${k} costs ${fmt(prev)}, run ${k + 1} ${fmt(cur)} (${pct(prev, cur)})`);
        break;
      }
    }
    const r = it.rating;
    if (r && r.runs != null) {
      if (r.profit > 0 && r.runs === 0) bad.ratingProfitNoRuns.push(`${tag}: profit ${fmt(r.profit)}/unit`);
      if (r.profit <= 0 && r.runs !== 0) bad.ratingLossWithRuns.push(`${tag}: profit ${fmt(r.profit)}, runs ${r.runs}`);
    }
  }
  return bad;
}

const LABELS = {
  nonConverged: "auto mode ran out of passes (MAX_PASSES) without settling",
  totalFalls: "more runs cost less in total",
  runCostFalls: "a run costs >5% less than the previous one (findProfitLimit assumes they never fall)",
  ratingProfitNoRuns: "rating shows a profit, «Вигідно до» says not even 1 run",
  ratingLossWithRuns: "rating shows a loss, «Вигідно до» says some runs pay",
};

function printList(title, lines, max = 15) {
  console.log(`\n${title}: ${lines.length}`);
  for (const l of lines.slice(0, max)) console.log(`  ${l}`);
  if (lines.length > max) console.log(`  … ${lines.length - max} more`);
}

let failed = false;
try {
  const head = scan(headRef, "head");
  const headBad = invariants(head);

  if (!checkOnly) {
    const base = scan(baseRef, "base");
    const baseBad = invariants(base);
    console.log(`\n=== ${base.label} → ${head.label} (orderbook ${head.fetchedAt}) ===`);

    const fixed = [],
      broke = [],
      cost = [],
      unpriced = [];
    let cases = 0;
    for (const [id, h] of Object.entries(head.items)) {
      const b = base.items[id];
      if (!b) continue;
      for (const [q, hr] of Object.entries(h.byQty)) {
        const br = b.byQty[q];
        if (!br) continue;
        cases++;
        const tag = `${h.name} (${id}) ×${q}`;
        if (!br.feasible && hr.feasible) fixed.push(`${tag}: ${fmt(hr.total)}`);
        else if (br.feasible && !hr.feasible)
          broke.push(`${tag}: was ${fmt(br.total)}, missing ${hr.unpriced.join(",")}`);
        else if (hr.feasible && Math.abs(hr.total - br.total) > 1e-6 * Math.max(1, br.total))
          cost.push({ tag, from: br.total, to: hr.total });
        if (!hr.feasible && !br.feasible && hr.unpriced.join() !== br.unpriced.join())
          unpriced.push(`${tag}: missing ${br.unpriced.join(",")} → ${hr.unpriced.join(",")}`);
      }
    }
    cost.sort((a, b) => Math.abs((b.to - b.from) / b.from) - Math.abs((a.to - a.from) / a.from));
    const ratingChanged = [];
    for (const [id, h] of Object.entries(head.items)) {
      const b = base.items[id];
      const hr = h.rating,
        br = b?.rating;
      if (!hr && !br) continue;
      if (!hr || !br)
        ratingChanged.push({ d: Infinity, line: `${h.name} (${id}): ${br ? "dropped from" : "added to"} the rating` });
      else if (Math.abs(hr.cost - br.cost) > 1e-6 * br.cost || hr.runs !== br.runs) {
        const flip = br.profit > 0 !== hr.profit > 0 ? (hr.profit > 0 ? " — NOW PROFITABLE" : " — NOW A LOSS") : "";
        ratingChanged.push({
          d: Math.abs((hr.cost - br.cost) / br.cost) + (flip ? 1 : 0),
          line: `${h.name} (${id}): cost ${fmt(br.cost)} → ${fmt(hr.cost)} (${pct(br.cost, hr.cost)}), runs ${br.runs} → ${hr.runs}${flip}`,
        });
      }
    }

    console.log(`${cases} calculations compared`);
    printList("now feasible (fixed)", fixed);
    printList("now infeasible (BROKEN)", broke);
    printList(
      "cost changed (largest first)",
      cost.map((c) => `${c.tag}: ${fmt(c.from)} → ${fmt(c.to)} (${pct(c.from, c.to)})`),
    );
    printList("missing items changed", unpriced);
    printList(
      "rating rows changed (largest first)",
      ratingChanged.sort((a, b) => b.d - a.d).map((r) => r.line),
    );

    console.log(
      `\ninfo: auto-mode cycles resolved by pricing each plan: ${baseBad.cycled.length} → ${headBad.cycled.length} items`,
    );
    console.log("\n--- invariants: base → head ---");
    for (const k of Object.keys(LABELS))
      console.log(`${String(baseBad[k].length).padStart(5)} → ${String(headBad[k].length).padEnd(5)} ${LABELS[k]}`);
    const newly = (k) => headBad[k].filter((l) => !baseBad[k].some((x) => x.split(":")[0] === l.split(":")[0]));
    for (const k of Object.keys(LABELS)) {
      const n = newly(k);
      if (n.length) {
        failed = true;
        printList(`NEW: ${LABELS[k]}`, n);
      }
    }
    if (broke.length) failed = true;
  } else {
    console.log(`\n=== invariants of ${head.label} (orderbook ${head.fetchedAt}) ===`);
    for (const k of Object.keys(LABELS)) {
      printList(LABELS[k], headBad[k]);
      if (headBad[k].length) failed = true;
    }
  }
  if (flags.has("keep")) console.log(`\nresults kept in ${work}`);
} finally {
  for (const dir of worktrees) git("worktree", "remove", "--force", dir);
  if (!flags.has("keep")) rmSync(work, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);

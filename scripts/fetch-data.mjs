#!/usr/bin/env node
// Fallback snapshot of the echoes.mobi static dataset.
//
// The old /api/v2/* endpoints were retired on 2026-10-28. The app now loads
// https://echoes.mobi/data/*.json live from the browser (CORS is open), and falls
// back to this snapshot in public/data/ (same-origin; Vite copies public/ into dist/)
// if echoes.mobi is unavailable. CI refreshes the snapshot on every deploy.
//
// Usage:
//   node scripts/fetch-data.mjs              — always download fresh
//   node scripts/fetch-data.mjs --if-missing — skip if every file is already present

import { mkdir, writeFile, access } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUT_DIR = join(__dirname, "..", "public", "data");

// Cloudflare may answer 403 without a browser User-Agent.
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";
const BASE = "https://echoes.mobi/data";

// file → top-level key that must be present (null = any non-empty object)
const FILES = {
  "blueprints.json": "blueprints",
  "re-recipes.json": "recipes",
  "skills.json": "by_material_attr",
  // Reverse-engineering skills (success rate, time).
  "re-skills.json": "by_rate_attr",
  "names.en.json": "items",
  "items.json": null,
  // Structures, facility modules and corp tech (material / success-rate bonuses).
  "facilities.json": "buildings",
  // Weekly average trade prices — only a reference for the cheap-orders page.
  "prices.json": "prices",
  // Skill ranks (→ skill points) for the skills value page.
  "skills_catalog.json": "categories",
};

async function exists(path) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function fetchFile(file, requiredKey) {
  const res = await fetch(`${BASE}/${file}`, {
    headers: { Accept: "application/json", "User-Agent": UA },
  });
  if (!res.ok) throw new Error(`GET ${file} → HTTP ${res.status}`);
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`GET ${file} → not JSON`);
  }
  if (data === null || typeof data !== "object" || Array.isArray(data)) {
    throw new Error(`GET ${file} → expected an object`);
  }
  if (requiredKey ? !(requiredKey in data) : Object.keys(data).length === 0) {
    throw new Error(`GET ${file} → missing "${requiredKey ?? "entries"}"`);
  }
  return text;
}

const PLEX_HISTORY = "plex-history.json";
const PLEX_HISTORY_URL = "https://echoes.mobi/api/market/history/28007000000";

/** Weekly PLEX history for the PLEX page (src/api/plexHistory.ts); a failure only warns — CI must not fail on it. */
async function fetchPlexHistory() {
  try {
    const res = await fetch(PLEX_HISTORY_URL, {
      headers: { Accept: "application/json", "User-Agent": UA },
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    if (!Array.isArray(JSON.parse(text).points)) throw new Error('missing "points"');
    await writeFile(join(OUT_DIR, PLEX_HISTORY), text);
    console.log(`fetch-data: ${PLEX_HISTORY} ← ${text.length} bytes`);
  } catch (err) {
    console.warn(`fetch-data: warning — ${PLEX_HISTORY} not fetched: ${err.message}`);
  }
}

const SKILL_JOBS = "skill-jobs.json";
const JOB_ATTRS = { "Max Manufacturing Jobs": "m", "Max Reverse Engineering Jobs": "r" };

/**
 * Extra job slots industry skills give (e.g. Frigate Manufacture V: +2 manufacturing jobs) — only in
 * echoes.mobi /api/v1/skills/{id}. Writes {id: {m, r}} (per level, totals) for skills with a bonus.
 * A failure only warns — the page then counts no line bonuses.
 */
async function fetchSkillJobs() {
  try {
    const { readFile } = await import("node:fs/promises");
    const read = async (f) => JSON.parse(await readFile(join(OUT_DIR, f), "utf8"));
    const skills = await read("skills.json");
    const reSkills = await read("re-skills.json");
    const ids = new Set();
    for (const group of [skills.by_material_attr, skills.by_money_attr ?? {}, reSkills.by_rate_attr])
      for (const def of Object.values(group)) for (const s of def.skills) ids.add(s.skill_id);
    const queue = [...ids];
    const out = {};
    let failed = 0;
    const worker = async () => {
      for (let id = queue.shift(); id != null; id = queue.shift()) {
        try {
          let skill;
          for (let attempt = 0; ; attempt++) {
            try {
              const res = await fetch(`https://echoes.mobi/api/v1/skills/${id}`, {
                headers: { Accept: "application/json", "User-Agent": UA },
                signal: AbortSignal.timeout(30_000),
              });
              if (!res.ok) throw new Error(`HTTP ${res.status}`);
              skill = await res.json();
              break;
            } catch (err) {
              if (attempt >= 4) throw err;
              await new Promise((r) => setTimeout(r, 1500 * 2 ** attempt)); // rate limit: back off
            }
          }
          const jobs = { m: [0, 0, 0, 0, 0], r: [0, 0, 0, 0, 0] };
          let any = false;
          for (const e of skill.effects ?? []) {
            const key = JOB_ATTRS[e.attribute?.name];
            if (!key || !Array.isArray(e.per_level)) continue;
            jobs[key] = e.per_level.map((v) => Number(v) || 0);
            any ||= jobs[key].some((v) => v !== 0);
          }
          if (any) out[id] = jobs;
        } catch {
          failed++;
        }
      }
    };
    await Promise.all(Array.from({ length: 2 }, worker));
    if (failed > ids.size / 2) throw new Error(`${failed}/${ids.size} requests failed`);
    await writeFile(join(OUT_DIR, SKILL_JOBS), JSON.stringify(out));
    console.log(`fetch-data: ${SKILL_JOBS} ← ${Object.keys(out).length} skills with job bonuses (${failed} failed)`);
  } catch (err) {
    console.warn(`fetch-data: warning — ${SKILL_JOBS} not fetched: ${err.message}`);
  }
}

async function main() {
  const ifMissing = process.argv.includes("--if-missing");
  await mkdir(OUT_DIR, { recursive: true });

  if (ifMissing) {
    const present = await Promise.all(Object.keys(FILES).map((f) => exists(join(OUT_DIR, f))));
    if (present.every(Boolean)) {
      console.log("fetch-data: all files present, skipping (--if-missing)");
      if (!(await exists(join(OUT_DIR, PLEX_HISTORY)))) await fetchPlexHistory();
      if (!(await exists(join(OUT_DIR, SKILL_JOBS)))) await fetchSkillJobs();
      return;
    }
  }

  for (const [file, key] of Object.entries(FILES)) {
    const text = await fetchFile(file, key);
    await writeFile(join(OUT_DIR, file), text);
    console.log(`fetch-data: ${file} ← ${text.length} bytes`);
  }
  await fetchPlexHistory();
  await fetchSkillJobs();
}

main().catch((err) => {
  console.error("fetch-data: error —", err.message);
  process.exit(1);
});

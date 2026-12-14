import type { Skill } from "./types";

// Skill data the game data files lack, for the skills value page:
// - rank (training multiplier → SP, domain/skillPoints.ts): echoes.mobi /data/skills_catalog.json,
//   live first, then the CI snapshot;
// - extra job slots a skill gives (e.g. Frigate Manufacture V: +2 manufacturing jobs): only in
//   echoes.mobi /api/v1/skills/{id}, so CI collects them into the snapshot file skill-jobs.json
//   (scripts/fetch-data.mjs). Missing → no bonus.

const CATALOG_LIVE = "https://echoes.mobi/data/skills_catalog.json";
const CATALOG_SNAPSHOT = `${import.meta.env.BASE_URL}data/skills_catalog.json`;
const JOBS_SNAPSHOT = `${import.meta.env.BASE_URL}data/skill-jobs.json`;

/** Extra jobs a skill gives at levels 1..5 (totals, not increments): manufacture (m) and reverse (r). */
export interface SkillJobs {
  m: number[];
  r: number[];
}

export interface SkillMeta {
  rankByName: Map<string, number>;
  jobsByName: Map<string, SkillJobs>;
}

export const EMPTY_SKILL_META: SkillMeta = { rankByName: new Map(), jobsByName: new Map() };

const levels = (v: unknown): number[] =>
  Array.isArray(v) ? v.map((x) => (typeof x === "number" && Number.isFinite(x) ? x : 0)) : [];

/** Pure: catalog `{categories:[{subs:[{skills:[{skill_id, rank}]}]}]}` and jobs `{id: {m, r}}` → by skill name. */
export function parseSkillMeta(catalog: unknown, jobs: unknown, skillByName: Map<string, Skill>): SkillMeta {
  const nameById = new Map<number, string>();
  for (const s of skillByName.values()) if (s.id != null) nameById.set(s.id, s.name);
  const rankByName = new Map<string, number>();
  const categories = (catalog as { categories?: unknown } | null)?.categories;
  if (Array.isArray(categories)) {
    for (const c of categories)
      for (const sub of Array.isArray(c?.subs) ? c.subs : [])
        for (const s of Array.isArray(sub?.skills) ? sub.skills : []) {
          const name = nameById.get(Number(s?.skill_id));
          if (name && typeof s.rank === "number" && s.rank > 0) rankByName.set(name, s.rank);
        }
  }
  const jobsByName = new Map<string, SkillJobs>();
  if (jobs && typeof jobs === "object" && !Array.isArray(jobs)) {
    for (const [id, v] of Object.entries(jobs as Record<string, { m?: unknown; r?: unknown }>)) {
      const name = nameById.get(Number(id));
      if (name && v) jobsByName.set(name, { m: levels(v.m), r: levels(v.r) });
    }
  }
  return { rankByName, jobsByName };
}

async function getJson(url: string): Promise<unknown> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} → HTTP ${res.status}`);
  return res.json();
}

/** Ranks (live → snapshot) and job bonuses (snapshot); any failure → empty maps for that part. */
export async function loadSkillMeta(skillByName: Map<string, Skill>): Promise<SkillMeta> {
  const catalog = await getJson(CATALOG_LIVE).catch(() => getJson(CATALOG_SNAPSHOT).catch(() => null));
  const jobs = await getJson(JOBS_SNAPSHOT).catch(() => null);
  return parseSkillMeta(catalog, jobs, skillByName);
}

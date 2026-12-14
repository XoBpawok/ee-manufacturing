// Skill points (SP) in EVE Echoes: total SP to reach level L of a skill of rank r is
//   ceil(250 × r × 2^(2.5·(L−1)))   (L = 1..5; level 0 = 0)
// — the EVE Online formula, checked against the in-game table (Frigate Manufacture, rank 0.22:
// 55 / 312 / 1760 / 9957 / 56320; an Advanced tier, rank 1.5 → 384 000 at level 5).
// Ranks come from echoes.mobi skills_catalog.json (api/skillMeta.ts).

/** Total SP of a skill of `rank` at `level` (0..5). */
export function skillPointsAt(rank: number, level: number): number {
  if (level <= 0) return 0;
  return Math.ceil(250 * rank * 2 ** (2.5 * (level - 1)) - 1e-9);
}

/** SP to train every tier from `from` to `to`; null when a tier to train has an unknown rank. */
export function upgradePoints(tiers: { rank: number | undefined; from: number; to: number }[]): number | null {
  let sp = 0;
  for (const { rank, from, to } of tiers) {
    if (to <= from) continue;
    if (rank == null) return null;
    sp += skillPointsAt(rank, to) - skillPointsAt(rank, from);
  }
  return sp;
}

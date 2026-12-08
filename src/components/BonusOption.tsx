import type { ReactNode } from "react";
import type { TFunction } from "i18next";
import type { Skill } from "../api/types";

/** Round to at most 2 decimals, no trailing zeros (0.5, 1.2, 7). */
export function fmtBonus(n: number): string {
  return String(Math.round(n * 100) / 100);
}

/**
 * What a skill gives at a level (the total for that level, as the game applies it):
 * material points, reverse success %, job time %, job ISK %. Level 0 / nothing → [].
 */
export function skillLevelBonus(skill: Skill | undefined, level: number, t: TFunction): string[] {
  if (!skill || level <= 0) return [];
  const out: string[] = [];
  const eff = skill.efficiency[level - 1];
  if (typeof eff === "number" && eff !== 0) out.push(t("bonus.material", { v: fmtBonus(eff) }));
  const rate = skill.rate?.[level - 1];
  if (typeof rate === "number" && rate !== 0) out.push(t("facility.effectRate", { pct: fmtBonus(rate) }));
  const time = skill.time[level - 1];
  if (typeof time === "number" && time !== 0) out.push(t("bonus.time", { v: fmtBonus(-time * 100) }));
  const money = skill.money?.[level - 1];
  if (typeof money === "number" && money !== 0) out.push(t("bonus.money", { v: fmtBonus(money * 100) }));
  return out;
}

/** Segmented option label: the level on top, what it gives in small lines below. */
export function BonusOption({ top, lines }: { top: ReactNode; lines: string[] }) {
  return (
    <div style={{ lineHeight: 1.25, padding: "2px 0" }}>
      <div>{top}</div>
      {lines.map((l) => (
        <div key={l} style={{ fontSize: 10, opacity: 0.7, whiteSpace: "nowrap" }}>
          {l}
        </div>
      ))}
      {lines.length === 0 && <div style={{ fontSize: 10, opacity: 0.4 }}>—</div>}
    </div>
  );
}

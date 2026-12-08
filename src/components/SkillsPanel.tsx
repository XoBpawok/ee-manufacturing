import { Button, Empty, InputNumber, Slider, Space, Tooltip, Typography } from "antd";
import { useTranslation } from "react-i18next";
import type { GameData } from "../api/types";
import { skillLevelBonus } from "./BonusOption";
import { effectiveSkillLevel, isSkillUnlocked, MAX_SKILL_LEVEL, skillPrerequisite } from "../domain/skills";

const { Text } = Typography;

interface Props {
  data: GameData;
  relevantSkills: string[];
  skillLevels: Map<string, number>;
  onChange: (name: string, level: number) => void;
  /** Calculator uses its own levels (not the skills-page profile). */
  customSkills: boolean;
  onMax: () => void;
  onUseProfile: () => void;
  materialEfficiency: number | null;
  onMaterialEfficiencyChange: (value: number | null) => void;
}

/**
 * Level sliders (0..5) for the recipe's skills + manual material-efficiency override.
 * Shows the skills-page profile; moving a slider switches to custom levels for this check only
 * ("Back to my skills" returns to the profile).
 */
export function SkillsPanel({
  data,
  relevantSkills,
  skillLevels,
  onChange,
  customSkills,
  onMax,
  onUseProfile,
  materialEfficiency,
  onMaterialEfficiencyChange,
}: Props) {
  const { t } = useTranslation();
  const meActive = materialEfficiency != null;

  return (
    <Space direction="vertical" style={{ width: "100%" }} size="middle">
      <div>
        <Space style={{ justifyContent: "space-between", width: "100%" }}>
          <Text>
            {t("skills.materialEfficiency")}{" "}
            <Tooltip title={t("skills.materialEfficiencyTooltip")}>
              <Text type="secondary" style={{ cursor: "help" }}>
                ⓘ
              </Text>
            </Tooltip>
          </Text>
          {meActive && (
            <Button size="small" type="text" onClick={() => onMaterialEfficiencyChange(null)}>
              {t("skills.bySkillsReset")}
            </Button>
          )}
        </Space>
        <InputNumber
          style={{ width: "100%", marginTop: 4 }}
          min={75}
          max={150}
          step={1}
          value={materialEfficiency}
          placeholder={t("skills.bySkillsPlaceholder")}
          addonAfter="%"
          onChange={(v) => onMaterialEfficiencyChange(v ?? null)}
        />
      </div>

      {relevantSkills.length === 0 ? (
        <Empty description={t("skills.noSkills")} />
      ) : (
        <>
          <Space wrap style={{ justifyContent: "flex-end", width: "100%" }}>
            {customSkills && (
              <Button size="small" type="primary" onClick={onUseProfile}>
                {t("skills.useProfile")}
              </Button>
            )}
            <Button size="small" onClick={onMax}>
              {t("skills.allMax")}
            </Button>
          </Space>
          {relevantSkills.map((name) => {
            const skill = data.skillByName.get(name);
            const unlocked = isSkillUnlocked(name, skillLevels);
            const level = effectiveSkillLevel(name, skillLevels);
            const isMoney = !!skill?.money?.length && !skill.efficiency.length;
            const ratePts = skill?.rate && level > 0 ? (skill.rate[level - 1] ?? 0) : 0;
            const eff = skill && level > 0 ? (skill.efficiency[level - 1] ?? 0) : 0;
            const moneyPct = skill?.money && level > 0 ? Math.round(skill.money[level - 1] * 100) : 0;
            const prereq = skillPrerequisite(name);
            const slider = (
              <div key={name} style={{ opacity: meActive ? 0.5 : unlocked ? 1 : 0.5 }}>
                <Space style={{ justifyContent: "space-between", width: "100%" }}>
                  <Text>{name}</Text>
                  <Text type="secondary">
                    {skill?.rate
                      ? `${t("skills.levelShort", { level })} · ${t("facility.effectRate", { pct: ratePts })}`
                      : isMoney
                        ? t("skills.levelInfoMoney", { level, pct: moneyPct })
                        : t("skills.levelInfo", { level, eff })}
                  </Text>
                </Space>
                <Slider
                  min={0}
                  max={MAX_SKILL_LEVEL}
                  value={level}
                  marks={{ 0: "0", 5: "5" }}
                  tooltip={{
                    formatter: (v) =>
                      `${t("skills.levelShort", { level: v })}: ${skillLevelBonus(skill, v ?? 0, t).join(" · ") || "—"}`,
                  }}
                  disabled={!unlocked}
                  onChange={(v) => onChange(name, v)}
                />
              </div>
            );
            return prereq && !unlocked ? (
              <Tooltip key={name} title={t("skills.lockedTooltip", { skill: prereq.name, level: prereq.minLevel })}>
                {slider}
              </Tooltip>
            ) : (
              slider
            );
          })}
        </>
      )}
    </Space>
  );
}

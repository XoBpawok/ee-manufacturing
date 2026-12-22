import { useEffect, useMemo, useState } from "react";
import { Alert, Button, Card, Col, Input, Row, Segmented, Space, Spin, Tooltip, Typography } from "antd";
import { ReloadOutlined, SearchOutlined } from "@ant-design/icons";
import { useTranslation } from "react-i18next";
import { loadGameData } from "../api/client";
import { loadSkillMeta, type SkillMeta } from "../api/skillMeta";
import type { GameData } from "../api/types";
import { formatQuantity } from "../domain/format";
import { skillPointsAt } from "../domain/skillPoints";
import {
  baseSkillName,
  combineEfficiency,
  combineRate,
  combineTimeMultiplier,
  effectiveSkillLevel,
  isSkillUnlocked,
  MAX_SKILL_LEVEL,
  skillPrerequisite,
  sortSkillsByTier,
} from "../domain/skills";
import { useSkillProfile } from "../store/skillProfile";
import { useSkillsValueInput } from "../store/useSkillsValueInput";
import { ProfileBar } from "../components/ProfileControl";
import { SkillPlanCard } from "../components/SkillPlanCard";
import { BonusOption, skillLevelBonus } from "../components/BonusOption";

const { Text, Paragraph } = Typography;

/** The player's industry skills (the active profile from the database): the rating and the calculator use them. */
export function SkillsPage() {
  const { t } = useTranslation();
  const { levels, setLevel, setLevels, profiles } = useSkillProfile();
  const [data, setData] = useState<GameData | null>(null);
  const [meta, setMeta] = useState<SkillMeta | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [query, setQuery] = useState("");
  const planSource = useSkillsValueInput(data, meta, reloadKey);

  useEffect(() => {
    let active = true;
    setError(null);
    loadGameData(reloadKey > 0)
      .then((d) => {
        if (!active) return;
        setData(d);
        loadSkillMeta(d.skillByName).then((m) => active && setMeta(m));
      })
      .catch((e: unknown) => active && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      active = false;
    };
  }, [reloadKey]);

  // Skill families (base / Advanced / Expert), alphabetical.
  const families = useMemo(() => {
    if (!data) return [];
    const byFamily = new Map<string, string[]>();
    for (const name of sortSkillsByTier([...data.skillByName.keys()])) {
      const base = baseSkillName(name);
      byFamily.set(base, [...(byFamily.get(base) ?? []), name]);
    }
    return [...byFamily];
  }, [data]);
  // Reverse-engineering families (success-rate skills) get their own section.
  const isReverse = (names: string[]) => names.some((n) => data?.skillByName.get(n)?.rate);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? families.filter(([base]) => base.toLowerCase().includes(q)) : families;
  }, [families, query]);

  if (error) {
    return (
      <Alert
        type="error"
        showIcon
        message={t("common.loadErrorTitle")}
        description={error}
        action={
          <Button onClick={() => setReloadKey((k) => k + 1)} icon={<ReloadOutlined />}>
            {t("common.retry")}
          </Button>
        }
      />
    );
  }
  if (!data) {
    return (
      <div style={{ textAlign: "center", padding: 80 }}>
        <Spin size="large" />
      </div>
    );
  }

  const setAll = (level: number) => setLevels(new Map([...data.skillByName.keys()].map((n) => [n, level])));

  // SP put into the skills at the levels shown (a locked tier counts as 0); null = rank unknown.
  const spOf = (name: string, level = effectiveSkillLevel(name, levels)): number | null => {
    const rank = meta?.rankByName.get(name);
    return level === 0 ? 0 : rank == null ? null : skillPointsAt(rank, level);
  };
  const spTotal = (names: Iterable<string>) => {
    let known = 0;
    let missing = 0;
    for (const n of names) {
      const sp = spOf(n);
      if (sp == null) missing++;
      else known += sp;
    }
    return `${missing > 0 ? "≥ " : ""}${formatQuantity(known)} SP`;
  };
  const spLine = (name: string) => {
    const level = effectiveSkillLevel(name, levels);
    const now = spOf(name);
    if (now == null) return t("skillPlan.unknownSp");
    const next = level < MAX_SKILL_LEVEL ? spOf(name, level + 1) : null;
    const line = `${formatQuantity(now)} SP`;
    return next == null
      ? line
      : `${line} · ${t("skillPlan.nextLevel", { level: level + 1, sp: formatQuantity(next - now) })}`;
  };

  return (
    <Space direction="vertical" size="middle" style={{ width: "100%" }}>
      <Card size="small" title={t("skillsPage.title")}>
        <ProfileBar kind="skills" />
        <Paragraph type="secondary" style={{ marginBottom: 12 }}>
          {t("skillsPage.hint")}
        </Paragraph>
        <Space wrap>
          <Input
            allowClear
            prefix={<SearchOutlined />}
            placeholder={t("skillsPage.search")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            style={{ width: 240 }}
          />
          <Button type="primary" disabled={!profiles.ready} onClick={() => setAll(MAX_SKILL_LEVEL)}>
            {t("skills.allMax")}
          </Button>
          <Button disabled={!profiles.ready} onClick={() => setAll(0)}>
            {t("skillsPage.allZero")}
          </Button>
          {meta && profiles.ready && (
            <Text>
              {t("skillPlan.invested")}: <Text strong>{spTotal(data.skillByName.keys())}</Text>
            </Text>
          )}
        </Space>
      </Card>

      <SkillPlanCard source={planSource} meta={meta} />

      {/* Editable once the profile is loaded (a failed load is shown in the profile bar). */}
      {!profiles.ready && !profiles.loadError && <Spin />}
      {([false, true] as const).map((reverse) => {
        if (!profiles.ready) return null;
        const section = shown.filter(([, names]) => isReverse(names) === reverse);
        if (section.length === 0) return null;
        return (
          <Card key={String(reverse)} size="small" title={t(reverse ? "facility.reverse" : "facility.manufacturing")}>
            <Row gutter={[12, 12]}>
              {section.map(([base, names]) => {
                const reduction = combineEfficiency(names, levels, data.skillByName);
                const isMoney = names.some((n) => data.skillByName.get(n)?.money?.length);
                const moneyPct = Math.round(
                  names.reduce((sum, n) => {
                    const lv = effectiveSkillLevel(n, levels);
                    return sum + (lv > 0 ? (data.skillByName.get(n)?.money?.[lv - 1] ?? 0) : 0);
                  }, 0) * 100,
                );
                const timeMult = combineTimeMultiplier(names, levels, data.skillByName);
                const timePct = Math.round((1 - timeMult) * 100);
                return (
                  <Col key={base} xs={24} md={12} xl={8} xxl={6}>
                    <Card
                      size="small"
                      title={base}
                      extra={
                        <Button
                          size="small"
                          type="link"
                          onClick={() => {
                            const next = new Map(levels);
                            for (const n of names) next.set(n, MAX_SKILL_LEVEL);
                            setLevels(next);
                          }}
                        >
                          {t("skillsPage.familyMax")}
                        </Button>
                      }
                    >
                      <Space direction="vertical" size={10} style={{ width: "100%" }}>
                        {names.map((name) => {
                          const unlocked = isSkillUnlocked(name, levels);
                          const prereq = skillPrerequisite(name);
                          const row = (
                            <div key={name} style={{ opacity: unlocked ? 1 : 0.5 }}>
                              <Text style={{ fontSize: 13 }}>{name}</Text>
                              {meta && (
                                <Text type="secondary" style={{ fontSize: 12, display: "block" }}>
                                  {spLine(name)}
                                </Text>
                              )}
                              <Segmented
                                block
                                size="small"
                                options={Array.from({ length: MAX_SKILL_LEVEL + 1 }, (_, i) => ({
                                  label: (
                                    <BonusOption
                                      top={String(i)}
                                      lines={skillLevelBonus(data.skillByName.get(name), i, t)}
                                    />
                                  ),
                                  value: i,
                                }))}
                                value={effectiveSkillLevel(name, levels)}
                                disabled={!unlocked}
                                onChange={(v) => setLevel(name, Number(v))}
                              />
                            </div>
                          );
                          return prereq && !unlocked ? (
                            <Tooltip
                              key={name}
                              title={t("skills.lockedTooltip", { skill: prereq.name, level: prereq.minLevel })}
                            >
                              {row}
                            </Tooltip>
                          ) : (
                            row
                          );
                        })}
                        <Text type="secondary" style={{ fontSize: 12 }}>
                          {reverse
                            ? `${t("facility.effectRate", { pct: combineRate(names, levels, data.skillByName) })} · ${t("bonus.time", { v: timePct })}`
                            : isMoney
                              ? t("skillsPage.effectMoney", { pct: moneyPct })
                              : t("skillsPage.effect", { eff: reduction, time: timePct })}
                          {meta && ` · ${spTotal(names)}`}
                        </Text>
                      </Space>
                    </Card>
                  </Col>
                );
              })}
            </Row>
          </Card>
        );
      })}
    </Space>
  );
}

import { Button, Card, Col, Row, Segmented, Select, Space, Tag, Typography } from "antd";
import { useTranslation } from "react-i18next";
import {
  boostedPassRate,
  DEFAULT_FACILITY_SETUP,
  facilityBonuses,
  facilityBreakdown,
  facilityName,
  MANUFACTURE_CHANNELS,
  REVERSE_CHANNELS,
  type Facilities,
  type FacilityChannel,
  type FacilityUpgrade,
} from "../domain/facility";
import { useFacilityProfile } from "../store/facilityProfile";
import { BonusOption, fmtBonus } from "./BonusOption";

const { Text, Paragraph } = Typography;

const ROMAN = ["—", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X"];

/** "−7 п. матеріалів" (manufacturing) / "+25% до шансу" (reverse engineering). */
export function useChannelEffect() {
  const { t } = useTranslation();
  return (channel: FacilityChannel, points: number) =>
    REVERSE_CHANNELS.includes(channel)
      ? t("facility.effectRate", { pct: fmt(points) })
      : t("facility.effectMaterial", { pts: fmt(points) });
}

const fmt = fmtBonus;

/** Short form for option labels: "−7 п." / "+25%". */
function useShortEffect() {
  const { t } = useTranslation();
  return (channel: FacilityChannel, points: number) =>
    REVERSE_CHANNELS.includes(channel) ? t("bonus.rate", { v: fmt(points) }) : t("bonus.material", { v: fmt(points) });
}

/** Where the player builds: structure, its modules and corp tech. Used by the calculator and the rating. */
export function FacilityCard({
  facilities,
  typicalPassRate = {},
}: {
  facilities: Facilities | undefined;
  /** Most common base success rate per reverse channel — for the "40% → 54%" example. */
  typicalPassRate?: Partial<Record<FacilityChannel, number>>;
}) {
  const { t, i18n } = useTranslation();
  const { setup, setBuilding, setLevel, setSetup } = useFacilityProfile();
  const effect = useChannelEffect();
  const short = useShortEffect();

  if (!facilities || facilities.buildings.length === 0) {
    return (
      <Card size="small" title={t("facility.title")}>
        <Text type="secondary">{t("facility.unavailable")}</Text>
      </Card>
    );
  }

  const name = (n: Record<string, string>) => facilityName(n, i18n.language);
  // "вироб. −3 п. · реверс +10%" (a building gives every channel of a kind the same base; show the range if not).
  const range = (vals: number[]) => {
    const lo = Math.min(...vals);
    const hi = Math.max(...vals);
    return lo === hi ? fmt(lo) : `${fmt(lo)}…${fmt(hi)}`;
  };
  const buildingBonus = (base: Partial<Record<FacilityChannel, number>>) => {
    const m = MANUFACTURE_CHANNELS.map((c) => base[c] ?? 0);
    const r = REVERSE_CHANNELS.map((c) => base[c] ?? 0);
    if (Math.max(...m, ...r) <= 0) return t("facility.noBonus");
    return t("facility.buildingOption", { m: range(m), r: range(r) });
  };
  const bonuses = facilityBonuses(facilities, setup);

  const upgradeRow = (u: FacilityUpgrade) => {
    const level = Math.min(setup.levels[u.key] ?? 0, u.values.length);
    const options = Array.from({ length: u.values.length + 1 }, (_, i) => ({
      label: (
        <BonusOption
          top={u.kind === "module" ? ROMAN[i] : String(i)}
          lines={i > 0 ? [short(u.channel, u.values[i - 1])] : []}
        />
      ),
      value: i,
    }));
    return (
      <div key={u.key}>
        <Text style={{ fontSize: 13 }}>{name(u.names)}</Text>{" "}
        <Text type="secondary" style={{ fontSize: 12 }}>
          · {t(`facility.channels.${u.channel}`)}
          {level > 0 && ` · ${effect(u.channel, u.values[level - 1])}`}
        </Text>
        <div style={{ overflowX: "auto" }}>
          <Segmented block size="small" options={options} value={level} onChange={(v) => setLevel(u.key, Number(v))} />
        </div>
      </div>
    );
  };

  // "Капітальні: матеріали −7 п. = Keepstar −3 + Capital Ship Parts Factory Module IV −4"
  // (+ for reverse: "напр. шанс 40% → 54%").
  const totalRow = (ch: FacilityChannel) => {
    const total = bonuses.get(ch) ?? 0;
    const parts = facilityBreakdown(facilities, setup, ch);
    const partLabel = (p: (typeof parts)[number]) => {
      const level =
        p.kind === "module"
          ? ` ${ROMAN[p.level]}`
          : p.kind === "corptech"
            ? ` (${t("skills.levelShort", { level: p.level })})`
            : "";
      return `${name(p.names)}${level} ${short(ch, p.points)}`;
    };
    const base = typicalPassRate[ch];
    const pct = (x: number) => fmt(x * 100);
    return (
      <div key={ch}>
        <Tag color={total > 0 ? "green" : undefined}>
          {t(`facility.channels.${ch}`)}: {total > 0 ? effect(ch, total) : "—"}
        </Tag>
        {parts.length > 0 && (
          <Text type="secondary" style={{ fontSize: 12 }}>
            = {parts.map(partLabel).join(" + ")}
          </Text>
        )}
        {total > 0 && base != null && REVERSE_CHANNELS.includes(ch) && (
          <div>
            <Text type="secondary" style={{ fontSize: 12 }}>
              {t("facility.rateExample", {
                from: pct(base),
                to: pct(boostedPassRate(base, total)),
                mult: fmt(1 + total / 100),
              })}
            </Text>
          </div>
        )}
      </div>
    );
  };

  const section = (title: string, channels: FacilityChannel[]) => {
    const list = facilities.upgrades.filter((u) => channels.includes(u.channel));
    const modules = list.filter((u) => u.kind === "module");
    const tech = list.filter((u) => u.kind === "corptech");
    return (
      <Card size="small" type="inner" title={title}>
        <Space direction="vertical" size={10} style={{ width: "100%" }}>
          {modules.length > 0 && <Text strong>{t("facility.modules")}</Text>}
          {modules.map(upgradeRow)}
          {tech.length > 0 && <Text strong>{t("facility.corptech")}</Text>}
          {tech.map(upgradeRow)}
          <Text strong>{t("facility.total")}</Text>
          {channels.map((ch) => totalRow(ch))}
        </Space>
      </Card>
    );
  };

  return (
    <Card
      size="small"
      title={t("facility.title")}
      extra={
        <Button size="small" type="link" onClick={() => setSetup(DEFAULT_FACILITY_SETUP)}>
          {t("facility.reset")}
        </Button>
      }
    >
      <Paragraph type="secondary" style={{ marginBottom: 12 }}>
        {t("facility.hint")}
      </Paragraph>
      <Space direction="vertical" size="middle" style={{ width: "100%" }}>
        <Space wrap>
          <Text>{t("facility.building")}</Text>
          <Select
            value={setup.building}
            onChange={setBuilding}
            style={{ minWidth: 320 }}
            popupMatchSelectWidth={false}
            options={facilities.buildings.map((b) => ({
              value: b.key,
              label: `${name(b.names)} — ${buildingBonus(b.base)}`,
            }))}
          />
        </Space>
        <Text type="secondary" style={{ fontSize: 12 }}>
          {t("facility.buildingHint")}
        </Text>
        <Row gutter={[12, 12]}>
          <Col xs={24} lg={14}>
            {section(t("facility.manufacturing"), MANUFACTURE_CHANNELS)}
          </Col>
          <Col xs={24} lg={10}>
            {section(t("facility.reverse"), REVERSE_CHANNELS)}
          </Col>
        </Row>
      </Space>
    </Card>
  );
}

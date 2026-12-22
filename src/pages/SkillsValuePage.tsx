import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  Alert,
  Button,
  Card,
  Col,
  Collapse,
  InputNumber,
  Progress,
  Row,
  Segmented,
  Space,
  Spin,
  Statistic,
  Switch,
  Table,
  Tag,
  Tooltip,
  Typography,
  theme,
} from "antd";
import { ReloadOutlined } from "@ant-design/icons";
import { useTranslation } from "react-i18next";
import type { GameData } from "../api/types";
import { loadGameData } from "../api/client";
import { loadBooksSnapshot, type BooksSnapshot } from "../api/orderbook";
import { loadSales } from "../api/sales";
import { loadSkillMeta, type SkillMeta } from "../api/skillMeta";
import { fetchPlexTicks } from "../api/plexTicks";
import type { Books } from "../domain/orderbook";
import type { SalesData } from "../domain/sales";
import type { SkillOption, SkillsValueInput, SkillsValueResult } from "../domain/skillsValue";
import { formatISK, formatQuantity } from "../domain/format";
import { formatISKShort } from "../domain/shortNumber";
import { useFacilityData } from "../store/facilityProfile";
import { usePickedBooks } from "../store/liveBooks";
import { useCorpBooks } from "../store/corpStock";
import { useManualPrices } from "../store/manualPrices";
import { usePrices } from "../store/usePrices";
import { useSaleFees } from "../store/saleFees";
import { useSkillProfile } from "../store/skillProfile";
import { useProductionLines, MAX_PRODUCTION_LINES } from "../store/productionLines";
import { useReverseLines } from "../store/reverseLines";
import { loadSellBasis } from "../store/useCalculator";
import { useSkillsValue } from "../store/useSkillsValue";
import { ProfileField } from "../components/ProfileControl";
import { ValueBars } from "../components/ValueBars";
import { skillsValueView } from "./skillsValueState";

const { Title, Paragraph, Text } = Typography;
const NO_BOOKS: Books = new Map();
const NO_OVERRIDES = new Map<number, number>();
const DAY_MS = 86_400_000;

const isk = (v: number) => `${formatISKShort(v)} ISK`;
const sign = (v: number) => (v > 0 ? `+${formatISKShort(v)}` : formatISKShort(v));

function optionLabel(o: SkillOption): string {
  return o.families[0];
}

export function SkillsValuePage() {
  const { t, i18n } = useTranslation();
  const { token } = theme.useToken();
  const [rawData, setRawData] = useState<GameData | null>(null);
  const data = useFacilityData(rawData);
  const [ciSnapshot, setSnapshot] = useState<BooksSnapshot | null>(null);
  const { snapshot: picked } = usePickedBooks(ciSnapshot);
  const corpBooks = useCorpBooks(picked?.books ?? NO_BOOKS, data);
  const [sales, setSales] = useState<SalesData | null>(null);
  const [meta, setMeta] = useState<SkillMeta | null>(null);
  const [plexPrice, setPlexPrice] = useState<number | null | undefined>(undefined);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const { manual } = useManualPrices();
  const { priceOverrides: stored } = usePrices();
  const priceOverrides = manual ? stored : NO_OVERRIDES;
  const overridesKey = JSON.stringify([...priceOverrides].sort((a, b) => a[0] - b[0]));
  const { feeFraction } = useSaleFees();
  const { levels, levelsKey, isSet } = useSkillProfile();
  const [lines, setLines] = useProductionLines();
  const [revLines, setRevLines] = useReverseLines();
  const [sellBasis] = useState(loadSellBasis);
  const [tab, setTab] = useState<"single" | "kit">("single");
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    let active = true;
    setLoadError(null);
    Promise.all([loadGameData(reloadKey > 0), loadBooksSnapshot(), loadSales()])
      .then(([d, snap, sold]) => {
        if (!active) return;
        setRawData(d);
        setSnapshot(snap);
        setSales(sold);
        loadSkillMeta(d.skillByName).then((m) => active && setMeta(m));
      })
      .catch((e: unknown) => active && setLoadError(e instanceof Error ? e.message : String(e)));
    fetchPlexTicks(Date.now() - 3 * DAY_MS)
      .then((ticks) => active && setPlexPrice([...ticks].reverse().find((k) => k.ask != null)?.ask ?? null))
      .catch(() => active && setPlexPrice(null));
    return () => {
      active = false;
    };
  }, [reloadKey]);

  const input = useMemo<SkillsValueInput | null>(
    () =>
      data && picked && meta && plexPrice !== undefined
        ? {
            data,
            books: corpBooks,
            priceOverrides,
            sales,
            levels,
            saleFee: feeFraction,
            sellBasis,
            manLines: lines,
            revLines,
            meta,
            asOf: Date.parse(picked.fetchedAt) || Date.now(),
            plexPrice,
          }
        : null,
    // priceOverrides / levels are tracked by content
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data, picked, corpBooks, overridesKey, sales, levelsKey, feeFraction, sellBasis, lines, revLines, meta, plexPrice],
  );
  const { result, progress, error, run } = useSkillsValue(input);
  const view = skillsValueView({
    loadError,
    workerError: error,
    loaded: rawData != null,
    hasBooks: picked != null,
    hasResult: result != null,
  });

  const fmtDate = (ms: number) => new Date(ms).toLocaleDateString(i18n.language, { day: "numeric", month: "short" });

  return (
    <Space direction="vertical" size="large" style={{ width: "100%" }}>
      <div>
        <Title level={3} style={{ marginTop: 0 }}>
          {t("skillsValue.title")}
        </Title>
        <Paragraph type="secondary" style={{ maxWidth: 900 }}>
          {t("skillsValue.intro")}
        </Paragraph>
      </div>
      {!isSet && (
        <Alert
          type="warning"
          showIcon
          message={t("skillsValue.profileWarning")}
          action={<Link to="/skills">{t("skillsValue.openSkills")}</Link>}
        />
      )}
      {view === "loadError" && (
        <Alert
          type="error"
          showIcon
          message={t("skillsValue.error", { message: loadError })}
          action={<Button onClick={() => setReloadKey((k) => k + 1)}>{t("skillsValue.recalc")}</Button>}
        />
      )}
      {view === "noBooks" && <Alert type="warning" showIcon message={t("skillsValue.noBooks")} />}
      {error && (
        <Alert
          type="error"
          showIcon
          message={t("skillsValue.error", { message: error })}
          action={<Button onClick={run}>{t("skillsValue.recalc")}</Button>}
        />
      )}

      <Space wrap size="middle" align="center">
        <ProfileField kind="skills" />
        <Space>
          <Text>{t("skillsValue.manLines")}</Text>
          <InputNumber min={1} max={MAX_PRODUCTION_LINES} value={lines} onChange={(v) => v != null && setLines(v)} />
        </Space>
        <Space>
          <Text>{t("skillsValue.revLines")}</Text>
          <InputNumber
            min={1}
            max={MAX_PRODUCTION_LINES}
            value={revLines}
            onChange={(v) => v != null && setRevLines(v)}
          />
        </Space>
        <Button icon={<ReloadOutlined />} onClick={run} disabled={!input || !!progress}>
          {t("skillsValue.recalc")}
        </Button>
        {progress && (
          <Space>
            <Progress
              type="circle"
              size={28}
              percent={Math.round((progress.done / Math.max(1, progress.total)) * 100)}
              showInfo={false}
            />
            <Text type="secondary">{t("skillsValue.computing", progress)}</Text>
          </Space>
        )}
      </Space>

      {sales && result && (
        <Text type="secondary">
          {t("skillsValue.dataLine", {
            from: fmtDate(sales.startedAt),
            to: fmtDate(sales.updatedAt),
            items: result.soldItems,
            fee: `${Math.round(feeFraction * 1000) / 10}%`,
            basis: t(sellBasis === "real" ? "skillsValue.basisReal" : "skillsValue.basisAsk"),
          })}{" "}
          {t("skillsValue.allDemand")}
        </Text>
      )}

      {view === "loading" && <Spin />}
      {result && (
        // Dimmed while recomputing: the numbers are still for the previous profile / inputs.
        <div style={{ opacity: progress ? 0.45 : 1 }}>
          <Results
            result={result}
            lines={lines}
            revLines={revLines}
            tab={tab}
            setTab={setTab}
            showAll={showAll}
            setShowAll={setShowAll}
            colors={{ a: token.colorPrimary, b: token.colorWarning }}
          />
        </div>
      )}

      <Collapse
        items={[
          {
            key: "m",
            label: t("skillsValue.method.title"),
            children: (["p1", "p2", "p3", "p4"] as const).map((p) => (
              <Paragraph key={p}>{t(`skillsValue.method.${p}`)}</Paragraph>
            )),
          },
        ]}
      />
    </Space>
  );
}

function Results(props: {
  result: SkillsValueResult;
  lines: number;
  revLines: number;
  tab: "single" | "kit";
  setTab: (v: "single" | "kit") => void;
  showAll: boolean;
  setShowAll: (v: boolean) => void;
  colors: { a: string; b: string };
}) {
  const { t } = useTranslation();
  const { result, lines, revLines, tab, setTab, showAll, setShowAll, colors } = props;
  const { baseline, omegaIsk } = result;
  const month = baseline.perDay * 30;

  const options = useMemo(
    () =>
      result.options
        .filter((o) => o.kind === tab && (showAll || o.gain.perDay > 0 || o.lines.m + o.lines.r > 0))
        .sort((a, b) => b.gain.perDay - a.gain.perDay),
    [result, tab, showAll],
  );
  // Same family/kit at the previous target, for the step rows.
  const prevOf = useMemo(() => {
    const byKey = new Map(result.options.map((o) => [o.key, o]));
    return (o: SkillOption) => {
      const i = ["553", "554", "555"].indexOf(o.target);
      return i > 0 ? byKey.get(o.key.replace(/:\d{3}$/, `:${["553", "554", "555"][i - 1]}`)) : undefined;
    };
  }, [result]);

  const covers = (o: SkillOption) => omegaIsk != null && month < omegaIsk && o.plan.perDay * 30 >= omegaIsk;
  const perSp = (o: SkillOption) => (o.sp && o.sp > 0 ? (o.gain.perDay / o.sp) * 100_000 : null);

  return (
    <Space direction="vertical" size="large" style={{ width: "100%" }}>
      <Card title={t("skillsValue.current")} size="small">
        <Row gutter={[24, 16]}>
          <Col xs={12} md={6}>
            <Statistic title={t("skillsValue.perDay")} value={isk(baseline.perDay)} />
          </Col>
          <Col xs={12} md={6}>
            <Statistic title={t("skillsValue.perMonth")} value={isk(month)} />
            {omegaIsk != null && (
              <Text type={month >= omegaIsk ? "success" : "secondary"}>
                {t("skillsValue.omega")}: {isk(omegaIsk)} ·{" "}
                {t(month >= omegaIsk ? "skillsValue.omegaCovered" : "skillsValue.omegaNot")}
              </Text>
            )}
          </Col>
          <Col xs={12} md={6}>
            <Tooltip title={t("skillsValue.capitalHint")}>
              <Statistic title={t("skillsValue.capital")} value={isk(baseline.capital)} />
            </Tooltip>
          </Col>
          <Col xs={12} md={6}>
            <Statistic
              title={t("skillsValue.linesUsed")}
              value={t("skillsValue.linesUsedValue", {
                m: baseline.usedM.toFixed(1),
                M: lines,
                r: baseline.usedR.toFixed(1),
                R: revLines,
              })}
              valueStyle={{ fontSize: 16 }}
            />
          </Col>
        </Row>
      </Card>

      <Segmented
        value={tab}
        onChange={(v) => setTab(v as "single" | "kit")}
        options={[
          { value: "single", label: t("skillsValue.tabSingle") },
          { value: "kit", label: t("skillsValue.tabKits") },
        ]}
      />

      <Card title={t("skillsValue.chartTitle")} size="small">
        {options.length === 0 ? (
          <Text type="secondary">{t("skillsValue.noOptions")}</Text>
        ) : (
          <ValueBars
            rows={options.slice(0, 15).map((o) => {
              const alone = o.kind === "kit" ? o.gain.perDay - Math.max(0, o.synergy ?? 0) : o.gain.perDay;
              return {
                key: o.key,
                label: `${optionLabel(o)} → ${o.target}`,
                segments: [
                  { value: alone, color: colors.a, tip: `${t("skillsValue.segAlone")}: ${sign(alone)} ISK` },
                  ...(o.kind === "kit" && (o.synergy ?? 0) > 0
                    ? [
                        {
                          value: o.synergy!,
                          color: colors.b,
                          tip: `${t("skillsValue.segSynergy")}: ${sign(o.synergy!)} ISK`,
                        },
                      ]
                    : []),
                ],
                valueText: sign(o.gain.perDay),
              };
            })}
          />
        )}
      </Card>

      <Space>
        <Switch checked={showAll} onChange={setShowAll} size="small" />
        <Text>{t("skillsValue.showAll")}</Text>
      </Space>

      <Table<SkillOption>
        size="small"
        rowKey="key"
        dataSource={options}
        pagination={{ pageSize: 30, hideOnSinglePage: true }}
        scroll={{ x: "max-content" }}
        expandable={{
          expandedRowRender: (o) => <OptionDetails o={o} prev={prevOf(o)} />,
        }}
        columns={[
          {
            title: t("skillsValue.col.skill"),
            key: "skill",
            render: (_, o) => (
              <Space direction="vertical" size={0}>
                <Text strong>{o.families[0]}</Text>
                {o.kind === "kit" && (
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    {t("skillsValue.kitReverse", { list: o.families.slice(1).join(", ") })}
                  </Text>
                )}
              </Space>
            ),
          },
          { title: t("skillsValue.col.now"), dataIndex: "from" },
          { title: t("skillsValue.col.target"), dataIndex: "target" },
          {
            title: t("skillsValue.col.gain"),
            key: "gain",
            align: "right",
            sorter: (a, b) => a.gain.perDay - b.gain.perDay,
            defaultSortOrder: "descend",
            render: (_, o) => <Text strong>{sign(o.gain.perDay)}</Text>,
          },
          {
            title: t("skillsValue.col.gainMonth"),
            key: "month",
            align: "right",
            render: (_, o) => sign(o.gain.perDay * 30),
          },
          {
            title: t("skillsValue.col.sp"),
            key: "sp",
            align: "right",
            sorter: (a, b) => (a.sp ?? Infinity) - (b.sp ?? Infinity),
            render: (_, o) => (o.sp == null ? "—" : formatQuantity(o.sp)),
          },
          {
            title: t("skillsValue.col.perSp"),
            key: "perSp",
            align: "right",
            sorter: (a, b) => (perSp(a) ?? -Infinity) - (perSp(b) ?? -Infinity),
            render: (_, o) => {
              const v = perSp(o);
              return v == null ? "—" : sign(v);
            },
          },
          {
            title: t("skillsValue.col.capital"),
            key: "capital",
            align: "right",
            render: (_, o) => sign(o.gain.capital),
          },
          {
            title: t("skillsValue.col.lines"),
            key: "lines",
            render: (_, o) => (o.lines.m + o.lines.r > 0 ? t("skillsValue.linesValue", o.lines) : "—"),
          },
          {
            title: t("skillsValue.col.omega"),
            key: "omega",
            render: (_, o) => (covers(o) ? <Tag color="success">{t("skillsValue.omegaCovered")}</Tag> : null),
          },
        ]}
      />
    </Space>
  );
}

function OptionDetails({ o, prev }: { o: SkillOption; prev?: SkillOption }) {
  const { t } = useTranslation();
  return (
    <Space direction="vertical" style={{ width: "100%" }}>
      {prev && (
        <Text>
          {t("skillsValue.steps")}:{" "}
          {t("skillsValue.stepRow", {
            from: prev.target,
            to: o.target,
            gain: formatISKShort(o.gain.perDay - prev.gain.perDay),
            sp: o.sp != null && prev.sp != null ? formatQuantity(o.sp - prev.sp) : "—",
          })}
        </Text>
      )}
      <Space wrap size="large">
        <Text type="secondary">
          {t("skillsValue.metrics.unlimited")}: <Text>{sign(o.gain.perDayUnlimited)}</Text>
        </Text>
        <Text type="secondary">
          {t("skillsValue.metrics.continuous")}: <Text>{sign(o.gain.continuousBest)}</Text>
        </Text>
        <Text type="secondary">
          {t("skillsValue.metrics.iskh")}: <Text>{sign(o.gain.iskPerHourBest)}</Text>
        </Text>
        {o.unitGainBest && (
          <Text type="secondary">
            {t("skillsValue.metrics.unit")}: <Text>{sign(o.unitGainBest.delta)}</Text>
          </Text>
        )}
        {o.synergy != null && (
          <Text type="secondary">
            {t("skillsValue.metrics.synergy")}: <Text>{sign(o.synergy)}</Text>
          </Text>
        )}
      </Space>
      {o.top.length > 0 && (
        <Table
          size="small"
          rowKey="itemId"
          pagination={false}
          scroll={{ x: "max-content" }}
          dataSource={o.top}
          columns={[
            { title: t("skillsValue.top.item"), dataIndex: "name" },
            {
              title: t("skillsValue.top.before"),
              key: "before",
              align: "right",
              render: (_, r) => (r.profitBefore == null ? "—" : formatISK(r.profitBefore)),
            },
            {
              title: t("skillsValue.top.after"),
              key: "after",
              align: "right",
              render: (_, r) => formatISK(r.profitAfter),
            },
            {
              title: t("skillsValue.top.demand"),
              key: "demand",
              align: "right",
              render: (_, r) => r.demand.toFixed(2),
            },
            { title: t("skillsValue.top.gain"), key: "gain", align: "right", render: (_, r) => sign(r.gainPerDay) },
          ]}
        />
      )}
    </Space>
  );
}

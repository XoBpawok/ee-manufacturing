import { useEffect, useMemo, useState } from "react";
import dayjs from "dayjs";
import {
  Alert,
  Card,
  Col,
  DatePicker,
  Grid,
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
} from "antd";
import { useTranslation } from "react-i18next";
import type { ColumnsType } from "antd/es/table";
import { loadPlexHistory, type PlexHistory } from "../api/plexHistory";
import { fetchPlexTicks } from "../api/plexTicks";
import type { PlexTick } from "../domain/plexTypes";
import {
  bands,
  changes,
  dailyFromTicks,
  periodRange,
  signal,
  sma,
  spliceDaily,
  trend,
  type Period,
  type PeriodPreset,
} from "../domain/plexSeries";
import { byDayOfMonth, byMonth, byWeekday } from "../domain/plexSeasonality";
import { backtestAll, breakEven, breakEvenDown, verdict, type Base, type BacktestResult } from "../domain/plexBacktest";
import { DEFAULT_SALE_FEES, saleFeeFraction } from "../domain/fees";
import { formatISK, formatQuantity, formatSalesPerDay } from "../domain/format";
import { useSaleFees } from "../store/saleFees";
import { PlexTrendChart, ORANGE } from "../components/charts/PlexTrendChart";
import { DeviationBars } from "../components/charts/DeviationBars";
import { GREEN, MAGENTA } from "../components/charts/chartKit";

const { Text, Paragraph } = Typography;
const DAY = 86_400_000;
const PRESETS: PeriodPreset[] = ["m3", "m6", "y1", "y3", "all"];
/**
 * The server's first year (Aug 2020 → Aug 2021) was price discovery from ~10K ISK to millions: it is left out of
 * the month seasonality and the backtest (it would make "buy and hold" +70 000%).
 */
const LAUNCH_SKIP_MS = 365 * DAY;

const pct = (v: number, digits = 1) => `${v > 0 ? "+" : ""}${(v * 100).toFixed(digits)}%`;

function ChangeValue({ v }: { v: number | null }) {
  if (v == null) return <Text type="secondary">—</Text>;
  return <Text type={v < 0 ? "success" : v > 0 ? "danger" : undefined}>{pct(v)}</Text>;
}

export function PlexPage() {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;
  const { fees, feeFraction } = useSaleFees();
  const fee = fees.enabled ? feeFraction : saleFeeFraction({ ...DEFAULT_SALE_FEES, enabled: true });
  const [history, setHistory] = useState<PlexHistory | null>(null);
  const [ticks, setTicks] = useState<PlexTick[] | null>(null);
  const [log, setLog] = useState(false);
  /** What the backtest starts holding: ISK (bet on a rise) or PLEX (bet on a fall). */
  const [base, setBase] = useState<Base>("isk");
  /** One analysed period for the trend, the month seasonality and the backtest ("Зараз" stays current). */
  const [period, setPeriod] = useState<Period>({ preset: "y3" });
  const screens = Grid.useBreakpoint();
  const wide = screens.md !== false; // before the first measurement: desktop

  useEffect(() => {
    void loadPlexHistory().then(setHistory);
    void fetchPlexTicks().then(setTicks);
  }, []);

  const data = useMemo(() => {
    if (!history || !ticks) return null;
    const weekly = history.weekly;
    const settled = weekly.length ? weekly.filter((w) => w.t >= weekly[0].t + LAUNCH_SKIP_MS) : [];
    const daily = dailyFromTicks(ticks);
    const { series, seam } = spliceDaily(weekly, daily);
    const prices = series.map((p) => p.price);
    const now = Date.now();
    const weekAgo = now - 7 * DAY;
    const recent = ticks.filter((k) => k.at >= weekAgo && k.sold != null);
    const coveredDays = recent.length / 24;
    const lastTick = [...ticks].reverse().find((k) => k.ask != null) ?? null;
    return {
      weekly,
      settled,
      series,
      seam,
      lastTick,
      last: series[series.length - 1] ?? null,
      changes: changes(ticks, now),
      soldPerDay: coveredDays >= 1 ? recent.reduce((s, k) => s + k.sold!, 0) / coveredDays : null,
      probablePerDay: coveredDays >= 1 ? recent.reduce((s, k) => s + (k.probable ?? 0), 0) / coveredDays : null,
      signal: signal(series),
      sma: { s4: sma(prices, 28), s13: sma(prices, 91), s26: sma(prices, 182) },
      band: bands(prices, 91, 2),
      dom: byDayOfMonth(ticks),
      wd: byWeekday(ticks),
    };
  }, [history, ticks]);

  const range = useMemo(() => {
    if (!data || !data.series.length) return { from: 0, to: 0 };
    return periodRange(period, data.series[0].t, data.series[data.series.length - 1].t);
  }, [data, period]);
  /** Weekly points after the launch year inside the period: month seasonality and backtest. */
  const tested = useMemo(
    () => (data ? data.settled.filter((w) => w.t >= range.from && w.t <= range.to) : []),
    [data, range],
  );
  const months = useMemo(() => byMonth(tested), [tested]);
  const results = useMemo(() => (tested.length >= 2 ? backtestAll(tested, fee, base) : []), [tested, fee, base]);

  if (!data) {
    return (
      <div style={{ textAlign: "center", padding: 48 }}>
        <Spin tip={t("plex.loading")}>
          <div style={{ height: 40 }} />
        </Spin>
      </div>
    );
  }

  const date = (ms: number) =>
    new Date(ms).toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric" });
  const { from, to } = range;
  const tr = trend(
    data.series.filter((p) => p.t <= to),
    from,
  );
  const launchEnd = data.weekly.length ? data.weekly[0].t + LAUNCH_SKIP_MS : null;
  const sig = data.signal;
  const lt = data.lastTick;
  const fill = (depth: string) => lt?.fill?.[depth] ?? null;
  const be = base === "isk" ? breakEven(fee) : breakEvenDown(fee);
  /** Strategy texts: the PLEX holder has its own for those that read differently. */
  const sk = (group: "strategy" | "strategyHint", s: string) =>
    base === "plex" && i18n.exists(`plex.${group}Plex.${s}`) ? `plex.${group}Plex.${s}` : `plex.${group}.${s}`;

  const name = (s: BacktestResult["strategy"]) => t(sk("strategy", s));
  const columns: ColumnsType<BacktestResult> = [
    {
      title: t("plex.backtest.strategy"),
      dataIndex: "strategy",
      render: (s: BacktestResult["strategy"]) => (
        <Tooltip title={t(sk("strategyHint", s))}>
          <span style={{ borderBottom: "1px dotted" }}>{name(s)}</span>
        </Tooltip>
      ),
    },
    {
      title: t("plex.backtest.resultIn", { cur: base === "isk" ? "ISK" : "PLEX" }),
      dataIndex: "finalMultiple",
      align: "right",
      render: (v: number) => <Text type={v > 1 ? "success" : v < 1 ? "danger" : undefined}>{pct(v - 1)}</Text>,
    },
    {
      title: t("plex.backtest.trades"),
      dataIndex: "trades",
      align: "right",
      render: (v: number, r) => (r.openAtEnd ? <Tooltip title={t("plex.backtest.openAtEnd")}>{v}*</Tooltip> : v),
    },
    {
      title: t("plex.backtest.winRate"),
      dataIndex: "winRate",
      align: "right",
      render: (v: number | null) => (v == null ? "—" : `${Math.round(v * 100)}%`),
    },
    {
      title: t("plex.backtest.drawdown"),
      dataIndex: "maxDrawdown",
      align: "right",
      render: (v: number) => (v > 0 ? `−${(v * 100).toFixed(0)}%` : "0%"),
    },
  ];
  const v = verdict(results);
  const best = v.best;
  const vars = {
    best: best ? name(best.strategy) : "",
    result: best ? pct(best.finalMultiple - 1) : "",
    trades: best?.trades ?? 0,
    hold: v.hold ? pct(v.hold.finalMultiple - 1) : "",
  };
  const verdictText = results.length ? t(`plex.${base === "isk" ? "verdict" : "verdictPlex"}.${v.kind}`, vars) : null;

  const monthName = (k: number) => new Date(Date.UTC(2024, k, 1)).toLocaleDateString(locale, { month: "short" });
  const weekdayName = (k: number) =>
    new Date(Date.UTC(2024, 0, 1 + k)).toLocaleDateString(locale, { weekday: "short" }); // 2024-01-01 is a Monday

  return (
    <Space direction="vertical" size="middle" style={{ width: "100%" }}>
      <div>
        <Typography.Title level={3} style={{ marginBottom: 4 }}>
          {t("plex.title")}
        </Typography.Title>
        <Text type="secondary">{t("plex.description")}</Text>
      </div>

      <Card size="small">
        <Space wrap align="center">
          <Text strong>{t("plex.period.label")}</Text>
          <Segmented
            value={period.preset}
            onChange={(v) => setPeriod(v === "custom" ? { preset: "custom", from, to } : { preset: v as PeriodPreset })}
            options={[...PRESETS, "custom" as const].map((k) => ({ value: k, label: t(`plex.period.${k}`) }))}
          />
          <DatePicker.RangePicker
            allowClear={false}
            value={[dayjs(from), dayjs(to)]}
            disabledDate={(d) =>
              !data.series.length ||
              d.valueOf() < data.series[0].t - DAY ||
              d.valueOf() > data.series[data.series.length - 1].t + DAY
            }
            onChange={(v) => {
              if (v?.[0] && v[1])
                setPeriod({ preset: "custom", from: v[0].startOf("day").valueOf(), to: v[1].endOf("day").valueOf() });
            }}
          />
        </Space>
        {launchEnd != null && from < launchEnd && (
          <div style={{ marginTop: 8 }}>
            <Text type="secondary">{t("plex.period.launchNote", { date: date(launchEnd) })}</Text>
          </div>
        )}
      </Card>

      <Card title={t("plex.now.title")} size="small">
        {!lt && data.last && (
          <Alert
            type="info"
            showIcon
            style={{ marginBottom: 12 }}
            message={t("plex.now.fromWeekly", { date: date(data.last.t) })}
          />
        )}
        <Row gutter={[16, 16]}>
          <Col xs={12} md={6}>
            <Statistic
              title={t("plex.now.ask")}
              value={lt?.ask ?? data.last?.price ?? 0}
              formatter={(v) => formatISK(Number(v))}
            />
            {lt && <Text type="secondary">{date(lt.at)}</Text>}
          </Col>
          <Col xs={12} md={6}>
            <Statistic
              title={t("plex.now.fill", { n: formatQuantity(1000) })}
              value={fill("1000") ?? "—"}
              formatter={(v) => (typeof v === "number" ? formatISK(v) : "—")}
            />
            <Text type="secondary">
              {t("plex.now.fill", { n: formatQuantity(10000) })}:{" "}
              {fill("10000") != null ? formatISK(fill("10000")!) : "—"}
            </Text>
          </Col>
          <Col xs={12} md={6}>
            <div style={{ color: "rgba(0,0,0,0.45)", marginBottom: 4 }}>{t("plex.now.changes")}</div>
            <Space size="middle" wrap>
              <span>
                24 {t("plex.h")}: <ChangeValue v={data.changes.h24} />
              </span>
              <span>
                7 {t("plex.d")}: <ChangeValue v={data.changes.d7} />
              </span>
              <span>
                30 {t("plex.d")}: <ChangeValue v={data.changes.d30} />
              </span>
            </Space>
          </Col>
          <Col xs={12} md={6}>
            <div style={{ color: "rgba(0,0,0,0.45)", marginBottom: 4 }}>{t("plex.now.market")}</div>
            <div>
              {lt?.units != null
                ? t("plex.now.supply", { units: formatQuantity(lt.units), orders: lt.orders ?? "—" })
                : "—"}
            </div>
            <div>
              {data.soldPerDay != null
                ? t("plex.now.sold", { n: formatSalesPerDay(data.soldPerDay) })
                : t("plex.now.soldNoData")}
            </div>
            {data.probablePerDay != null && data.probablePerDay > 0 && (
              <Text type="secondary">{t("plex.now.probable", { n: formatSalesPerDay(data.probablePerDay) })}</Text>
            )}
          </Col>
        </Row>
        <div style={{ marginTop: 16 }}>
          {sig ? (
            <Space wrap>
              <Tag color={sig.level === "cheap" ? "green" : sig.level === "expensive" ? "red" : "default"}>
                {t(`plex.signal.${sig.level}`)}
              </Tag>
              <Text>
                {t(sig.z < 0 ? "plex.signal.below" : "plex.signal.above", {
                  z: Math.abs(sig.z).toFixed(1),
                  mean: formatISK(sig.mean),
                })}
              </Text>
            </Space>
          ) : (
            <Text type="secondary">{t("plex.signal.noData")}</Text>
          )}
        </div>
      </Card>

      <Card
        title={t("plex.trend.title")}
        size="small"
        extra={
          <Space size={4}>
            <Switch size="small" checked={log} onChange={setLog} />
            <Text>{t("plex.trend.log")}</Text>
          </Space>
        }
      >
        {data.series.length < 2 ? (
          <Text type="secondary">{t("plex.noHistory")}</Text>
        ) : (
          <>
            <PlexTrendChart
              series={data.series}
              seam={data.seam}
              lines={[
                { key: "s4", label: t("plex.trend.sma", { n: 4 }), values: data.sma.s4, color: ORANGE },
                {
                  key: "s13",
                  label: t("plex.trend.sma", { n: 13 }),
                  values: data.sma.s13,
                  color: MAGENTA,
                  dash: "5 4",
                },
                {
                  key: "s26",
                  label: t("plex.trend.sma", { n: 26 }),
                  values: data.sma.s26,
                  color: GREEN,
                  dash: "8 3 2 3",
                },
              ]}
              band={data.band}
              trendLine={tr?.line ?? null}
              width={wide ? 1000 : 600}
              from={from}
              to={to}
              onSelect={(a, b) => setPeriod({ preset: "custom", from: a, to: b })}
              log={log}
              locale={locale}
              labels={{
                price: t("plex.trend.price"),
                ours: t("plex.trend.ours"),
                band: t("plex.trend.band"),
                trend: t("plex.trend.trendLine"),
              }}
            />
            <Text type="secondary" style={{ fontSize: 12 }}>
              {t("plex.trend.brushHint")}
            </Text>
            {tr && (
              <Paragraph style={{ marginTop: 8, marginBottom: 0 }}>
                {t("plex.trend.slope", { slope: pct(tr.slopePerMonth) })}
              </Paragraph>
            )}
            <Text type="secondary" style={{ fontSize: 12 }}>
              {data.weekly.length > 0 && t("plex.trend.note", { date: date(data.weekly[data.weekly.length - 1].t) })}
            </Text>
          </>
        )}
      </Card>

      <Card title={t("plex.season.title")} size="small">
        <Paragraph type="secondary">{t("plex.season.description")}</Paragraph>
        <Text strong>{t("plex.season.months")}</Text>
        {data.settled.length ? (
          <DeviationBars
            buckets={months}
            width={wide ? 1000 : 400}
            label={monthName}
            samples={(n) => t("plex.season.years", { n })}
            noData={t("plex.thin")}
          />
        ) : (
          <div>
            <Text type="secondary">{t("plex.noHistory")}</Text>
          </div>
        )}
        <Row gutter={[24, 16]} style={{ marginTop: 16 }}>
          <Col xs={24} md={14}>
            <Text strong>{t("plex.season.dayOfMonth")}</Text>
            {data.dom.ready ? (
              <DeviationBars
                buckets={data.dom.buckets}
                width={wide ? 700 : 400}
                label={(k) => String(k + 1)}
                labelEvery={5}
                samples={(n) => t("plex.season.days", { n })}
                noData={t("plex.thin")}
              />
            ) : (
              <div>
                <Text type="secondary">
                  {data.dom.readyAt ? t("plex.thinUntil", { date: date(data.dom.readyAt) }) : t("plex.season.noTicks")}
                </Text>
              </div>
            )}
          </Col>
          <Col xs={24} md={10}>
            <Text strong>{t("plex.season.weekday")}</Text>
            {data.wd.ready ? (
              <DeviationBars
                buckets={data.wd.buckets}
                width={400}
                label={weekdayName}
                samples={(n) => t("plex.season.days", { n })}
                noData={t("plex.thin")}
              />
            ) : (
              <div>
                <Text type="secondary">
                  {data.wd.readyAt ? t("plex.thinUntil", { date: date(data.wd.readyAt) }) : t("plex.season.noTicks")}
                </Text>
              </div>
            )}
          </Col>
        </Row>
      </Card>

      <Card
        title={t("plex.backtest.title")}
        size="small"
        extra={
          <Space size={8}>
            <Text>{t("plex.backtest.base")}</Text>
            <Segmented
              size="small"
              value={base}
              onChange={(x) => setBase(x as Base)}
              options={[
                { value: "isk", label: "ISK" },
                { value: "plex", label: "PLEX" },
              ]}
            />
          </Space>
        }
      >
        <Paragraph>
          {t(base === "isk" ? "plex.backtest.breakEven" : "plex.backtest.breakEvenDown", {
            fee: (fee * 100).toFixed(1),
            be: (be * 100).toFixed(1),
          })}
          {!fees.enabled && <Text type="secondary"> {t("plex.backtest.defaultFees")}</Text>}
        </Paragraph>
        {tested.length < 2 ? (
          <Text type="secondary">{t("plex.noHistory")}</Text>
        ) : (
          <>
            {verdictText && (
              <Alert
                type={v.kind === "best" && best && best.trades >= 3 ? "success" : "warning"}
                showIcon
                message={verdictText}
                description={
                  v.kind === "best" && best && best.trades < 3
                    ? t("plex.backtest.fewTrades", { n: best.trades })
                    : undefined
                }
                style={{ marginBottom: 12 }}
              />
            )}
            <Table
              rowKey="strategy"
              size="small"
              pagination={false}
              columns={columns}
              dataSource={results}
              scroll={{ x: "max-content" }}
            />
            <Paragraph type="secondary" style={{ fontSize: 12, marginTop: 8, marginBottom: 0 }}>
              {t("plex.backtest.footnote", {
                cur: base === "isk" ? "ISK" : "PLEX",
                from: date(tested[0].t),
                to: date(tested[tested.length - 1].t),
              })}
            </Paragraph>
          </>
        )}
      </Card>
    </Space>
  );
}

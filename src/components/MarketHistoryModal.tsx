import { useEffect, useMemo, useState } from "react";
import { Alert, Modal, Segmented, Space, Spin, Table, Tag, Typography } from "antd";
import { useTranslation } from "react-i18next";
import { loadMarketHistory, loadSales, type MarketHistory } from "../api/sales";
import { askSteps, dailyUnits, rollingVwap, weekSlots } from "../domain/marketHistory";
import { probableUnits, realSellPrice, soldUnits, type SaleDeal, type SalesData } from "../domain/sales";
import { formatISK, formatISKExact, formatQuantity } from "../domain/format";
import { PriceHistoryChart } from "./charts/PriceHistoryChart";
import { DailyUnitsChart } from "./charts/DailyUnitsChart";
import { WeekSlotsHeatmap } from "./charts/WeekSlotsHeatmap";
import { BLUE, GREEN, GREEN_LIGHT, LegendItem, MAGENTA } from "./charts/chartKit";

const { Text } = Typography;
const DAY = 86_400_000;
/** The weekly heatmap needs two weeks of history to mean anything. */
const HEATMAP_MIN_DAYS = 14;

export interface MarketHistoryTarget {
  itemId: number;
  name: string;
  /** Cheapest sell order now. */
  currentSell?: number | null;
}

type Row = SaleDeal & { key: number };
type State = { status: "loading" } | { status: "missing" } | { status: "ok"; history: MarketHistory };

/** Monday-first short weekday names in the UI language. */
function weekdayNames(locale: string): string[] {
  const monday = Date.UTC(2026, 10, 30, 12);
  return Array.from({ length: 7 }, (_, i) =>
    new Date(monday + i * DAY).toLocaleDateString(locale, { weekday: "short", timeZone: "UTC" }),
  );
}

/**
 * An item's market card: cheapest order over time, every tracked deal, units per day and
 * (after two weeks of history) when in the week it sells. Data: public/data/market/{id}.json.
 */
export function MarketHistoryModal({ target, onClose }: { target: MarketHistoryTarget | null; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const [state, setState] = useState<State>({ status: "loading" });
  const [sales, setSales] = useState<SalesData | null>(null);
  const [rangeDays, setRangeDays] = useState<7 | 30>(7);
  const itemId = target?.itemId;

  useEffect(() => {
    if (itemId == null) return;
    let alive = true;
    setState({ status: "loading" });
    void Promise.all([loadMarketHistory(itemId), loadSales()]).then(([history, s]) => {
      if (!alive) return;
      setSales(s);
      setState(history ? { status: "ok", history } : { status: "missing" });
    });
    return () => {
      alive = false;
    };
  }, [itemId]);

  const locale = i18n.language;
  const tz = new Date().getTimezoneOffset();
  const view = useMemo(() => {
    if (state.status !== "ok") return null;
    const h = state.history;
    const to = h.updatedAt;
    const from = to - rangeDays * DAY;
    const deals = h.deals.filter((d) => d.at > from);
    const vwapAt = Array.from({ length: 61 }, (_, i) => from + ((to - from) * i) / 60);
    return {
      from,
      to,
      deals,
      asks: askSteps(h.asks, from, to),
      vwapAt,
      vwap: rollingVwap(h.deals, 7 * DAY, vwapAt),
      days: dailyUnits(h.deals, from, to, tz),
      historyDays: (to - h.startedAt) / DAY,
      slots: weekSlots(h.deals, Math.max(h.startedAt, to - 30 * DAY), to, tz),
    };
  }, [state, rangeDays, tz]);

  const ask = target?.currentSell && target.currentSell > 0 ? target.currentSell : null;
  const real = itemId != null ? sales?.real.get(itemId) : undefined;
  const realPrice = realSellPrice(ask, real);
  const sold = itemId != null ? soldUnits(sales, itemId) : null;
  const probable = itemId != null ? probableUnits(sales, itemId) : null;

  let body: React.ReactNode;
  if (state.status === "loading") body = <Spin style={{ display: "block", margin: 24 }} />;
  else if (state.status === "missing" || !view) body = <Alert type="info" showIcon message={t("history.missing")} />;
  else {
    const rows: Row[] = view.deals.map((d, key) => ({ ...d, key }));
    const units = rows.reduce((s, d) => s + d.units, 0);
    const isk = rows.reduce((s, d) => s + d.units * d.price, 0);
    const soonDate = new Date(state.status === "ok" ? state.history.startedAt + HEATMAP_MIN_DAYS * DAY : 0);
    body = (
      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <Space wrap size={[16, 4]}>
          {ask != null && (
            <Text>
              {t("history.now")}: <Text strong>{formatISK(ask)}</Text>
            </Text>
          )}
          {realPrice?.basis === "real" && (
            <Text>
              {t("history.real")}: <Text strong>{formatISK(realPrice.price)}</Text>
              {ask != null && realPrice.price < ask && (
                <Text type="secondary"> ({((realPrice.price / ask - 1) * 100).toFixed(1)}%)</Text>
              )}
            </Text>
          )}
          {sold && (
            <Text type="secondary">
              {t("history.sold", {
                day: formatQuantity(sold[0]),
                week: formatQuantity(sold[1]),
                month: formatQuantity(sold[2]),
              })}
              {probable && ` · ${t("history.soldProbable", { week: formatQuantity(probable[1]) })}`}
            </Text>
          )}
          <Segmented<7 | 30>
            size="small"
            value={rangeDays}
            onChange={setRangeDays}
            options={[
              { value: 7, label: t("history.range7") },
              { value: 30, label: t("history.range30") },
            ]}
          />
        </Space>

        <div>
          <Text strong>{t("history.priceChart")}</Text>
          <Space wrap size={12} style={{ display: "flex", margin: "4px 0" }}>
            <LegendItem
              swatch={<line x1={1} x2={17} y1={5} y2={5} stroke={BLUE} strokeWidth={2} />}
              label={t("history.ask")}
            />
            <LegendItem swatch={<circle cx={9} cy={5} r={4} fill={GREEN} />} label={t("history.deal")} />
            <LegendItem
              swatch={<circle cx={9} cy={5} r={3.5} fill="var(--ec-surface)" stroke={GREEN} strokeWidth={2} />}
              label={t("history.probable")}
            />
            <LegendItem
              swatch={<line x1={1} x2={17} y1={5} y2={5} stroke={MAGENTA} strokeWidth={2} strokeDasharray="5 4" />}
              label={t("history.vwap")}
            />
          </Space>
          {view.asks.length === 0 && view.deals.length === 0 ? (
            <Text type="secondary">{t("history.noPoints")}</Text>
          ) : (
            <PriceHistoryChart
              asks={view.asks}
              deals={view.deals}
              vwap={view.vwap}
              vwapAt={view.vwapAt}
              from={view.from}
              to={view.to}
              locale={locale}
              labels={{
                ask: t("history.ask"),
                deal: t("history.deal"),
                probable: t("history.probable"),
                units: t("history.units"),
                vwap: t("history.vwap"),
                noMarket: t("history.noMarket"),
              }}
            />
          )}
        </div>

        <div>
          <Text strong>{t("history.daily")}</Text>
          <Space wrap size={12} style={{ display: "flex", margin: "4px 0" }}>
            <LegendItem
              swatch={<rect x={4} y={0} width={10} height={10} rx={2} fill={GREEN} />}
              label={t("history.confirmed")}
            />
            <LegendItem
              swatch={<rect x={4} y={0} width={10} height={10} rx={2} fill={GREEN_LIGHT} />}
              label={t("history.probableShort")}
            />
          </Space>
          <DailyUnitsChart
            days={view.days}
            locale={locale}
            labels={{
              confirmed: t("history.confirmed"),
              probable: t("history.probableShort"),
              units: t("history.units"),
            }}
          />
        </div>

        <div>
          <Text strong>{t("history.heatmap")}</Text>
          {view.historyDays >= HEATMAP_MIN_DAYS ? (
            <WeekSlotsHeatmap
              slots={view.slots}
              weekdays={weekdayNames(locale)}
              labels={{ units: t("history.units") }}
            />
          ) : (
            <div>
              <Text type="secondary">{t("history.heatmapSoon", { date: soonDate.toLocaleDateString(locale) })}</Text>
            </div>
          )}
        </div>

        {rows.length > 0 && (
          <>
            <Text type="secondary" style={{ fontSize: 12 }}>
              {t("deals.summary", {
                deals: rows.length,
                units: formatQuantity(units),
                avg: formatISK(isk / units),
                total: formatISK(isk),
              })}
            </Text>
            <Table<Row>
              size="small"
              dataSource={rows}
              pagination={{ pageSize: 20, hideOnSinglePage: true, showSizeChanger: false }}
              scroll={{ x: "max-content" }}
              columns={[
                {
                  title: t("deals.at"),
                  key: "at",
                  sorter: (a, b) => a.at - b.at,
                  render: (_, d) => (
                    <span style={{ whiteSpace: "nowrap" }}>{new Date(d.at).toLocaleString(locale)}</span>
                  ),
                },
                {
                  title: t("deals.units"),
                  key: "units",
                  align: "right",
                  sorter: (a, b) => a.units - b.units,
                  render: (_, d) => (
                    <span style={{ whiteSpace: "nowrap" }}>
                      {formatQuantity(d.units)}{" "}
                      {d.probable && <Tag style={{ marginInlineEnd: 0 }}>{t("history.probableShort")}</Tag>}
                    </span>
                  ),
                },
                {
                  title: t("deals.price"),
                  key: "price",
                  align: "right",
                  sorter: (a, b) => a.price - b.price,
                  render: (_, d) => <span style={{ whiteSpace: "nowrap" }}>{formatISKExact(d.price)}</span>,
                },
                {
                  title: t("deals.total"),
                  key: "total",
                  align: "right",
                  sorter: (a, b) => a.units * a.price - b.units * b.price,
                  render: (_, d) => <span style={{ whiteSpace: "nowrap" }}>{formatISK(d.units * d.price)}</span>,
                },
                ...(ask
                  ? [
                      {
                        title: t("deals.vsSell"),
                        key: "vs",
                        align: "right" as const,
                        render: (_: unknown, d: Row) => {
                          const pct = Math.round((d.price / ask - 1) * 100);
                          return pct > 0 ? `+${pct}%` : `${pct}%`;
                        },
                      },
                    ]
                  : []),
              ]}
            />
          </>
        )}
        <Text type="secondary" style={{ fontSize: 11 }}>
          {t("deals.hint")} {t("history.probableHint")}
        </Text>
      </div>
    );
  }

  return (
    <Modal
      open={target != null}
      onCancel={onClose}
      footer={null}
      width={860}
      destroyOnHidden
      title={target ? t("history.title", { name: target.name }) : null}
    >
      {body}
    </Modal>
  );
}

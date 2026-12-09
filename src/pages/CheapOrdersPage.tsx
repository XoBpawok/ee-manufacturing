import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Alert,
  Button,
  Card,
  Input,
  InputNumber,
  Progress,
  Space,
  Spin,
  Table,
  Tag,
  Tooltip,
  Typography,
  message,
} from "antd";
import { CloudDownloadOutlined, ReloadOutlined } from "@ant-design/icons";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import type { ColumnsType } from "antd/es/table";
import { loadGameData } from "../api/client";
import { loadBooksSnapshot, type BooksSnapshot } from "../api/orderbook";
import { refreshLiveBooks, usePickedBooks } from "../store/liveBooks";
import { loadSales } from "../api/sales";
import { loadWeeklyPrices, type WeeklyPrices } from "../api/weeklyPrices";
import { iconUrl, type GameData } from "../api/types";
import { findAnomaly, flipProfit, type Anomaly } from "../domain/anomalies";
import { salesPerDay } from "../domain/orderbook";
import { ratingItemIds } from "../domain/rating";
import { bestPerDay, observedPerDay, type SalesData } from "../domain/sales";
import { formatISK, formatQuantity, formatSalesPerDay } from "../domain/format";
import { useSaleFees } from "../store/saleFees";
import { ItemIcon } from "../components/ItemIcon";
import { MarketPopover } from "../components/MarketPopover";

const { Text } = Typography;

/** Minimum discount (%) vs the normal price, persisted. */
const DISCOUNT_KEY = "ec-manufacturing:cheapOrdersDiscount:v1";
const DEFAULT_DISCOUNT = 50;

function loadDiscount(): number {
  try {
    const v = Number(localStorage.getItem(DISCOUNT_KEY));
    return v >= 10 && v <= 95 ? v : DEFAULT_DISCOUNT;
  } catch {
    return DEFAULT_DISCOUNT;
  }
}

interface Row extends Anomaly {
  name: string;
  iconUrl?: string;
  craftable: boolean;
  profit: number;
  perDay: number | null;
}

function nullsLast(
  a: number | null | undefined,
  b: number | null | undefined,
  order?: "ascend" | "descend" | null,
): number {
  if (a == null && b == null) return 0;
  if (a == null) return order === "ascend" ? 1 : -1;
  if (b == null) return order === "ascend" ? -1 : 1;
  return a - b;
}

function ago(ms: number, now: number, locale: string): string {
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  const min = Math.round((ms - now) / 60_000);
  if (Math.abs(min) < 60) return rtf.format(min, "minute");
  const h = Math.round(min / 60);
  if (Math.abs(h) < 48) return rtf.format(h, "hour");
  return rtf.format(Math.round(h / 24), "day");
}

function buildColumns(t: TFunction, feeFraction: number, now: number, locale: string): ColumnsType<Row> {
  const feePct = +(feeFraction * 100).toFixed(1);
  return [
    {
      title: t("cheap.item"),
      key: "name",
      render: (_, r) => (
        <Space size={4}>
          <ItemIcon src={r.iconUrl} />
          {r.craftable ? (
            <Link to={`/?item=${r.itemId}`} title={t("rating.openInCalculator")}>
              {r.name}
            </Link>
          ) : (
            <span>{r.name}</span>
          )}
          <MarketPopover itemId={r.itemId} name={r.name} needed={r.units} />
        </Space>
      ),
    },
    {
      title: t("cheap.price"),
      key: "price",
      align: "right",
      render: (_, r) => (
        <div style={{ display: "inline-flex", flexDirection: "column", alignItems: "flex-end" }}>
          <Text strong type="success">
            {formatISK(r.avgPrice)}
          </Text>
          {r.orders.length > 1 && (
            <Text type="secondary" style={{ fontSize: 11 }}>
              {t("cheap.orders", { count: r.orders.length, from: formatISK(r.orders[0].price) })}
            </Text>
          )}
        </div>
      ),
    },
    {
      title: t("cheap.units"),
      dataIndex: "units",
      key: "units",
      align: "right",
      sorter: (a, b) => a.units - b.units,
      render: (v: number) => formatQuantity(v),
    },
    {
      title: <Tooltip title={t("cheap.normalHint")}>{t("cheap.normal")}</Tooltip>,
      key: "reference",
      align: "right",
      render: (_, r) => (
        <div style={{ display: "inline-flex", flexDirection: "column", alignItems: "flex-end" }}>
          <span>{formatISK(r.reference)}</span>
          <Tooltip
            title={
              <>
                <div>{t("cheap.bookRef", { value: r.bookReference == null ? "—" : formatISK(r.bookReference) })}</div>
                <div>{t("cheap.weeklyRef", { value: r.weekly == null ? "—" : formatISK(r.weekly) })}</div>
              </>
            }
          >
            <Tag
              color={r.referenceSource === "book" ? "blue" : "orange"}
              style={{ marginInlineEnd: 0, fontSize: 11, lineHeight: "16px" }}
            >
              {t(r.referenceSource === "book" ? "cheap.sourceBook" : "cheap.sourceWeekly")}
            </Tag>
          </Tooltip>
        </div>
      ),
    },
    {
      title: t("cheap.discount"),
      dataIndex: "discount",
      key: "discount",
      align: "right",
      sorter: (a, b) => a.discount - b.discount,
      render: (v: number) => <Text type="danger">−{Math.round(v * 100)}%</Text>,
    },
    {
      title: t("cheap.cost"),
      dataIndex: "cost",
      key: "cost",
      align: "right",
      sorter: (a, b) => a.cost - b.cost,
      render: (v: number) => formatISK(v),
    },
    {
      title: (
        <Tooltip title={t("cheap.profitHint")}>
          {feeFraction > 0 ? t("cheap.profitAfterFees", { pct: feePct }) : t("cheap.profit")}
        </Tooltip>
      ),
      dataIndex: "profit",
      key: "profit",
      align: "right",
      defaultSortOrder: "descend",
      sorter: (a, b) => a.profit - b.profit,
      render: (v: number) => <Text type={v >= 0 ? "success" : "danger"}>{formatISK(v)}</Text>,
    },
    {
      title: <Tooltip title={t("rating.salesPerDayHint")}>{t("rating.salesPerDay")}</Tooltip>,
      dataIndex: "perDay",
      key: "perDay",
      align: "right",
      sorter: (a, b, order) => nullsLast(a.perDay, b.perDay, order),
      render: (v: number | null) => (v == null ? "—" : formatSalesPerDay(v)),
    },
    {
      title: t("cheap.listed"),
      dataIndex: "newestIssuedAt",
      key: "listed",
      align: "right",
      sorter: (a, b, order) => nullsLast(a.newestIssuedAt, b.newestIssuedAt, order),
      render: (v: number | undefined) =>
        v == null ? "—" : <span style={{ whiteSpace: "nowrap" }}>{ago(v, now, locale)}</span>,
    },
  ];
}

export function CheapOrdersPage() {
  const { t, i18n } = useTranslation();
  const { feeFraction } = useSaleFees();
  const [data, setData] = useState<GameData | null>(null);
  const [ciSnapshot, setSnapshot] = useState<BooksSnapshot | null>(null);
  // Live orders shared with the rating page (whichever page pressed the button) while newer than the
  // CI snapshot, with newer books the calculator loaded over them.
  const { snapshot, isLive, freshCount, progress: refresh } = usePickedBooks(ciSnapshot);
  const [weekly, setWeekly] = useState<WeeklyPrices | null>(null);
  const [sales, setSales] = useState<SalesData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [discount, setDiscount] = useState(loadDiscount);
  const [search, setSearch] = useState("");

  useEffect(() => {
    try {
      localStorage.setItem(DISCOUNT_KEY, String(discount));
    } catch {
      // storage unavailable
    }
  }, [discount]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    Promise.all([loadGameData(reloadKey > 0), loadBooksSnapshot(), loadWeeklyPrices(), loadSales()])
      .then(([d, snap, w, s]) => {
        if (!active) return;
        setData(d);
        setSnapshot(snap);
        setWeekly(w);
        setSales(s);
        setLoading(false);
      })
      .catch((e: unknown) => {
        if (!active) return;
        setError(e instanceof Error ? e.message : String(e));
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [reloadKey]);

  const refreshLive = useCallback(async () => {
    if (!data) return;
    const { failed } = await refreshLiveBooks(ratingItemIds(data), ciSnapshot);
    if (failed > 0) void message.warning(t("rating.liveFailed", { count: failed }));
  }, [data, ciSnapshot, t]);

  const asOf = snapshot ? Date.parse(snapshot.fetchedAt) || Date.now() : Date.now();

  const anomalies = useMemo(() => {
    if (!data || !snapshot) return [];
    const out: Row[] = [];
    for (const [id, book] of snapshot.books) {
      const a = findAnomaly(id, book, weekly?.prices.get(id) ?? null, 1 - discount / 100);
      if (!a) continue;
      out.push({
        ...a,
        name: data.nameByItemId?.get(id) ?? `#${id}`,
        iconUrl: iconUrl(data.iconByItemId.get(id)),
        craftable: data.recipeByItemId.has(id),
        profit: flipProfit(a, feeFraction),
        perDay: bestPerDay(salesPerDay(book, asOf), observedPerDay(sales, id)),
      });
    }
    return out;
  }, [data, snapshot, weekly, sales, discount, feeFraction, asOf]);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q ? anomalies.filter((r) => r.name.toLowerCase().includes(q)) : anomalies;
  }, [anomalies, search]);

  const columns = useMemo(
    () => buildColumns(t, feeFraction, asOf, i18n.language),
    [t, feeFraction, asOf, i18n.language],
  );

  if (loading) {
    return (
      <div style={{ textAlign: "center", padding: 80 }}>
        <Spin size="large" tip={t("cheap.loading")}>
          <div style={{ padding: 40 }} />
        </Spin>
      </div>
    );
  }

  if (error) {
    return (
      <Alert
        type="error"
        message={t("common.loadErrorTitle")}
        description={error}
        action={
          <Button onClick={() => setReloadKey((k) => k + 1)} icon={<ReloadOutlined />}>
            {t("common.retry")}
          </Button>
        }
        showIcon
      />
    );
  }

  return (
    <Card title={t("cheap.title")}>
      <Text type="secondary">{t("cheap.description")}</Text>
      <div style={{ marginTop: 8, display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        {snapshot && (
          <Text type="secondary" style={{ fontSize: 12 }}>
            {t(isLive ? "rating.live" : "rating.snapshot", {
              time: new Date(snapshot.fetchedAt).toLocaleString(i18n.language),
            })}
            {freshCount > 0 && ` ${t("rating.fresh", { count: freshCount })}`}
          </Text>
        )}
        {refresh ? (
          <span style={{ display: "inline-flex", alignItems: "center", gap: 8, minWidth: 280 }}>
            <Progress
              percent={Math.floor((refresh.done / refresh.total) * 100)}
              size="small"
              style={{ width: 160, margin: 0 }}
            />
            <Text type="secondary" style={{ fontSize: 12 }}>
              {t("rating.liveProgress", { done: refresh.done, total: refresh.total })}
            </Text>
          </span>
        ) : (
          <Button size="small" icon={<CloudDownloadOutlined />} onClick={() => void refreshLive()}>
            {t("rating.liveButton")}
          </Button>
        )}
      </div>
      {!snapshot && !refresh && (
        <Alert style={{ marginTop: 12 }} type="error" showIcon message={t("rating.snapshotMissing")} />
      )}
      {snapshot && !isLive && <Alert style={{ marginTop: 12 }} type="info" showIcon message={t("cheap.staleHint")} />}
      <Space style={{ marginTop: 12 }} wrap>
        <span>
          {t("cheap.minDiscount")}{" "}
          <InputNumber
            size="small"
            min={10}
            max={95}
            step={5}
            value={discount}
            onChange={(v) => v != null && setDiscount(v)}
            suffix="%"
            style={{ width: 90 }}
          />
        </span>
        <Input.Search
          size="small"
          allowClear
          placeholder={t("cheap.search")}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          style={{ width: 240 }}
        />
      </Space>
      <Table<Row>
        style={{ marginTop: 16 }}
        rowKey="itemId"
        columns={columns}
        dataSource={rows}
        size="small"
        pagination={{
          defaultPageSize: 50,
          pageSizeOptions: [25, 50, 100, 200],
          showSizeChanger: true,
          showTotal: (total) => t("rating.total", { count: total }),
        }}
        scroll={{ x: "max-content" }}
      />
    </Card>
  );
}

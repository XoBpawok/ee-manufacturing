import { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, Button, Progress, Space, Spin, Table, Tooltip, Typography, message } from "antd";
import { CalculatorOutlined, CloudDownloadOutlined } from "@ant-design/icons";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import type { ColumnsType } from "antd/es/table";
import { iconUrl, type GameData } from "../api/types";
import { loadBooksSnapshot, type BooksSnapshot } from "../api/orderbook";
import { loadSales } from "../api/sales";
import { adviseBlueprints, type AdvisorAction, type BlueprintAdvice } from "../domain/blueprintAdvisor";
import { formatISK, formatQuantity } from "../domain/format";
import { salesPerDay, type Books } from "../domain/orderbook";
import { chainItemIds } from "../domain/rating";
import { bestPerDay, observedPerDay, type SalesData } from "../domain/sales";
import { bookSupply } from "../domain/supply";
import { useCorpBooks } from "../store/corpStock";
import { useFacilityData } from "../store/facilityProfile";
import { refreshSomeBooks, usePickedBooks } from "../store/liveBooks";
import { NO_OVERRIDES, useManualPrices } from "../store/manualPrices";
import { useMyStock } from "../store/myStock";
import { useSaleFees } from "../store/saleFees";
import { useSkillProfile } from "../store/skillProfile";
import { loadSellBasis } from "../store/useCalculator";
import { usePrices } from "../store/usePrices";
import { BatchDays } from "./BatchDays";
import { ItemIcon } from "./ItemIcon";

const { Text, Paragraph } = Typography;
const NO_BOOKS: Books = new Map();

const qty = (n: number) => (Number.isInteger(n) ? formatQuantity(n) : n.toFixed(1));

/** Calculator link for the action worth checking there: a build (product × units) or an upgrade. */
function calcLink(a: AdvisorAction | undefined): string | null {
  if (a?.kind === "build") return `/?item=${a.productId}&qty=${Math.max(1, Math.round(a.units))}`;
  if (a?.kind === "upgrade") return `/?item=${a.targetId}&qty=${Math.max(1, Math.round(a.expected))}`;
  return null;
}

function adviceText(t: TFunction, r: BlueprintAdvice, nameOf: (id: number) => string): string {
  const parts: string[] = [];
  for (const a of r.actions) {
    if (a.kind === "sell") parts.push(t("stock.bp.sell", { n: qty(a.units) }));
    else if (a.kind === "build") parts.push(t("stock.bp.build", { n: qty(a.runs) }));
    else {
      let s = t("stock.bp.upgrade", { n: a.attempts });
      if (a.topUp > 0) s += ` (${t("stock.bp.topUp", { n: a.topUp })})`;
      s += ` ${t("stock.bp.upgradeTo", { name: nameOf(a.targetId), expected: a.expected.toFixed(1), min: a.pessimistic })}`;
      parts.push(s);
    }
  }
  if (r.kept > 0) parts.push(t("stock.bp.keep", { n: r.kept }));
  return parts.length ? parts.join(" · ") : t("stock.bp.nothing");
}

/** One line per action of a row (and of an upgrade's own plan, indented). */
function ActionLines({
  actions,
  nameOf,
  books,
  sales,
  asOf,
  blueprintId,
  depth = 0,
}: {
  actions: AdvisorAction[];
  nameOf: (id: number) => string;
  books: Books;
  sales: SalesData | null;
  asOf: number;
  blueprintId: number;
  depth?: number;
}) {
  const { t } = useTranslation();
  const perDay = (id: number) => bestPerDay(salesPerDay(books.get(id), asOf), observedPerDay(sales, id));
  return (
    <div style={{ paddingLeft: depth * 20 }}>
      {actions.map((a, i) => {
        const link = calcLink(a);
        const est = a.kind !== "sell" && a.extrapolated && (
          <Tooltip title={t("stock.bp.estimate")}>
            <Text type="warning"> ≈</Text>
          </Tooltip>
        );
        const open = link && (
          <Link to={link} style={{ marginLeft: 8 }}>
            <CalculatorOutlined /> {t("stock.bp.openCalc")}
          </Link>
        );
        if (a.kind === "sell") {
          return (
            <div key={i}>
              {t("stock.bp.sellLine", { n: qty(a.units), revenue: formatISK(a.revenue) })}
              <BatchDays
                qty={Math.ceil(a.units)}
                supply={bookSupply(books.get(blueprintId))}
                salesPerDay={perDay(blueprintId)}
              />
            </div>
          );
        }
        if (a.kind === "build") {
          return (
            <div key={i}>
              {t("stock.bp.buildLine", {
                name: nameOf(a.productId),
                runs: qty(a.runs),
                units: qty(a.units),
                revenue: formatISK(a.revenue),
                cost: formatISK(a.cost),
              })}
              {est}
              {open}
              <BatchDays
                qty={Math.ceil(a.units)}
                supply={bookSupply(books.get(a.productId))}
                salesPerDay={perDay(a.productId)}
              />
            </div>
          );
        }
        return (
          <div key={i}>
            {t("stock.bp.upgradeLine", {
              name: nameOf(a.targetId),
              attempts: a.attempts,
              consumed: a.consumed,
              cost: formatISK(a.cost),
              expected: a.expected.toFixed(2),
              min: a.pessimistic,
              value: formatISK(a.value),
            })}
            {est}
            {open}
            {a.topUp > 0 && <div>{t("stock.bp.topUpLine", { n: a.topUp, cost: formatISK(a.topUpCost) })}</div>}
            {a.plan.length > 0 && (
              <>
                <Text type="secondary" style={{ display: "block" }}>
                  {t("stock.bp.planLine")}
                </Text>
                <ActionLines
                  actions={a.plan}
                  nameOf={nameOf}
                  books={books}
                  sales={sales}
                  asOf={asOf}
                  blueprintId={a.targetId}
                  depth={depth + 1}
                />
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}

/**
 * Склад → «Блюпрінти»: what to do with every manufacture blueprint in the enabled stocks
 * (domain/blueprintAdvisor.ts), priced like the rating.
 */
export function StockBlueprints({ data: rawData }: { data: GameData }) {
  const { t } = useTranslation();
  const data = useFacilityData(rawData);
  const { stock, enabled: stockEnabled } = useMyStock();
  const [ciSnapshot, setSnapshot] = useState<BooksSnapshot | null>(null);
  const [sales, setSales] = useState<SalesData | null>(null);
  const [loading, setLoading] = useState(true);
  const { snapshot: picked, progress } = usePickedBooks(ciSnapshot);
  const books = useCorpBooks(picked?.books ?? NO_BOOKS, data);
  const { manual } = useManualPrices();
  const { priceOverrides: storedOverrides } = usePrices();
  const priceOverrides = manual ? storedOverrides : NO_OVERRIDES;
  const { feeFraction } = useSaleFees();
  const { levels } = useSkillProfile();
  const sellBasis = useMemo(loadSellBasis, []);

  useEffect(() => {
    let active = true;
    Promise.all([loadBooksSnapshot(), loadSales()])
      .then(([snap, sold]) => {
        if (!active) return;
        setSnapshot(snap);
        setSales(sold);
      })
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, []);

  const rows = useMemo(
    () =>
      data && picked
        ? adviseBlueprints({ data, books, priceOverrides, levels, stock, sales, saleFee: feeFraction, sellBasis })
        : [],
    [data, picked, books, priceOverrides, levels, stock, sales, feeFraction, sellBasis],
  );
  const asOf = (picked && Date.parse(picked.fetchedAt)) || Date.now();
  const nameOf = useCallback(
    (id: number) => data?.nameByItemId?.get(id) ?? data?.recipeByItemId.get(id)?.name ?? `#${id}`,
    [data],
  );

  const refreshIds = useMemo(() => {
    if (!data) return [];
    const roots = new Set<number>();
    for (const r of rows) {
      roots.add(r.blueprintId);
      roots.add(r.productId);
      for (const a of r.actions) if (a.kind === "upgrade") roots.add(a.targetId);
    }
    return chainItemIds(data, roots);
  }, [data, rows]);
  const refresh = useCallback(async () => {
    const { failed } = await refreshSomeBooks(refreshIds);
    if (failed > 0) void message.warning(t("rating.liveFailedSome", { count: failed }));
  }, [refreshIds, t]);

  if (loading || !data) {
    return (
      <div style={{ textAlign: "center", padding: 40 }}>
        <Spin />
      </div>
    );
  }
  if (!picked) return <Alert type="error" showIcon message={t("rating.snapshotMissing")} />;

  const columns: ColumnsType<BlueprintAdvice> = [
    {
      title: t("stock.bp.colBlueprint"),
      key: "name",
      render: (_, r) => (
        <Space size={6}>
          <ItemIcon src={iconUrl(data.iconByItemId.get(r.blueprintId))} />
          {r.name}
        </Space>
      ),
    },
    { title: t("stock.bp.colOwned"), key: "owned", align: "right", render: (_, r) => formatQuantity(r.owned) },
    { title: t("stock.bp.colAdvice"), key: "advice", render: (_, r) => adviceText(t, r, nameOf) },
    {
      title: t("stock.bp.colProfit"),
      key: "profit",
      align: "right",
      sorter: (a, b) => a.profit - b.profit,
      render: (_, r) => <Text strong>{formatISK(r.profit)}</Text>,
    },
    {
      title: t("stock.bp.colSellAll"),
      key: "sellAll",
      align: "right",
      render: (_, r) => (r.sellAllProfit == null ? "—" : formatISK(r.sellAllProfit)),
    },
    {
      key: "calc",
      render: (_, r) => {
        const link = calcLink(r.actions.find((a) => a.kind !== "sell"));
        return (
          link && (
            <Tooltip title={t("stock.bp.openCalc")}>
              <Link to={link}>
                <CalculatorOutlined />
              </Link>
            </Tooltip>
          )
        );
      },
    },
  ];

  return (
    <Space direction="vertical" size="middle" style={{ width: "100%" }}>
      <Paragraph type="secondary" style={{ margin: 0 }}>
        {t("stock.bp.hint")}
      </Paragraph>
      {!stockEnabled && rows.length > 0 && <Alert type="info" showIcon message={t("stock.bp.stockOff")} />}
      {progress ? (
        <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
          <Progress
            percent={Math.floor((progress.done / progress.total) * 100)}
            size="small"
            style={{ width: 160, margin: 0 }}
          />
          <Text type="secondary" style={{ fontSize: 12 }}>
            {t("rating.liveProgress", { done: progress.done, total: progress.total })}
          </Text>
        </span>
      ) : (
        rows.length > 0 && (
          <Tooltip title={t("stock.bp.refreshHint", { count: refreshIds.length })}>
            <Button size="small" icon={<CloudDownloadOutlined />} onClick={() => void refresh()}>
              {t("stock.bp.refresh", { count: refreshIds.length })}
            </Button>
          </Tooltip>
        )
      )}
      {rows.length === 0 ? (
        <Alert type="info" showIcon message={t("stock.bp.empty")} />
      ) : (
        <Table<BlueprintAdvice>
          size="small"
          rowKey="blueprintId"
          dataSource={rows}
          columns={columns}
          pagination={{ pageSize: 50, hideOnSinglePage: true }}
          scroll={{ x: "max-content" }}
          expandable={{
            rowExpandable: (r) => r.actions.length > 0,
            expandedRowRender: (r) => (
              <ActionLines
                actions={r.actions}
                nameOf={nameOf}
                books={books}
                sales={sales}
                asOf={asOf}
                blueprintId={r.blueprintId}
              />
            ),
          }}
        />
      )}
    </Space>
  );
}

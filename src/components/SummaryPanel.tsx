import { Alert, Card, Col, Collapse, InputNumber, Row, Spin, Statistic, Table, Tag, Tooltip, Typography } from "antd";
import { EditOutlined } from "@ant-design/icons";
import { useTranslation } from "react-i18next";
import type { ColumnsType } from "antd/es/table";
import type { AggregatedMaterial, CategorySubtotal, JobRow, TreeSummary } from "../domain/tree";
import { formatDuration, formatISK, formatISKExact, formatQuantity } from "../domain/format";
import { ItemIcon } from "./ItemIcon";
import { FreshnessDot } from "./FreshnessDot";
import { MarketPopover } from "./MarketPopover";
import type { PriceEntry } from "../api/prices";
import { saleProfit } from "../domain/fees";
import type { SupplyInfo } from "../domain/supply";
import { BatchDays } from "./BatchDays";
import { useSaleFees } from "../store/saleFees";
import { useEffect, useState } from "react";
import { loadSales } from "../api/sales";
import { realSellPrice, type SalesData } from "../domain/sales";

const { Text } = Typography;

interface Props {
  summary: TreeSummary;
  rootItemId: number;
  /** Finished item name, for the market popover title. */
  rootName: string;
  onPriceChange: (itemId: number, price: number) => void;
  priceOverrides: Map<number, number>;
  priceMeta: Map<number, PriceEntry>;
  marketPrices: Map<number, number>;
  /** Units of a shopping-list item bought from the corp stock. */
  corpTake?: Map<number, number>;
  // While prices are still loading from the database, editing is disabled: a fresh
  // fetch replaces the whole price map, so an edit made mid-load would be lost.
  pricesLoading?: boolean;
  /** Manual prices on: prices are editable. */
  editable: boolean;
  /** Units asked for (profit from selling them). */
  desiredQty?: number;
  /** Parallel production lines (wall-clock time = total time / lines). */
  productionLines?: number;
  /** Shown between the stat cards and the shopping list. */
  afterStats?: React.ReactNode;
  /** Finished item: units/day the market buys and units listed (days to sell the batch). */
  salesPerDay?: number | null;
  supply?: SupplyInfo | null;
}

export function SummaryPanel({
  summary,
  rootItemId,
  rootName,
  onPriceChange,
  priceOverrides,
  priceMeta,
  marketPrices,
  corpTake,
  pricesLoading = false,
  editable,
  desiredQty = 1,
  productionLines = 1,
  afterStats,
  salesPerDay = null,
  supply = null,
}: Props) {
  const { t } = useTranslation();
  const { feeFraction } = useSaleFees();
  const feePct = +(feeFraction * 100).toFixed(1);
  // Crafting desiredQty and selling them at the market price, after selling fees.
  const profit = saleProfit(
    summary.sellPrice,
    summary.feasible ? summary.unitCraftCost : null,
    desiredQty,
    feeFraction,
  );
  // The same at the real price (lower of the cheapest order and the 7-day deal VWAP), when deals
  // say the market pays less than the cheapest order asks.
  const [sales, setSales] = useState<SalesData | null>(null);
  useEffect(() => {
    void loadSales().then(setSales);
  }, []);
  const real = priceOverrides.has(rootItemId) ? null : realSellPrice(summary.sellPrice, sales?.real.get(rootItemId));
  const realProfit =
    real?.basis === "real" && summary.sellPrice != null && real.price < summary.sellPrice
      ? saleProfit(real.price, summary.feasible ? summary.unitCraftCost : null, desiredQty, feeFraction)
      : null;

  // Finished item price, editable like any material override.
  const finishedOverridden = priceOverrides.has(rootItemId);
  const finishedMarket = marketPrices.get(rootItemId);
  const finishedUnitPrice = summary.sellPrice ?? 0;
  const finishedPriceKnown = summary.sellPrice != null;
  const savings = summary.savings;
  // Show the total caption only when buying more than one unit (unit price ≠ total).
  const showFinishedTotal =
    summary.buyFinishedCost != null && Math.round(summary.buyFinishedCost) !== Math.round(finishedUnitPrice);

  const materialColumns: ColumnsType<AggregatedMaterial> = [
    {
      title: t("summary.material"),
      dataIndex: "name",
      key: "name",
      render: (name: string, m) => (
        <span style={{ display: "inline-flex", gap: 8, alignItems: "center" }}>
          <ItemIcon src={m.iconUrl} size={20} />
          {name}
          <MarketPopover
            itemId={m.itemId}
            name={name}
            needed={m.quantity}
            calcPrice={m.priceKnown ? m.unitPrice : undefined}
            calcPriceOverridden={priceOverrides.has(m.itemId)}
          />
        </span>
      ),
    },
    {
      title: t("summary.type"),
      dataIndex: "type",
      key: "type",
      render: (v: string) => <Text type="secondary">{v}</Text>,
    },
    {
      title: t("summary.quantity"),
      dataIndex: "quantity",
      key: "quantity",
      align: "right",
      render: (q: number, m) => {
        const corp = corpTake?.get(m.itemId);
        const main = !corp ? (
          formatQuantity(q)
        ) : (
          <span style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
            <Tooltip title={t("corp.takeHint", { corp: formatQuantity(corp), market: formatQuantity(q - corp) })}>
              <Tag color="green" style={{ marginInlineEnd: 0 }}>
                {t("corp.take", { n: formatQuantity(corp) })}
              </Tag>
            </Tooltip>
            {formatQuantity(q)}
          </span>
        );
        // Under reverse jobs: the expected need above, the need if every attempt succeeds below.
        if (m.noFailQuantity == null || m.noFailQuantity === q) return main;
        return (
          <Tooltip title={t("tree.noFailHint")}>
            <div>{main}</div>
            <Text type="secondary" style={{ fontSize: 12, whiteSpace: "nowrap" }}>
              {t("tree.noFailQty", { qty: formatQuantity(m.noFailQuantity) })}
            </Text>
          </Tooltip>
        );
      },
    },
    {
      title: t("summary.unitPrice"),
      key: "unitPrice",
      align: "right",
      render: (_, m) => {
        const overridden = priceOverrides.has(m.itemId);
        const market = marketPrices.get(m.itemId);
        if (!editable) {
          return m.priceKnown ? formatISKExact(Math.round(m.unitPrice * 100) / 100) : <Text type="secondary">—</Text>;
        }
        return (
          <div style={{ display: "inline-flex", flexDirection: "column", alignItems: "flex-end" }}>
            <InputNumber
              size="small"
              value={m.priceKnown ? m.unitPrice : null}
              placeholder={t("tree.priceUnknown")}
              min={0}
              disabled={pricesLoading}
              style={{ width: 130 }}
              status={m.priceKnown ? undefined : "warning"}
              formatter={(v) => `${v}`.replace(/\B(?=(\d{3})+(?!\d))/g, " ")}
              parser={(v) => Number((v ?? "").replace(/\s/g, "")) as number}
              onChange={(v) => v != null && onPriceChange(m.itemId, Number(v))}
            />
            {overridden && (
              <Text type="secondary" style={{ fontSize: 11 }}>
                {t("common.marketValue", { value: market != null ? formatISKExact(market) : "—" })}
                <FreshnessDot updatedAt={priceMeta.get(m.itemId)?.updatedAt} />
              </Text>
            )}
          </div>
        );
      },
    },
    {
      title: t("summary.sum"),
      dataIndex: "total",
      key: "total",
      align: "right",
      render: (value: number, m) => (m.priceKnown ? formatISK(value) : <Text type="secondary">—</Text>),
    },
  ];

  const categoryColumns: ColumnsType<CategorySubtotal> = [
    { title: t("summary.category"), dataIndex: "type", key: "type" },
    {
      title: t("summary.quantity"),
      dataIndex: "quantity",
      key: "quantity",
      align: "right",
      render: (q: number) => formatQuantity(q),
    },
    {
      title: t("summary.sum"),
      dataIndex: "total",
      key: "total",
      align: "right",
      render: (value: number) => formatISK(value),
    },
  ];

  const jobColumns: ColumnsType<JobRow> = [
    {
      title: t("summary.element"),
      dataIndex: "name",
      key: "name",
      render: (name: string, j) => (
        <span style={{ display: "inline-flex", gap: 8, alignItems: "center" }}>
          <ItemIcon src={j.iconUrl} size={20} />
          {name}
          {j.kind === "reverse" && <Tag color="purple">{t("summary.reverse")}</Tag>}
        </span>
      ),
    },
    { title: t("summary.jobs"), dataIndex: "runs", key: "runs", align: "right" },
    {
      title: t("summary.jobCost"),
      dataIndex: "jobCost",
      key: "jobCost",
      align: "right",
      render: (v: number) => formatISK(v),
    },
    {
      title: t("summary.time"),
      dataIndex: "jobTime",
      key: "jobTime",
      align: "right",
      render: (v: number) => formatDuration(v),
    },
  ];

  return (
    <>
      {!summary.feasible && (
        <Alert
          type="error"
          showIcon
          message={t("summary.infeasible")}
          description={
            <>
              {summary.unpricedItems
                .map((u) =>
                  t("summary.needHave", {
                    name: u.name,
                    need: formatQuantity(u.quantity),
                    have: formatQuantity(u.available),
                  }),
                )
                .join(", ")}
              {!editable && <div style={{ marginTop: 4 }}>{t("summary.infeasibleHint")}</div>}
            </>
          }
          style={{ marginBottom: 16 }}
        />
      )}
      {pricesLoading && (
        <Alert
          type="info"
          showIcon
          icon={<Spin size="small" />}
          message={t("summary.pricesLoading")}
          style={{ marginBottom: 16 }}
        />
      )}
      <Row gutter={[16, 16]}>
        <Col xs={12} md={6}>
          <Card>
            {summary.feasible ? (
              <>
                <Statistic title={t("summary.totalCraft")} value={Math.round(summary.grandTotal)} suffix="ISK" />
                {summary.producedQty > 1 && (
                  <Text type="secondary" style={{ fontSize: 11 }}>
                    {t("summary.producedNote", {
                      qty: formatQuantity(summary.producedQty),
                      unit: formatISK(summary.unitCraftCost),
                    })}
                  </Text>
                )}
              </>
            ) : (
              <Statistic
                title={t("summary.totalCraft")}
                value={t("summary.infeasibleShort")}
                valueStyle={{ color: "var(--ec-neg)" }}
              />
            )}
          </Card>
        </Col>
        <Col xs={12} md={6}>
          <Card>
            <Statistic title={t("summary.materials")} value={Math.round(summary.totalBuyCost)} suffix="ISK" />
          </Card>
        </Col>
        <Col xs={12} md={6}>
          <Card>
            <Statistic title={t("summary.jobsCost")} value={Math.round(summary.totalJobCost)} suffix="ISK" />
          </Card>
        </Col>
        <Col xs={12} md={6}>
          <Card>
            <Statistic title={t("summary.blueprints")} value={Math.round(summary.totalBlueprintCost)} suffix="ISK" />
          </Card>
        </Col>
      </Row>

      <Row gutter={[16, 16]} style={{ marginTop: 16 }}>
        <Col xs={12} md={6}>
          <Card>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <Text type="secondary">{t("summary.buyFinished")}</Text>
              <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                <MarketPopover itemId={rootItemId} name={rootName} />
                {editable && <EditOutlined style={{ color: "var(--ec-grey-faint)", fontSize: 12 }} />}
              </span>
            </div>
            <div style={{ display: "flex", alignItems: "baseline", gap: 4, marginTop: 2 }}>
              {editable ? (
                <InputNumber
                  variant="borderless"
                  controls={false}
                  value={finishedPriceKnown ? finishedUnitPrice : null}
                  placeholder={t("tree.priceUnknown")}
                  min={0}
                  disabled={pricesLoading}
                  status={finishedPriceKnown ? undefined : "warning"}
                  formatter={(v) => `${v}`.replace(/\B(?=(\d{3})+(?!\d))/g, " ")}
                  parser={(v) => Number((v ?? "").replace(/\s/g, "")) as number}
                  onChange={(v) => v != null && onPriceChange(rootItemId, Number(v))}
                  style={{
                    flex: 1,
                    minWidth: 0,
                    padding: 0,
                    fontSize: 22,
                    fontWeight: 600,
                    lineHeight: 1.2,
                  }}
                />
              ) : (
                <Text
                  style={{
                    flex: 1,
                    minWidth: 0,
                    fontSize: 22,
                    fontWeight: 600,
                    lineHeight: 1.2,
                    whiteSpace: "nowrap",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                  }}
                  type={finishedPriceKnown ? undefined : "secondary"}
                >
                  {finishedPriceKnown ? formatQuantity(Math.round(finishedUnitPrice)) : t("tree.priceUnknown")}
                </Text>
              )}
              <Text type="secondary" style={{ fontSize: 14 }}>
                ISK
              </Text>
            </div>
            {(finishedOverridden || showFinishedTotal) && (
              <div style={{ marginTop: 2, display: "flex", flexDirection: "column" }}>
                {finishedOverridden && (
                  <Text type="secondary" style={{ fontSize: 11 }}>
                    {t("common.marketValue", {
                      value: finishedMarket != null ? formatISKExact(finishedMarket) : "—",
                    })}
                    <FreshnessDot updatedAt={priceMeta.get(rootItemId)?.updatedAt} />
                  </Text>
                )}
                {showFinishedTotal && (
                  <Text type="secondary" style={{ fontSize: 11 }}>
                    {t("summary.finishedTotal", { value: formatISK(summary.buyFinishedCost!) })}
                  </Text>
                )}
              </div>
            )}
          </Card>
        </Col>
        <Col xs={12} md={6}>
          <Card>
            {savings != null ? (
              <Statistic
                title={savings >= 0 ? t("summary.savings") : t("summary.moreExpensive")}
                value={Math.abs(Math.round(savings))}
                suffix="ISK"
                valueStyle={{ color: savings >= 0 ? "var(--ec-pos)" : "var(--ec-neg)" }}
              />
            ) : (
              <Statistic title={t("summary.savings")} value="—" />
            )}
          </Card>
        </Col>
        <Col xs={12} md={6}>
          <Card>
            <Statistic title={t("summary.totalTime")} value={formatDuration(summary.totalTime)} />
            {productionLines > 1 && summary.totalTime > 0 && (
              <Tooltip title={t("production.linesHint")}>
                <Text type="secondary" style={{ fontSize: 11 }}>
                  {t("production.onLines", {
                    n: productionLines,
                    time: formatDuration(summary.totalTime / productionLines),
                  })}
                </Text>
              </Tooltip>
            )}
          </Card>
        </Col>
        <Col xs={12} md={6}>
          <Card>
            <Tooltip title={t("fees.saleProfitHint")}>
              <Statistic
                title={feeFraction > 0 ? t("fees.saleProfitAfterFees", { pct: feePct }) : t("fees.saleProfit")}
                value={profit != null ? Math.round(profit) : "—"}
                suffix={profit != null ? "ISK" : undefined}
                valueStyle={profit != null ? { color: profit >= 0 ? "var(--ec-pos)" : "var(--ec-neg)" } : undefined}
              />
            </Tooltip>
            {realProfit != null && real && (
              <Tooltip title={t("fees.realProfitHint", { price: formatISK(real.price) })}>
                <Text type="secondary" style={{ fontSize: 12 }}>
                  {t("fees.realProfit", { value: formatISK(realProfit) })}
                </Text>
              </Tooltip>
            )}
            <BatchDays qty={desiredQty} supply={supply} salesPerDay={salesPerDay} />
          </Card>
        </Col>
      </Row>

      {afterStats && <div style={{ marginTop: 16 }}>{afterStats}</div>}

      <Collapse
        defaultActiveKey={["shopping"]}
        style={{ marginTop: 16 }}
        items={[
          {
            key: "shopping",
            label: t("summary.shoppingList"),
            children: (
              <Table<AggregatedMaterial>
                columns={materialColumns}
                dataSource={summary.shoppingList}
                rowKey="itemId"
                pagination={false}
                size="small"
                scroll={{ x: "max-content" }}
                summary={() => (
                  <Table.Summary.Row>
                    <Table.Summary.Cell index={0} colSpan={4}>
                      <Text strong>{t("summary.totalMaterials")}</Text>
                    </Table.Summary.Cell>
                    <Table.Summary.Cell index={4} align="right">
                      <Text strong>{formatISK(summary.totalBuyCost)}</Text>
                    </Table.Summary.Cell>
                  </Table.Summary.Row>
                )}
              />
            ),
          },
          {
            key: "categories",
            label: t("summary.categorySubtotals"),
            children: (
              <Table<CategorySubtotal>
                columns={categoryColumns}
                dataSource={summary.categorySubtotals}
                rowKey="type"
                pagination={false}
                size="small"
                scroll={{ x: "max-content" }}
              />
            ),
          },
          {
            key: "jobs",
            label: t("summary.production", { count: summary.jobs.length }),
            children: (
              <Table<JobRow>
                columns={jobColumns}
                dataSource={summary.jobs}
                rowKey="itemId"
                pagination={false}
                size="small"
                scroll={{ x: "max-content" }}
              />
            ),
          },
        ]}
      />
    </>
  );
}

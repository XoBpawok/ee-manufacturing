import { Alert, Button, Card, Space, message, Spin, Table, Tag, Tooltip, Typography } from "antd";
import { CopyOutlined, QuestionCircleOutlined } from "@ant-design/icons";
import { useTranslation } from "react-i18next";
import type { ColumnsType } from "antd/es/table";
import type { IngredientLimit, ProfitLimit } from "../domain/limit";
import { formatDuration, formatISK, formatISKExact, formatQuantity, formatSalesPerDay } from "../domain/format";
import { ItemIcon } from "./ItemIcon";
import { MarketPopover } from "./MarketPopover";
import { ProfitCurve } from "./ProfitCurve";
import type { SupplyInfo } from "../domain/supply";
import { BatchDays } from "./BatchDays";

const { Text, Paragraph } = Typography;

interface Props {
  limit: ProfitLimit;
  desiredQty: number;
  /** Sale profit at desiredQty (after fees); null = unknown. */
  profitAtDesired: number | null;
  onApply: (qty: number) => void;
  /** Finished item's estimated sales per day (null = unknown). */
  salesPerDay: number | null;
  /** Units of the finished item listed on the market. */
  supply?: SupplyInfo | null;
  /** Parallel production lines. */
  productionLines?: number;
  /** Deeper order pages are loading: the answer may still grow. */
  loadingMore: boolean;
}

/** Days to sell: at least 1, one decimal below 10, whole above. */

const price = (v: number) => formatISKExact(Math.round(v * 100) / 100);

export function ProfitLimitCard({
  limit,
  desiredQty,
  profitAtDesired,
  onApply,
  salesPerDay,
  supply = null,
  productionLines = 1,
  loadingMore,
}: Props) {
  const { t } = useTranslation();
  const sell = formatISK(limit.netSellPrice);

  const copyList = async () => {
    const text = limit.ingredients
      .map((r) => `${r.name} — ${t("limit.copyLine", { qty: formatQuantity(r.quantity), price: price(r.maxPrice) })}`)
      .join("\n");
    try {
      await navigator.clipboard.writeText(text);
      message.success(t("limit.copied"));
    } catch {
      message.error(t("limit.copyFailed"));
    }
  };
  const overBy = limit.status === "ok" ? desiredQty - limit.qty : 0;
  const overLoss = profitAtDesired != null ? limit.profit - profitAtDesired : null;

  const columns: ColumnsType<IngredientLimit> = [
    {
      title: t("limit.ingredient"),
      key: "name",
      render: (_, r) => (
        <span style={{ display: "inline-flex", gap: 8, alignItems: "center" }}>
          <ItemIcon src={r.iconUrl} size={20} />
          {r.name}
          {r.isBlueprint && <Tag color="gold">{t("tree.blueprint")}</Tag>}
          <MarketPopover itemId={r.itemId} name={r.name} needed={r.quantity} calcPrice={r.avgPrice} />
        </span>
      ),
    },
    {
      title: t("limit.buyQty"),
      dataIndex: "quantity",
      key: "quantity",
      align: "right",
      render: (q: number) => formatQuantity(q),
    },
    {
      title: (
        <Tooltip title={t("limit.maxPriceHint")}>
          {t("limit.maxPrice")} <QuestionCircleOutlined />
        </Tooltip>
      ),
      key: "maxPrice",
      align: "right",
      render: (_, r) => <Text strong>{price(r.maxPrice)}</Text>,
    },
    {
      title: t("limit.avgPrice"),
      key: "avgPrice",
      align: "right",
      render: (_, r) => <Text type="secondary">{price(r.avgPrice)}</Text>,
    },
    {
      title: (
        <Tooltip title={t("limit.nextPriceHint")}>
          {t("limit.nextPrice")} <QuestionCircleOutlined />
        </Tooltip>
      ),
      key: "nextPrice",
      align: "right",
      render: (_, r) =>
        r.nextPrice != null ? (
          <Text type="danger">{price(r.nextPrice)}</Text>
        ) : (
          <Text type="secondary">{t("limit.noNext")}</Text>
        ),
    },
  ];

  let headline: React.ReactNode;
  let explain: React.ReactNode = null;
  if (limit.status === "none") {
    headline = (
      <Text type="danger" strong style={{ fontSize: 16 }}>
        {t("limit.none")}
      </Text>
    );
    explain =
      limit.firstUnitCost != null
        ? t("limit.noneExplain", { cost: formatISK(limit.firstUnitCost), sell })
        : t("limit.noneInfeasible");
  } else {
    headline = (
      <Text style={{ fontSize: 16 }}>
        {t(limit.status === "capped" ? "limit.capped" : "limit.ok", { qty: formatQuantity(limit.qty) })}{" "}
        <Text strong style={{ color: "var(--ec-pos)", fontSize: 16 }}>
          {t("limit.profit", { profit: formatISK(limit.profit) })}
        </Text>
      </Text>
    );
    if (limit.status === "ok") {
      explain = (
        <>
          {t("limit.whyGrows")}{" "}
          {t("limit.explain", {
            first: formatISK(limit.firstUnitCost!),
            last: formatISK(limit.lastUnitCost!),
          })}{" "}
          {limit.nextUnitCost != null ? (
            <Text type="danger">{t("limit.explainNext", { next: formatISK(limit.nextUnitCost), sell })}</Text>
          ) : (
            t("limit.marketEnds")
          )}
        </>
      );
    } else {
      explain = t("limit.cappedExplain");
    }
  }

  return (
    <Card
      size="small"
      title={
        <Space>
          {t("limit.title")}
          <Tooltip title={t("limit.titleHint")}>
            <QuestionCircleOutlined style={{ color: "var(--ec-grey)" }} />
          </Tooltip>
        </Space>
      }
      extra={
        limit.qty > 0 &&
        limit.qty !== desiredQty && (
          <Button size="small" type="primary" onClick={() => onApply(limit.qty)}>
            {t("limit.apply", { qty: formatQuantity(limit.qty) })}
          </Button>
        )
      }
    >
      <Space direction="vertical" size="small" style={{ width: "100%" }}>
        {loadingMore && <Alert type="info" showIcon icon={<Spin size="small" />} message={t("limit.loadingMore")} />}
        <div>{headline}</div>
        {explain && (
          <Paragraph type="secondary" style={{ marginBottom: 0 }}>
            {explain}
          </Paragraph>
        )}
        {limit.curve.length >= 3 && (
          <ProfitCurve
            curve={limit.curve}
            limitQty={limit.qty}
            currentQty={desiredQty}
            onSelect={onApply}
            xLabel={t("limit.curveX")}
            yLabel={t("limit.curveY")}
            currentLabel={t("limit.curveCurrent")}
            tip={(p) => [
              t("limit.curveTip", { qty: formatQuantity(p.qty), profit: formatISK(p.profit) }),
              t("limit.curveTipUnit", { unit: formatISK(p.profit / p.qty) }),
            ]}
          />
        )}
        {limit.curve.length >= 3 && (
          <Text type="secondary" style={{ fontSize: 12 }}>
            {t("limit.curveHint")}
          </Text>
        )}
        {overBy > 0 && overLoss != null && overLoss > 0 && (
          <Alert
            type="warning"
            showIcon
            message={t("limit.overLimit", {
              qty: formatQuantity(desiredQty),
              limit: formatQuantity(limit.qty),
              extra: formatQuantity(overBy),
              loss: formatISK(overLoss),
            })}
          />
        )}
        {limit.qty > 0 && salesPerDay != null && (
          <>
            <Tooltip title={t("limit.demandHint")}>
              <Text type={salesPerDay < limit.qty ? "warning" : "secondary"}>
                {t("limit.demand", { n: formatSalesPerDay(salesPerDay) })}
              </Text>
            </Tooltip>
            <BatchDays
              qty={limit.qty}
              supply={supply}
              salesPerDay={salesPerDay}
              type={salesPerDay < limit.qty ? "warning" : "secondary"}
            />
          </>
        )}
        {limit.qty > 0 && limit.time > 0 && (
          <Tooltip title={t("production.linesHint")}>
            <Text type="secondary">
              {t("production.runLine", {
                qty: formatQuantity(limit.qty),
                time: formatDuration(limit.time / productionLines),
                lines: productionLines,
                perDay: formatISK((limit.profit * 86_400) / (limit.time / productionLines)),
              })}
            </Text>
          </Tooltip>
        )}
        {limit.ingredients.length > 0 && (
          <>
            <Space style={{ marginTop: 8, justifyContent: "space-between", width: "100%" }} wrap>
              <Text type="secondary">{t("limit.tableIntro")}</Text>
              <Button size="small" icon={<CopyOutlined />} onClick={copyList}>
                {t("limit.copyList")}
              </Button>
            </Space>
            <Table<IngredientLimit>
              columns={columns}
              dataSource={limit.ingredients}
              rowKey="itemId"
              pagination={false}
              size="small"
              scroll={{ x: "max-content" }}
            />
          </>
        )}
      </Space>
    </Card>
  );
}

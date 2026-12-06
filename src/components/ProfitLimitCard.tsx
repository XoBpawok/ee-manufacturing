import { Alert, Button, Card, Space, Spin, Table, Tag, Tooltip, Typography } from "antd";
import { QuestionCircleOutlined } from "@ant-design/icons";
import { useTranslation } from "react-i18next";
import type { ColumnsType } from "antd/es/table";
import type { IngredientLimit, ProfitLimit } from "../domain/limit";
import { formatDuration, formatISK, formatISKExact, formatQuantity, formatSalesPerDay } from "../domain/format";
import { ItemIcon } from "./ItemIcon";
import { MarketPopover } from "./MarketPopover";

const { Text, Paragraph } = Typography;

interface Props {
  limit: ProfitLimit;
  desiredQty: number;
  onApply: (qty: number) => void;
  /** Finished item's estimated sales per day (null = unknown). */
  salesPerDay: number | null;
  /** Parallel production lines. */
  productionLines?: number;
  /** Deeper order pages are loading: the answer may still grow. */
  loadingMore: boolean;
}

/** Days to sell: "<1" under a day, one decimal below 10, whole above. */
const formatDays = (d: number, less: string) => (d < 1 ? less : d < 10 ? d.toFixed(1) : String(Math.round(d)));

const price = (v: number) => formatISKExact(Math.round(v * 100) / 100);

export function ProfitLimitCard({ limit, desiredQty, onApply, salesPerDay, productionLines = 1, loadingMore }: Props) {
  const { t } = useTranslation();
  const sell = formatISK(limit.netSellPrice);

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
      title: <Tooltip title={t("limit.maxPriceHint")}>{t("limit.maxPrice")} <QuestionCircleOutlined /></Tooltip>,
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
      title: <Tooltip title={t("limit.nextPriceHint")}>{t("limit.nextPrice")} <QuestionCircleOutlined /></Tooltip>,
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
    headline = <Text type="danger" strong style={{ fontSize: 16 }}>{t("limit.none")}</Text>;
    explain =
      limit.firstUnitCost != null
        ? t("limit.noneExplain", { cost: formatISK(limit.firstUnitCost), sell })
        : t("limit.noneInfeasible");
  } else {
    headline = (
      <Text style={{ fontSize: 16 }}>
        {t(limit.status === "capped" ? "limit.capped" : "limit.ok", { qty: formatQuantity(limit.qty) })}{" "}
        <Text strong style={{ color: "#3f8600", fontSize: 16 }}>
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
            <QuestionCircleOutlined style={{ color: "rgba(0,0,0,0.45)" }} />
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
        {loadingMore && (
          <Alert type="info" showIcon icon={<Spin size="small" />} message={t("limit.loadingMore")} />
        )}
        <div>{headline}</div>
        {explain && <Paragraph type="secondary" style={{ marginBottom: 0 }}>{explain}</Paragraph>}
        {limit.qty > 0 && salesPerDay != null && (
          <Tooltip title={t("limit.demandHint")}>
            <Text type={salesPerDay < limit.qty ? "warning" : "secondary"}>
              {t("limit.demand", { n: formatSalesPerDay(salesPerDay) })}
            </Text>
          </Tooltip>
        )}
        {limit.qty > 0 && salesPerDay != null && salesPerDay > 0 && (
          <Text type="secondary">
            {t("production.sellDays", {
              qty: formatQuantity(limit.qty),
              days: formatDays(limit.qty / salesPerDay, t("production.lessThanDay")),
            })}
          </Text>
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
            <Text type="secondary" style={{ marginTop: 8 }}>{t("limit.tableIntro")}</Text>
            <Table<IngredientLimit>
              columns={columns}
              dataSource={limit.ingredients}
              rowKey="itemId"
              pagination={false}
              size="small"
            />
          </>
        )}
      </Space>
    </Card>
  );
}

import { useMemo } from "react";
import { Drawer, Card, Col, InputNumber, Row, Space, Statistic, Typography } from "antd";
import { useTranslation } from "react-i18next";
import { useSkillProfile } from "../store/skillProfile";
import type { GameData } from "../api/types";
import { computeCalculation, fullBuildSet } from "../domain/tree";
import { lowestAsk, lowestAsks, type Books } from "../domain/orderbook";
import { SummaryPanel } from "./SummaryPanel";
import { FreshnessDot } from "./FreshnessDot";
import { formatISK, formatISKExact } from "../domain/format";
import type { PriceEntry } from "../api/prices";
import { netSale } from "../domain/fees";
import { useSaleFees } from "../store/saleFees";

const { Text } = Typography;

interface Props {
  open: boolean;
  data: GameData;
  books: Books; // order-book snapshot
  editable: boolean; // manual prices on
  itemId: number | null;
  /** The rating's real sell price (7-day deals) when it sells at it; null otherwise. */
  realSellPrice?: number | null;
  priceOverrides: Map<number, number>;
  priceMeta: Map<number, PriceEntry>;
  pricesLoading?: boolean;
  onPriceChange: (itemId: number, price: number) => void;
  onClose: () => void;
}

export function RatingPriceDrawer({
  open,
  data,
  books,
  editable,
  itemId,
  realSellPrice = null,
  priceOverrides,
  priceMeta,
  pricesLoading = false,
  onPriceChange,
  onClose,
}: Props) {
  const { t } = useTranslation();
  const recipe = itemId != null ? data.recipeByItemId.get(itemId) : undefined;
  const { levels: skillLevels } = useSkillProfile();

  const { summary } = useMemo(() => {
    if (itemId == null || !data.recipeByItemId.has(itemId)) {
      return { summary: null };
    }
    const r = computeCalculation({
      data,
      rootItemId: itemId,
      desiredQty: 1,
      levels: skillLevels,
      materialEfficiency: null,
      books,
      priceOverrides,
      auto: false,
      manualBuildSet: fullBuildSet(data, itemId),
    });
    return { summary: r.summary };
  }, [data, books, itemId, priceOverrides, skillLevels]);
  const marketPrices = useMemo(() => lowestAsks(books), [books]);

  const market = itemId != null ? lowestAsk(books, itemId) : undefined;
  const sellOverride = itemId != null ? priceOverrides.get(itemId) : undefined;
  const sell = sellOverride ?? realSellPrice ?? market ?? 0;
  const craftCost = summary?.unitCraftCost ?? 0; // per unit: one run may make several
  const { feeFraction } = useSaleFees();
  const feePct = +(feeFraction * 100).toFixed(1);
  const profit = netSale(sell, feeFraction) - craftCost;

  return (
    <Drawer
      width="min(760px, 100vw)"
      open={open}
      onClose={onClose}
      title={recipe ? t("drawer.pricesTitle", { name: recipe.name }) : t("drawer.prices")}
    >
      {itemId == null || summary == null ? null : (
        <Space direction="vertical" size="large" style={{ width: "100%" }}>
          <Card size="small" title={t("drawer.sellCard")}>
            <Space align="end" wrap size="large">
              <div style={{ display: "inline-flex", flexDirection: "column" }}>
                <Text type="secondary">{t("drawer.yourSellPrice")}</Text>
                {editable ? (
                <InputNumber
                    value={sellOverride ?? market ?? 0}
                    min={0}
                    disabled={pricesLoading}
                    style={{ width: 180 }}
                    formatter={(v) => `${v}`.replace(/\B(?=(\d{3})+(?!\d))/g, " ")}
                    parser={(v) => Number((v ?? "").replace(/\s/g, "")) as number}
                    onChange={(v) => v != null && onPriceChange(itemId, Number(v))}
                  />
                ) : (
                  <Text strong>{market != null ? formatISKExact(market) : t("tree.priceUnknown")}</Text>
                )}
                {sellOverride == null && realSellPrice != null && (
                  <Text type="secondary" style={{ fontSize: 11 }}>
                    {t("drawer.realSellPrice", { value: formatISKExact(realSellPrice) })}
                  </Text>
                )}
                {sellOverride != null && (
                  <Text type="secondary" style={{ fontSize: 11 }}>
                    {t("common.marketValue", { value: market != null ? formatISKExact(market) : "—" })}
                    <FreshnessDot updatedAt={priceMeta.get(itemId)?.updatedAt} />
                  </Text>
                )}
              </div>
            </Space>
            <Row gutter={[16, 16]} style={{ marginTop: 16 }}>
              <Col xs={12} md={8}>
                <Statistic title={t("drawer.craftCost")} value={Math.round(craftCost)} suffix="ISK" />
              </Col>
              <Col xs={12} md={8}>
                <Statistic
                  title={feeFraction > 0 ? t("fees.profitAfterFees", { pct: feePct }) : t("drawer.profit")}
                  value={Math.round(profit)}
                  suffix="ISK"
                  valueStyle={{ color: profit >= 0 ? "#3f8600" : "#cf1322" }}
                />
              </Col>
              <Col xs={12} md={8}>
                <Statistic
                  title={t("drawer.margin")}
                  value={craftCost > 0 ? (profit / craftCost) * 100 : 0}
                  precision={1}
                  suffix="%"
                />
              </Col>
            </Row>
          </Card>

          <Text type="secondary">
            {t("drawer.ingredientsNote", { cost: formatISK(craftCost) })}
          </Text>

          <SummaryPanel
            summary={summary}
            rootItemId={itemId ?? 0}
            rootName={recipe?.name ?? ""}
            onPriceChange={onPriceChange}
            priceOverrides={priceOverrides}
            priceMeta={priceMeta}
            marketPrices={marketPrices}
            pricesLoading={pricesLoading}
            editable={editable}
          />
        </Space>
      )}
    </Drawer>
  );
}

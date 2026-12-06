import {
  Alert,
  Button,
  Card,
  Col,
  Collapse,
  InputNumber,
  Row,
  Space,
  Spin,
  Switch,
  Tooltip,
  Typography,
} from "antd";
import { ReloadOutlined, ThunderboltOutlined } from "@ant-design/icons";
import { ItemSelector } from "../components/ItemSelector";
import { SkillsPanel } from "../components/SkillsPanel";
import { CraftTree } from "../components/CraftTree";
import { SummaryPanel } from "../components/SummaryPanel";
import { ProfitLimitCard } from "../components/ProfitLimitCard";
import { useCalculator } from "../store/useCalculator";
import { useTranslation } from "react-i18next";
import { useState } from "react";
import { saleProfit } from "../domain/fees";
import { effectiveSkillLevel } from "../domain/skills";
import { useSaleFees } from "../store/saleFees";

const { Text } = Typography;

export function CalculatorPage() {
  const calc = useCalculator();
  const { t } = useTranslation();
  const { feeFraction } = useSaleFees();
  const [skillsWarnDismissed, setSkillsWarnDismissed] = useState(false);
  const skillsUnset =
    !!calc.summary &&
    calc.materialEfficiency == null &&
    calc.summary.relevantSkills.some((n) => effectiveSkillLevel(n, calc.skillLevels) === 0);
  const outputPerRun = calc.data?.recipeByItemId.get(calc.rootItemId)?.outputNumber ?? 1;
  const runsNeeded = Math.ceil(Math.max(1, calc.desiredQty) / outputPerRun);
  const producedQty = runsNeeded * outputPerRun;
  const qtyRounded = producedQty !== calc.desiredQty;
  const profitAtDesired = calc.summary
    ? saleProfit(
        calc.summary.sellPrice,
        calc.summary.feasible ? calc.summary.unitCraftCost : null,
        calc.desiredQty,
        feeFraction,
      )
    : null;

  return (
    <>
      {calc.loading && (
        <div style={{ textAlign: "center", padding: 80 }}>
          <Spin size="large" tip={t("calc.loading")}>
            <div style={{ padding: 40 }} />
          </Spin>
        </div>
      )}

      {calc.error && (
        <Alert
          type="error"
          message={t("common.loadErrorTitle")}
          description={calc.error}
          action={
            <Button onClick={calc.refresh} icon={<ReloadOutlined />}>
              {t("common.retry")}
            </Button>
          }
          showIcon
        />
      )}

      {calc.data && (
        <Space direction="vertical" size="large" style={{ width: "100%" }}>
          <Card size="small">
            <Space wrap align="center" size="large">
              <Space direction="vertical" size={2}>
                <Text type="secondary">{t("calc.item")}</Text>
                <ItemSelector
                  data={calc.data}
                  value={calc.rootItemId}
                  onChange={calc.setRootItemId}
                />
              </Space>
              <Space direction="vertical" size={2}>
                <Text type="secondary">{t("calc.quantity")}</Text>
                <InputNumber
                  min={1}
                  step={outputPerRun}
                  value={calc.desiredQty}
                  onChange={(v) => calc.setDesiredQty(Number(v) || 1)}
                />
                {outputPerRun > 1 && (
                  // One run makes several units: 1..N all need the same single run.
                  <Tooltip title={qtyRounded ? t("calc.runsRounded", { produced: producedQty }) : undefined}>
                    <Text type={qtyRounded ? "warning" : "secondary"} style={{ fontSize: 12 }}>
                      {t("calc.runsNote", { out: outputPerRun, runs: runsNeeded, produced: producedQty })}
                    </Text>
                  </Tooltip>
                )}
              </Space>
              <Space direction="vertical" size={2}>
                <Tooltip title={t("production.linesHint")}>
                  <Text type="secondary">{t("production.lines")}</Text>
                </Tooltip>
                <InputNumber
                  min={1}
                  max={50}
                  precision={0}
                  value={calc.productionLines}
                  onChange={(v) => calc.setProductionLines(Number(v) || 1)}
                />
              </Space>
              <Space direction="vertical" size={2}>
                <Text type="secondary">
                  <ThunderboltOutlined /> {t("calc.autoOptimize")}
                </Text>
                <Tooltip title={t("calc.autoTooltip")}>
                  <Switch
                    checked={calc.auto}
                    onChange={calc.setAuto}
                    checkedChildren={t("calc.auto")}
                    unCheckedChildren={t("calc.manual")}
                  />
                </Tooltip>
              </Space>
            </Space>
          </Card>

          {calc.ordersFailed > 0 && (
            <Alert type="warning" showIcon message={t("calc.ordersFailed", { count: calc.ordersFailed })} />
          )}
          {calc.ordersLoadingMore > 0 && calc.tree && (
            <Alert
              type="info"
              showIcon
              icon={<Spin size="small" />}
              message={t("calc.ordersMore", { count: calc.ordersLoadingMore })}
            />
          )}
          {skillsUnset && !skillsWarnDismissed && (
            <Alert
              type="warning"
              showIcon
              closable
              onClose={() => setSkillsWarnDismissed(true)}
              message={t("limit.skillsUnset")}
              action={
                <Button size="small" type="primary" onClick={calc.resetSkills}>
                  {t("skills.allMax")}
                </Button>
              }
            />
          )}
          {!calc.data.recipeByItemId.has(calc.rootItemId) ? (
            <Alert type="warning" showIcon message={t("calc.noBlueprint")} />
          ) : !calc.tree || !calc.summary ? (
            <div style={{ textAlign: "center", padding: 60 }}>
              <Spin
                size="large"
                tip={t("calc.ordersLoading", {
                  done: calc.ordersTotal - calc.ordersPending,
                  total: calc.ordersTotal,
                })}
              >
                <div style={{ padding: 40 }} />
              </Spin>
            </div>
          ) : (
            <Row gutter={[16, 16]}>
              <Col xs={24} xl={5}>
                <Card title={t("calc.skillsTitle")} size="small">
                  <SkillsPanel
                    data={calc.data}
                    relevantSkills={calc.summary.relevantSkills}
                    skillLevels={calc.skillLevels}
                    onChange={calc.setSkillLevel}
                    onReset={calc.resetSkills}
                    materialEfficiency={calc.materialEfficiency}
                    onMaterialEfficiencyChange={calc.setMaterialEfficiency}
                    capComponentCostReduction={calc.capComponentCostReduction}
                    onCapComponentCostReductionChange={calc.setCapComponentCostReduction}
                  />
                </Card>
              </Col>
              <Col xs={24} xl={19}>
                <Space direction="vertical" size="large" style={{ width: "100%" }}>
                  <SummaryPanel
                    summary={calc.summary}
                    rootItemId={calc.rootItemId}
                    rootName={calc.tree.name}
                    onPriceChange={calc.setPriceOverride}
                    priceOverrides={calc.priceOverrides}
                    priceMeta={calc.priceMeta}
                    marketPrices={calc.marketPrices}
                    pricesLoading={calc.pricesLoading}
                    editable={calc.manualPrices}
                    desiredQty={calc.desiredQty}
                    productionLines={calc.productionLines}
                    afterStats={
                      calc.profitLimit && (
                        <ProfitLimitCard
                          limit={calc.profitLimit}
                          desiredQty={calc.desiredQty}
                          profitAtDesired={profitAtDesired}
                          onApply={calc.setDesiredQty}
                          salesPerDay={calc.finishedSalesPerDay}
                          productionLines={calc.productionLines}
                          loadingMore={calc.ordersLoadingMore > 0 && calc.profitLimit.needsMore.size > 0}
                        />
                      )
                    }
                  />
                  <Collapse
                    items={[
                      {
                        key: "tree",
                        label: t("calc.craftTree"),
                        children: (
                          <CraftTree
                            tree={calc.tree}
                            rootItemId={calc.rootItemId}
                            auto={calc.auto}
                            onToggleBuild={calc.toggleBuild}
                            onPriceChange={calc.setPriceOverride}
                            priceOverrides={calc.priceOverrides}
                            priceMeta={calc.priceMeta}
                            marketPrices={calc.marketPrices}
                            pricesLoading={calc.pricesLoading}
                            editable={calc.manualPrices}
                          />
                        ),
                      },
                    ]}
                  />
                </Space>
              </Col>
            </Row>
          )}
        </Space>
      )}
    </>
  );
}

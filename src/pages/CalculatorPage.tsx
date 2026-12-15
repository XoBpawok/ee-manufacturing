import { Alert, Button, Card, Col, Collapse, InputNumber, Row, Space, Spin, Tag, Tooltip, Typography } from "antd";
import { CloseOutlined, ExperimentOutlined, ReloadOutlined, ThunderboltOutlined } from "@ant-design/icons";
import { ItemSelector } from "../components/ItemSelector";
import { SkillsPanel } from "../components/SkillsPanel";
import { CraftTree } from "../components/CraftTree";
import { SummaryPanel } from "../components/SummaryPanel";
import { ProfitLimitCard } from "../components/ProfitLimitCard";
import { FacilityBadge } from "../components/FacilityBadge";
import { SaveBatchButton } from "../components/SaveBatchButton";
import { useCalculator } from "../store/useCalculator";
import { useTranslation } from "react-i18next";
import { useCallback, useState } from "react";
import { Link } from "react-router-dom";
import { saleProfit } from "../domain/fees";
import { effectiveSkillLevel } from "../domain/skills";
import { formatQuantity } from "../domain/format";
import { useSaleFees } from "../store/saleFees";

const { Text } = Typography;

// Calculator's skills side panel: hidden by default (skills rarely change), choice remembered.
const SKILLS_PANEL_KEY = "ec-manufacturing:calcSkillsPanel:v1";

function useSkillsPanelOpen(): [boolean, (open: boolean) => void] {
  const [open, setOpen] = useState(() => {
    try {
      return localStorage.getItem(SKILLS_PANEL_KEY) === "1";
    } catch {
      return false;
    }
  });
  const set = useCallback((v: boolean) => {
    setOpen(v);
    try {
      localStorage.setItem(SKILLS_PANEL_KEY, v ? "1" : "0");
    } catch {
      // ignore
    }
  }, []);
  return [open, set];
}

export function CalculatorPage() {
  const calc = useCalculator();
  const { t } = useTranslation();
  const { feeFraction } = useSaleFees();
  const [skillsWarnDismissed, setSkillsWarnDismissed] = useState(false);
  const [skillsOpen, setSkillsOpen] = useSkillsPanelOpen();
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
                <ItemSelector data={calc.data} value={calc.rootItemId} onChange={calc.setRootItemId} />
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
                <Text type="secondary">{t("calc.skillsTitle")}</Text>
                <Button
                  icon={<ExperimentOutlined />}
                  type={skillsOpen ? "primary" : "default"}
                  danger={calc.customSkills}
                  onClick={() => setSkillsOpen(!skillsOpen)}
                >
                  {skillsOpen ? t("calc.skillsHide") : t("calc.skillsShow")}
                  {calc.customSkills && ` · ${t("calc.skillsCustomTag")}`}
                </Button>
              </Space>
              {calc.data && <FacilityBadge data={calc.data} itemId={calc.rootItemId} />}
              <SaveBatchButton
                tree={calc.tree}
                summary={calc.summary}
                books={calc.books}
                priceOverrides={calc.priceOverrides}
                itemId={calc.rootItemId}
                ordersPending={calc.ordersPending}
              />
              {!calc.auto && (
                <Tooltip title={t("calc.autoTooltip")}>
                  <Tag color="orange" icon={<ThunderboltOutlined />}>
                    {t("calc.autoOff")}
                  </Tag>
                </Tooltip>
              )}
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
                <Link to="/skills">
                  <Button size="small" type="primary">
                    {t("skills.editProfile")}
                  </Button>
                </Link>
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
              {skillsOpen && (
                <Col xs={{ span: 24, order: 2 }} xl={{ span: 5, order: 1 }}>
                  <Card
                    title={t("calc.skillsTitle")}
                    size="small"
                    extra={
                      <Button
                        type="text"
                        size="small"
                        icon={<CloseOutlined />}
                        aria-label={t("calc.skillsHide")}
                        onClick={() => setSkillsOpen(false)}
                      />
                    }
                  >
                    <SkillsPanel
                      data={calc.data}
                      relevantSkills={calc.summary.relevantSkills}
                      skillLevels={calc.skillLevels}
                      onChange={calc.setSkillLevel}
                      customSkills={calc.customSkills}
                      onMax={calc.maxSkills}
                      onUseProfile={calc.useProfileSkills}
                      materialEfficiency={calc.materialEfficiency}
                      onMaterialEfficiencyChange={calc.setMaterialEfficiency}
                    />
                  </Card>
                </Col>
              )}
              <Col xs={{ span: 24, order: 1 }} xl={{ span: skillsOpen ? 19 : 24, order: 2 }}>
                <Space direction="vertical" size="large" style={{ width: "100%" }}>
                  <SummaryPanel
                    summary={calc.summary}
                    rootItemId={calc.rootItemId}
                    rootName={calc.tree.name}
                    onPriceChange={calc.setPriceOverride}
                    priceOverrides={calc.priceOverrides}
                    priceMeta={calc.priceMeta}
                    marketPrices={calc.marketPrices}
                    corpTake={calc.corpTake}
                    pricesLoading={calc.pricesLoading}
                    editable={calc.manualPrices}
                    desiredQty={calc.desiredQty}
                    productionLines={calc.productionLines}
                    salesPerDay={calc.finishedSalesPerDay}
                    supply={calc.finishedSupply}
                    afterStats={
                      calc.profitLimit && (
                        <ProfitLimitCard
                          limit={calc.profitLimit}
                          desiredQty={calc.desiredQty}
                          profitAtDesired={profitAtDesired}
                          onApply={calc.setDesiredQty}
                          salesPerDay={calc.finishedSalesPerDay}
                          supply={calc.finishedSupply}
                          productionLines={calc.productionLines}
                          loadingMore={calc.ordersLoadingMore > 0 && calc.profitLimit.needsMore.size > 0}
                        />
                      )
                    }
                  />
                  <Collapse
                    defaultActiveKey={["tree"]}
                    items={[
                      {
                        key: "tree",
                        label: t("calc.craftTree"),
                        children: (
                          <>
                            {(calc.ownedRelevant.size > 0 || calc.ownedMarks.size > 0) && (
                              <OwnedSummary
                                owned={calc.ownedRelevant}
                                used={calc.summary.ownedUsed}
                                names={calc.data.nameByItemId}
                                marks={calc.ownedMarks.size}
                                onClear={calc.clearOwnedMarks}
                              />
                            )}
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
                              onOpenItem={calc.setRootItemId}
                              ownedMarks={calc.ownedMarks}
                              stockOwned={calc.stockOwned}
                              onOwnedChange={calc.setOwnedMark}
                            />
                          </>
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

/** Above the tree: how many owned items the calculation takes, which it leaves unused, clear the marks. */
function OwnedSummary({
  owned,
  used,
  names,
  marks,
  onClear,
}: {
  owned: Map<number, number>;
  used: Map<number, number>;
  names: Map<number, string> | undefined;
  marks: number;
  onClear: () => void;
}) {
  const { t } = useTranslation();
  const unused = [...owned]
    .map(([id, qty]) => [id, qty - (used.get(id) ?? 0)] as const)
    .filter(([, left]) => left > 0)
    .map(([id, left]) => `${names?.get(id) ?? `#${id}`} ×${formatQuantity(left)}`);
  return (
    <Space wrap size="small" style={{ marginBottom: 8 }}>
      <Text>{t("calc.ownedSummary", { count: used.size })}</Text>
      {unused.length > 0 && <Text type="secondary">· {t("calc.ownedUnused", { list: unused.join(", ") })}</Text>}
      {marks > 0 && (
        <Button size="small" onClick={onClear}>
          {t("calc.ownedClear")}
        </Button>
      )}
    </Space>
  );
}

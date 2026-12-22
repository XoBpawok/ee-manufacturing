import { Alert, Button, Card, InputNumber, Space, Spin, Table, Typography } from "antd";
import { useTranslation } from "react-i18next";
import type { SkillMeta } from "../api/skillMeta";
import { formatQuantity } from "../domain/format";
import { formatISKShort } from "../domain/shortNumber";
import type { SkillPlanStep } from "../domain/skillPlan";
import { useFreeSp } from "../store/freeSp";
import { MAX_PRODUCTION_LINES } from "../store/productionLines";
import { useSkillPlan } from "../store/useSkillPlan";
import { useSkillProfile } from "../store/skillProfile";
import type { SkillsValueSource } from "../store/useSkillsValueInput";

const { Text, Paragraph } = Typography;

function StepSkills({ step }: { step: SkillPlanStep }) {
  return (
    <>
      {step.changes.map((c) => (
        <div key={c.name}>
          {c.name}{" "}
          <Text strong>
            {c.from} → {c.to}
          </Text>
        </div>
      ))}
    </>
  );
}

/**
 * «What to train now»: the unspent SP → the training that adds the most profit per day.
 * `embedded`: the page itself has the line fields and the profile / market warnings.
 */
export function SkillPlanCard({
  source,
  meta,
  embedded = false,
}: {
  source: SkillsValueSource;
  meta: SkillMeta | null;
  embedded?: boolean;
}) {
  const { t } = useTranslation();
  const { isSet, profiles } = useSkillProfile();
  const [sp, setSp] = useFreeSp(profiles.activeId);
  const { input, loadError, loaded, hasBooks, lines, setLines, revLines, setRevLines } = source;
  const { plan, done, error, run, stop } = useSkillPlan();
  const running = done != null;
  const ranksMissing = meta != null && meta.rankByName.size === 0;

  // The plan is for the SP, levels, prices and lines it was started with.
  const stale =
    plan != null &&
    (plan.input.budget !== (sp ?? 0) ||
      plan.input.levels !== input?.levels ||
      plan.input.books !== input.books ||
      plan.input.data !== input.data ||
      plan.input.priceOverrides !== input.priceOverrides ||
      plan.input.saleFee !== input.saleFee ||
      plan.input.manLines !== input.manLines ||
      plan.input.revLines !== input.revLines);
  const result = plan?.result;

  let spent = 0;
  const rows = (result?.steps ?? []).map((step, i) => ({ key: i, n: i + 1, step, total: (spent += step.sp) }));

  return (
    <Card size="small" title={t("skillPlan.title")}>
      <Paragraph type="secondary" style={{ marginBottom: 12 }}>
        {t("skillPlan.hint")}
      </Paragraph>
      {!embedded && !isSet && profiles.ready && (
        <Alert type="warning" showIcon style={{ marginBottom: 12 }} message={t("skillPlan.profileWarning")} />
      )}
      <Space wrap size="middle">
        <Space>
          <Text>{t("skillPlan.freeSp")}</Text>
          <InputNumber<number>
            min={0}
            precision={0}
            step={100_000}
            value={sp}
            onChange={setSp}
            formatter={(v) => String(v ?? "").replace(/\B(?=(\d{3})+(?!\d))/g, " ")}
            parser={(v) => Number((v ?? "").replace(/\D/g, ""))}
            style={{ width: 160 }}
          />
        </Space>
        {!embedded && (
          <>
            <Space>
              <Text>{t("skillsValue.manLines")}</Text>
              <InputNumber
                min={1}
                max={MAX_PRODUCTION_LINES}
                value={lines}
                onChange={(v) => v != null && setLines(v)}
              />
            </Space>
            <Space>
              <Text>{t("skillsValue.revLines")}</Text>
              <InputNumber
                min={1}
                max={MAX_PRODUCTION_LINES}
                value={revLines}
                onChange={(v) => v != null && setRevLines(v)}
              />
            </Space>
          </>
        )}
        {running ? (
          <Space>
            <Button onClick={stop}>{t("skillPlan.stop")}</Button>
            <Spin size="small" />
            <Text type="secondary">{t("skillPlan.computing", { done })}</Text>
          </Space>
        ) : (
          <Button
            type="primary"
            disabled={!input || !profiles.ready || !sp || ranksMissing}
            loading={!loaded && !loadError}
            onClick={() => input && sp && run({ ...input, budget: sp })}
          >
            {t("skillPlan.run")}
          </Button>
        )}
      </Space>

      <Space direction="vertical" size="middle" style={{ width: "100%", marginTop: 12 }}>
        {(error || (loadError && !embedded)) && (
          <Alert type="error" showIcon message={t("skillsValue.error", { message: error ?? loadError })} />
        )}
        {!embedded && loaded && !hasBooks && <Alert type="warning" showIcon message={t("skillsValue.noBooks")} />}
        {ranksMissing && <Alert type="warning" showIcon message={t("skillPlan.noRanks")} />}
        {result && (
          <div style={{ opacity: stale || running ? 0.45 : 1 }}>
            {stale && !running && (
              <Paragraph>
                <Text strong>{t("skillPlan.stale")}</Text>
              </Paragraph>
            )}
            {rows.length > 0 ? (
              <>
                <Paragraph>
                  {t("skillPlan.summary", {
                    before: formatISKShort(result.before),
                    after: formatISKShort(result.after),
                    gain: formatISKShort(result.after - result.before),
                    used: formatQuantity(result.spUsed),
                    left: formatQuantity(result.spLeft),
                  })}
                </Paragraph>
                <Table
                  size="small"
                  dataSource={rows}
                  pagination={{ pageSize: 15, hideOnSinglePage: true, showSizeChanger: false }}
                  scroll={{ x: "max-content" }}
                  columns={[
                    { title: "#", dataIndex: "n", width: 48 },
                    { title: t("skillPlan.col.train"), render: (_, r) => <StepSkills step={r.step} /> },
                    { title: "SP", align: "right", render: (_, r) => formatQuantity(r.step.sp) },
                    { title: t("skillPlan.col.total"), align: "right", render: (_, r) => formatQuantity(r.total) },
                    {
                      title: t("skillsValue.col.gain"),
                      align: "right",
                      render: (_, r) => <Text type="success">+{formatISKShort(r.step.gain)}</Text>,
                    },
                    {
                      title: t("skillsValue.col.perSp"),
                      align: "right",
                      render: (_, r) => formatISKShort((r.step.gain / r.step.sp) * 100_000),
                    },
                  ]}
                />
              </>
            ) : (
              <Paragraph>{t("skillPlan.nothing")}</Paragraph>
            )}
            {result.next && (
              <Alert
                type="info"
                style={{ marginTop: 12 }}
                message={t("skillPlan.next", {
                  sp: formatQuantity(result.next.sp),
                  missing: formatQuantity(result.next.sp - result.spLeft),
                  gain: formatISKShort(result.next.gain),
                })}
                description={<StepSkills step={result.next} />}
              />
            )}
          </div>
        )}
      </Space>
    </Card>
  );
}

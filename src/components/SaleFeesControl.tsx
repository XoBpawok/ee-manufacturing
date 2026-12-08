import { InputNumber, Popover, Radio, Space, Switch, Tooltip, Typography } from "antd";
import { SettingOutlined } from "@ant-design/icons";
import { useTranslation } from "react-i18next";
import { useSaleFees } from "../store/saleFees";
import { saleFeeFraction } from "../domain/fees";

const { Text } = Typography;

function PctInput({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  return (
    <InputNumber
      size="small"
      min={0}
      max={100}
      step={0.5}
      value={value}
      suffix="%"
      style={{ width: 110 }}
      onChange={(v) => v != null && onChange(Number(v))}
    />
  );
}

/** Header switch "Selling fees" + popover with the rates (persisted in localStorage). */
export function SaleFeesControl() {
  const { t } = useTranslation();
  const { fees, setFees } = useSaleFees();
  const market = fees.channel === "market";
  // Rate of the chosen channel, shown even while fees are off.
  const pct = +(saleFeeFraction({ ...fees, enabled: true }) * 100).toFixed(1);

  const content = (
    <Space direction="vertical" size="middle" style={{ width: 300 }}>
      <Text type="secondary" style={{ fontSize: 12 }}>
        {t("fees.hint")}
      </Text>
      <Radio.Group
        size="small"
        value={fees.channel}
        onChange={(e) => setFees({ channel: e.target.value })}
        optionType="button"
        options={[
          { value: "market", label: t("fees.market") },
          { value: "contract", label: t("fees.contract") },
        ]}
      />
      {market ? (
        <>
          <Space style={{ justifyContent: "space-between", width: "100%" }}>
            <Text>{t("fees.salesTax")}</Text>
            <PctInput value={fees.salesTaxPct} onChange={(v) => setFees({ salesTaxPct: v })} />
          </Space>
          <Space style={{ justifyContent: "space-between", width: "100%" }}>
            <Text>{t("fees.broker")}</Text>
            <PctInput value={fees.brokerPct} onChange={(v) => setFees({ brokerPct: v })} />
          </Space>
        </>
      ) : (
        <Space style={{ justifyContent: "space-between", width: "100%" }}>
          <Text>{t("fees.contractFee")}</Text>
          <PctInput value={fees.contractPct} onChange={(v) => setFees({ contractPct: v })} />
        </Space>
      )}
      <Space style={{ justifyContent: "space-between", width: "100%" }}>
        <Tooltip title={t("fees.undercutHint")}>
          <Text>{t("fees.undercut")}</Text>
        </Tooltip>
        <InputNumber
          size="small"
          min={0}
          max={50}
          step={0.5}
          value={fees.undercutPct}
          suffix="%"
          style={{ width: 110 }}
          onChange={(v) => v != null && setFees({ undercutPct: Number(v) })}
        />
      </Space>
      <Text type="secondary" style={{ fontSize: 12 }}>
        {t("fees.total", { pct })}
        {!fees.enabled && ` · ${t("fees.off")}`}
      </Text>
    </Space>
  );

  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 8,
        color: "rgba(255,255,255,0.85)",
        whiteSpace: "nowrap",
      }}
    >
      <Switch size="small" checked={fees.enabled} onChange={(on) => setFees({ enabled: on })} />
      <Popover title={t("fees.title")} content={content} trigger="click" placement="bottomRight">
        <span style={{ cursor: "pointer", display: "inline-flex", alignItems: "center", gap: 6 }}>
          {fees.enabled ? t("fees.labelOn", { pct }) : t("fees.label")}
          <SettingOutlined />
        </span>
      </Popover>
    </span>
  );
}

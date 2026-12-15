import { LoadingOutlined, SettingOutlined, WarningOutlined } from "@ant-design/icons";
import { Popover, Radio, Space, Switch, Typography } from "antd";
import { useTranslation } from "react-i18next";
import { CORP_SHEET_URL } from "../api/corpStock";
import { useCorpStockSwitch } from "../store/corpStock";

const { Text } = Typography;

/** Header switch "Corp market" + popover: how corp stock competes with the market, sheet status. */
export function CorpStockControl() {
  const { t } = useTranslation();
  const { enabled, setEnabled, mode, setMode, state, reload } = useCorpStockSwitch();
  const stocked = state.status === "ok" ? state.sheet.rows.filter((r) => r.price > 0 && r.quantity > 0).length : 0;
  const status =
    state.status === "idle"
      ? null
      : state.status === "loading"
        ? t("corp.loading")
        : state.status === "error"
          ? t("corp.error", { error: state.error })
          : state.sheet.updatedAt
            ? t("corp.loaded", { count: stocked, updated: state.sheet.updatedAt })
            : t("corp.loadedNoDate", { count: stocked });

  const content = (
    <Space direction="vertical" size="middle" style={{ width: 320 }}>
      <Text type="secondary" style={{ fontSize: 12 }}>
        {t("corp.hint")}
      </Text>
      <Radio.Group value={mode} onChange={(e) => setMode(e.target.value)}>
        <Space direction="vertical">
          <Radio value="tie">
            {t("corp.modeTie")}
            <div>
              <Text type="secondary" style={{ fontSize: 12 }}>
                {t("corp.modeTieHint")}
              </Text>
            </div>
          </Radio>
          <Radio value="always">
            {t("corp.modeAlways")}
            <div>
              <Text type="secondary" style={{ fontSize: 12 }}>
                {t("corp.modeAlwaysHint")}
              </Text>
            </div>
          </Radio>
        </Space>
      </Radio.Group>
      {status && (
        <Text type={state.status === "error" ? "warning" : "secondary"} style={{ fontSize: 12 }}>
          {status}
        </Text>
      )}
      <Text style={{ fontSize: 12 }}>
        <a href={CORP_SHEET_URL} target="_blank" rel="noreferrer">
          {t("corp.sheet")}
        </a>
        {enabled && state.status !== "loading" && (
          <>
            {" · "}
            <a onClick={reload}>{t("corp.reload")}</a>
          </>
        )}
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
      <Switch size="small" checked={enabled} onChange={setEnabled} />
      <Popover title={t("corp.title")} content={content} trigger="click" placement="bottomRight">
        <span style={{ cursor: "pointer", display: "inline-flex", alignItems: "center", gap: 6 }}>
          {enabled && mode === "always" ? t("corp.switchAlways") : t("corp.switch")}
          {enabled && state.status === "loading" && <LoadingOutlined />}
          {enabled && state.status === "error" && <WarningOutlined style={{ color: "#faad14" }} />}
          <SettingOutlined />
        </span>
      </Popover>
    </span>
  );
}

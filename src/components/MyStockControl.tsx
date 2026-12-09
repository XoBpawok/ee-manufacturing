import { InboxOutlined } from "@ant-design/icons";
import { Switch, Tooltip } from "antd";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { useMyStock } from "../store/myStock";

/** Header switch "My stock": the calculator takes owned items free of charge; the label opens #/stock. */
export function MyStockControl() {
  const { t } = useTranslation();
  const { enabled, setEnabled, stock } = useMyStock();
  return (
    <Tooltip title={t("stock.switchHint", { count: stock.size })}>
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
        <Link to="/stock" style={{ color: "inherit", display: "inline-flex", alignItems: "center", gap: 6 }}>
          {t("stock.switch")}
          <InboxOutlined />
        </Link>
      </span>
    </Tooltip>
  );
}

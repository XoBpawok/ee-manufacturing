import { Tooltip, Typography } from "antd";
import { useTranslation } from "react-i18next";
import { batchDays, formatDayRange, type SupplyInfo } from "../domain/supply";
import { formatQuantity } from "../domain/format";

const { Text } = Typography;

/** «A batch of N sells in ≈ X–Y days (Z on the market)»; nothing when sales or supply are unknown. */
export function BatchDays({
  qty,
  supply,
  salesPerDay,
  type = "secondary",
}: {
  qty: number;
  supply: SupplyInfo | null;
  salesPerDay: number | null;
  type?: "secondary" | "warning";
}) {
  const { t } = useTranslation();
  const range = batchDays(qty, supply, salesPerDay);
  if (!range || !supply) return null;
  return (
    <Tooltip title={t("calc.batchDaysHint")}>
      <Text type={type} style={{ fontSize: 12, display: "block" }}>
        {t("calc.batchDays", {
          qty: formatQuantity(qty),
          days: formatDayRange(range),
          units: `${supply.atLeast ? "≥ " : ""}${formatQuantity(supply.units)}`,
        })}
      </Text>
    </Tooltip>
  );
}

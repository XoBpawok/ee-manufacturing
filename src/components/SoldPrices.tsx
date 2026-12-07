import { Typography } from "antd";
import { useTranslation } from "react-i18next";
import type { SalePrices } from "../domain/sales";
import { formatISK } from "../domain/format";

const { Text } = Typography;

const WINDOW_KEYS = ["market.win1", "market.win7", "market.win30"] as const;
/** Window compared with the current cheapest order: 7 days, else 30, else 24 h. */
const COMPARE_ORDER = [1, 2, 0];

/**
 * Prices tracked units sold at (per window: average, lowest–highest) and how the 7-day
 * average compares with the cheapest order now — tells whether sales happen at the listed
 * price or only after undercutting.
 */
export function SoldPrices({
  prices,
  currentSell,
  inTooltip = false,
}: {
  prices: (SalePrices | null)[];
  currentSell?: number | null;
  /** Light text on the dark tooltip background instead of secondary grey. */
  inTooltip?: boolean;
}) {
  const { t } = useTranslation();
  const cmp = COMPARE_ORDER.find((i) => prices[i] != null);
  const ref = cmp == null ? null : prices[cmp];
  const diff = ref && currentSell && currentSell > 0 ? ref.avg / currentSell - 1 : null;
  const type = inTooltip ? undefined : "secondary";
  const style = inTooltip ? { fontSize: 12, color: "inherit" } : { fontSize: 12 };
  return (
    <div style={{ display: "flex", flexDirection: "column" }}>
      <Text type={type} style={{ ...style, fontWeight: 500 }}>
        {t("market.soldPrices")}
      </Text>
      {prices.map((p, i) =>
        p == null ? null : (
          <Text key={i} type={type} style={style}>
            {t(p.max > p.min ? "market.soldPriceRange" : "market.soldPriceAvg", {
              window: t(WINDOW_KEYS[i]),
              avg: formatISK(p.avg),
              min: formatISK(p.min),
              max: formatISK(p.max),
            })}
          </Text>
        ),
      )}
      {diff != null && cmp != null && (
        <Text type={type} style={style}>
          {Math.abs(diff) < 0.01
            ? t("market.soldVsSellSame", { window: t(WINDOW_KEYS[cmp]) })
            : t(diff < 0 ? "market.soldVsSellBelow" : "market.soldVsSellAbove", {
                window: t(WINDOW_KEYS[cmp]),
                pct: Math.round(Math.abs(diff) * 100),
              })}
        </Text>
      )}
    </div>
  );
}

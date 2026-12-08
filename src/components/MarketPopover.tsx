import { useEffect, useState } from "react";
import { Alert, Button, Popover, Spin, Table, Tooltip, Typography } from "antd";
import { ShopOutlined } from "@ant-design/icons";
import { useTranslation } from "react-i18next";
import { fetchSellOrders, fetchStationNames, RateLimitedError, type OrderBookSnapshot } from "../api/orderbook";
import { fillFromOrders, salesPerDay, soldFromOrder, type SellOrder } from "../domain/orderbook";
import { loadSales } from "../api/sales";
import { soldPrices, soldUnits, type SalesData } from "../domain/sales";
import { SoldPrices } from "./SoldPrices";
import { MarketHistoryModal, type MarketHistoryTarget } from "./MarketHistoryModal";
import { formatISK, formatISKExact, formatQuantity, formatSalesPerDay } from "../domain/format";

const { Text } = Typography;
const TOP_N = 3;

interface Props {
  itemId: number;
  name: string;
  /** Units the calculation needs; enables the "can I buy that many" line. */
  needed?: number;
  /** Price the calculation uses (weekly average or override), for comparison. */
  calcPrice?: number;
  /** calcPrice is a manual override, not the market weekly average. */
  calcPriceOverridden?: boolean;
}

/** Shop icon that opens the top live sell orders for an item. */
export function MarketPopover({ itemId, name, needed, calcPrice, calcPriceOverridden }: Props) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [deals, setDeals] = useState<MarketHistoryTarget | null>(null);
  return (
    <>
      <MarketHistoryModal target={deals} onClose={() => setDeals(null)} />
      <Popover
        open={open}
        onOpenChange={setOpen}
        trigger="click"
        destroyOnHidden
        title={
          <span>
            {name} · <Text type="secondary">{t("market.title")}</Text>
          </span>
        }
        content={
          open ? (
            <MarketContent
              itemId={itemId}
              needed={needed}
              calcPrice={calcPrice}
              calcPriceOverridden={calcPriceOverridden}
              onShowDeals={(currentSell) => {
                // The modal lives outside the popover: a click in it would close (and destroy) the popover.
                setOpen(false);
                setDeals({ itemId, name, currentSell });
              }}
            />
          ) : null
        }
      >
        <Tooltip title={t("history.open")}>
          <Button
            type="text"
            size="small"
            icon={<ShopOutlined />}
            onClick={(e) => e.stopPropagation()}
            aria-label={t("history.open")}
          />
        </Tooltip>
      </Popover>
    </>
  );
}

type State =
  | { status: "loading" }
  | { status: "error"; rateLimited: boolean }
  | { status: "ok"; book: OrderBookSnapshot; stations: Record<string, string> };

function MarketContent({
  itemId,
  needed,
  calcPrice,
  calcPriceOverridden,
  onShowDeals,
}: Omit<Props, "name"> & { onShowDeals: (currentSell: number) => void }) {
  const { t } = useTranslation();
  const [state, setState] = useState<State>({ status: "loading" });
  const [salesData, setSalesData] = useState<SalesData | null>(null);

  useEffect(() => {
    let alive = true;
    void loadSales().then((s) => alive && setSalesData(s));
    setState({ status: "loading" });
    Promise.all([fetchSellOrders(itemId), fetchStationNames()])
      .then(([book, stations]) => alive && setState({ status: "ok", book, stations }))
      .catch((err) => alive && setState({ status: "error", rateLimited: err instanceof RateLimitedError }));
    return () => {
      alive = false;
    };
  }, [itemId]);

  if (state.status === "loading") {
    return (
      <div style={{ width: 460, textAlign: "center", padding: 16 }}>
        <Spin />
      </div>
    );
  }
  if (state.status === "error") {
    return (
      <Alert
        style={{ width: 460 }}
        type="warning"
        showIcon
        message={state.rateLimited ? t("market.rateLimited") : t("market.error")}
      />
    );
  }

  const { book, stations } = state;
  if (book.orders.length === 0) {
    return (
      <div style={{ width: 460 }}>
        <Text type="secondary">{t("market.noOrders")}</Text>
      </div>
    );
  }

  const top = book.orders.slice(0, TOP_N);
  const sales = salesPerDay(book, Date.now());
  const sold = soldUnits(salesData, itemId);
  const soldAt = soldPrices(salesData, itemId);
  const qty = (n: number) => (Number.isFinite(n) ? formatQuantity(n) : "∞");

  return (
    <div style={{ width: 520, display: "flex", flexDirection: "column", gap: 8 }}>
      <Table<SellOrder>
        size="small"
        pagination={false}
        rowKey="id"
        dataSource={top}
        columns={[
          {
            title: t("market.price"),
            key: "price",
            align: "right",
            render: (_, o) => <span style={{ whiteSpace: "nowrap" }}>{formatISKExact(o.price)}</span>,
          },
          {
            title: t("market.available"),
            key: "remaining",
            align: "right",
            render: (_, o) => (o.npc ? <Tooltip title={t("market.npc")}>∞ NPC</Tooltip> : qty(o.remaining)),
          },
          {
            title: <Tooltip title={t("market.soldHint")}>{t("market.sold")}</Tooltip>,
            key: "sold",
            align: "right",
            render: (_, o) => (o.npc ? "—" : `${formatQuantity(soldFromOrder(o))} / ${qty(o.entered)}`),
          },
          {
            title: t("market.station"),
            key: "station",
            ellipsis: true,
            render: (_, o) => {
              const s = stations[String(o.stationId)] ?? String(o.stationId);
              return (
                <Tooltip title={s}>
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    {s}
                  </Text>
                </Tooltip>
              );
            },
          },
        ]}
      />
      {needed != null && needed > 0 && (
        <FillLine book={book} needed={needed} calcPrice={calcPrice} calcPriceOverridden={calcPriceOverridden} />
      )}
      {sold && (
        <Tooltip title={t("rating.soldHint")}>
          <Text type="secondary" style={{ fontSize: 12 }}>
            {t("market.sold30", {
              day: formatQuantity(sold[0]),
              week: formatQuantity(sold[1]),
              month: formatQuantity(sold[2]),
            })}
          </Text>
        </Tooltip>
      )}
      {soldAt && (
        <Tooltip title={t("market.soldPricesHint")}>
          <div>
            <SoldPrices prices={soldAt} currentSell={top[0].price} />
          </div>
        </Tooltip>
      )}
      <Button
        type="link"
        size="small"
        style={{ alignSelf: "flex-start", padding: 0 }}
        onClick={() => onShowDeals(top[0].price)}
      >
        {t("history.open")}
      </Button>
      {sales != null && (
        <Tooltip title={t("rating.salesPerDayHint")}>
          <Text type="secondary" style={{ fontSize: 12 }}>
            {t("market.salesPerDay", { value: formatSalesPerDay(sales) })}
          </Text>
        </Tooltip>
      )}
      <Text type="secondary" style={{ fontSize: 11 }}>
        {t(book.hasMore ? "market.totalsMore" : "market.totals", {
          orders: book.orders.length,
          volume: qty(book.orders.reduce((sum, o) => sum + o.remaining, 0)),
        })}
      </Text>
    </div>
  );
}

function FillLine({
  book,
  needed,
  calcPrice,
  calcPriceOverridden,
}: {
  book: OrderBookSnapshot;
  needed: number;
  calcPrice?: number;
  calcPriceOverridden?: boolean;
}) {
  const { t } = useTranslation();
  const fill = fillFromOrders(book.orders, needed);
  const enough = fill.filled >= needed;
  // In market mode the calculation already uses this very fill; compare only to an override.
  const diffPct =
    calcPriceOverridden && calcPrice && calcPrice > 0 && fill.avgPrice != null
      ? (fill.avgPrice / calcPrice - 1) * 100
      : null;
  return (
    <Alert
      type={enough ? "info" : "warning"}
      showIcon
      message={
        enough
          ? t("market.fillOk", {
              needed: formatQuantity(needed),
              cost: formatISK(fill.cost),
              avg: formatISKExact(Math.round(fill.avgPrice! * 100) / 100),
              orders: fill.ordersUsed,
            })
          : t(book.hasMore ? "market.fillPartialMore" : "market.fillPartial", {
              needed: formatQuantity(needed),
              filled: formatQuantity(fill.filled),
              cost: formatISK(fill.cost),
            })
      }
      description={
        diffPct != null
          ? t("market.vsCalcOverride", {
              price: formatISKExact(calcPrice!),
              diff: `${diffPct >= 0 ? "+" : ""}${diffPct.toFixed(1)}%`,
            })
          : undefined
      }
    />
  );
}

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Divider,
  Input,
  Popover,
  Progress,
  Segmented,
  Space,
  Spin,
  Table,
  Tag,
  Tooltip,
  Typography,
  message,
} from "antd";
import { CloudDownloadOutlined, DownOutlined, ReloadOutlined, SearchOutlined } from "@ant-design/icons";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import type { ColumnsType } from "antd/es/table";
import { loadGameData } from "../api/client";
import { useSkillProfile } from "../store/skillProfile";
import { useFacilityData } from "../store/facilityProfile";
import { loadBooksSnapshot, type BooksSnapshot } from "../api/orderbook";
import { refreshLiveBooks, refreshSomeBooks, usePickedBooks } from "../store/liveBooks";
import { useCorpBooks } from "../store/corpStock";
import type { Books } from "../domain/orderbook";
import { loadSales } from "../api/sales";
import { historyDays, type SalesData } from "../domain/sales";
import { NO_OVERRIDES, useManualPrices } from "../store/manualPrices";
import { useSaleFees } from "../store/saleFees";
import type { GameData, Recipe } from "../api/types";
import { formatDays, supplyTone } from "../domain/supply";
import { chainItemIds, rankCraftProfits, ratingItemIds, type CraftProfit } from "../domain/rating";
import {
  categoryGroups,
  categoryState,
  isShown,
  toggleCategory as toggleCategoryIn,
  toggleGroup as toggleGroupIn,
} from "../domain/ratingFilter";
import {
  loadDisabledCategories,
  loadHideInfeasible,
  loadHideNoDeals,
  loadSellBasis,
  saveDisabledCategories,
  saveHideInfeasible,
  saveHideNoDeals,
  saveSellBasis,
  type SellBasis,
} from "../store/useCalculator";
import { usePrices } from "../store/usePrices";
import { ItemIcon } from "../components/ItemIcon";
import { MarketPopover } from "../components/MarketPopover";
import { RatingPriceDrawer } from "../components/RatingPriceDrawer";
import { SoldPrices } from "../components/SoldPrices";
import { MarketHistoryModal, type MarketHistoryTarget } from "../components/MarketHistoryModal";
import { profitableRuns, type RunLimit } from "../domain/ratingLimit";
import { formatDuration, formatISK, formatQuantity, formatSalesPerDay } from "../domain/format";

const NO_BOOKS: Books = new Map();

const { Text } = Typography;

/** Unknown (null) values sort last whichever way the column is sorted. */
function nullsLast(a: number | null, b: number | null, order?: "ascend" | "descend" | null): number {
  if (a == null && b == null) return 0;
  if (a == null) return order === "ascend" ? 1 : -1;
  if (b == null) return order === "ascend" ? -1 : 1;
  return a - b;
}

/** Cheapest order vs 7-day deals, when deals are known. */
function sellPriceHint(t: TFunction, r: CraftProfit): string | null {
  if (r.realVwap7d == null) return null;
  const diff = r.realVwap7d / r.sellPriceMarket - 1;
  return t("rating.realHint", {
    ask: formatISK(r.sellPriceMarket),
    vwap: formatISK(r.realVwap7d),
    units: formatQuantity(r.realUnits7d),
    diff: `${diff >= 0 ? "+" : ""}${(diff * 100).toFixed(1)}%`,
  });
}

function buildColumns(
  t: TFunction,
  sales: SalesData | null,
  locale: string,
  feeFraction: number,
  limitOf: (r: CraftProfit) => RunLimit,
  onShowDeals: (target: MarketHistoryTarget) => void,
  sellBasis: SellBasis,
): ColumnsType<CraftProfit> {
  const feePct = +(feeFraction * 100).toFixed(1);
  return [
    {
      title: t("rating.item"),
      dataIndex: "name",
      key: "name",
      render: (_: string, r: CraftProfit) => (
        <Space>
          <ItemIcon src={r.iconUrl} />
          <Link to={`/?item=${r.itemId}`} title={t("rating.openInCalculator")} onClick={(e) => e.stopPropagation()}>
            {r.name}
          </Link>
          {/* React events bubble out of the popover's portal: keep its clicks off the row (drawer). */}
          <span onClick={(e) => e.stopPropagation()}>
            <MarketPopover itemId={r.itemId} name={r.name} />
          </span>
          {r.kind === "reverse" && <Tag color="purple">{t("rating.reverse")}</Tag>}
        </Space>
      ),
    },
    {
      title: t("rating.category"),
      dataIndex: "categoryName",
      key: "categoryName",
      render: (_: string, r: CraftProfit) => (
        <Space direction="vertical" size={0}>
          <span>{r.categoryName}</span>
          <Text type="secondary" style={{ fontSize: 12 }}>
            {r.groupName}
          </Text>
        </Space>
      ),
    },
    {
      title: sellBasis === "real" ? t("rating.sellPriceReal") : t("rating.sellPrice"),
      dataIndex: "sellPrice",
      key: "sellPrice",
      align: "right",
      sorter: (a, b) => a.sellPrice - b.sellPrice,
      render: (_: number, r: CraftProfit) => (
        <div style={{ display: "inline-flex", flexDirection: "column", alignItems: "flex-end" }}>
          <span>
            <Tooltip title={sellPriceHint(t, r)}>{formatISK(r.sellPrice)}</Tooltip>{" "}
            {r.sellIsOverride && (
              <Tag color="blue" style={{ marginInlineEnd: 0 }}>
                {t("rating.yours")}
              </Tag>
            )}
          </span>
          {r.realBasis === "ask-fallback" && (
            <Tooltip title={t("rating.noDealsHint")}>
              <Tag style={{ marginInlineEnd: 0, fontSize: 11 }}>{t("rating.noDeals")}</Tag>
            </Tooltip>
          )}
          {r.sellIsOverride && (
            <Text type="secondary" style={{ fontSize: 11 }}>
              {t("common.marketValue", { value: formatISK(r.sellPriceMarket) })}
            </Text>
          )}
        </div>
      ),
    },
    {
      title: t("rating.craftCost"),
      dataIndex: "craftCost",
      key: "craftCost",
      align: "right",
      sorter: (a, b) => a.craftCost - b.craftCost,
      render: (_: number, r: CraftProfit) => (
        <div style={{ display: "inline-flex", flexDirection: "column", alignItems: "flex-end" }}>
          <span>{formatISK(r.craftCost)}</span>
          {Math.round(r.craftCostMarket) !== Math.round(r.craftCost) && (
            <Text type="secondary" style={{ fontSize: 11 }}>
              {t("rating.byMarketValue", { value: formatISK(r.craftCostMarket) })}
            </Text>
          )}
          {r.infeasibleNow && (
            <Tooltip title={t("rating.infeasibleNowHint")}>
              <Text type="danger" style={{ fontSize: 11 }}>
                {t("rating.infeasibleNow")}
              </Text>
            </Tooltip>
          )}
          {r.mixedPlan && (
            <Tooltip title={t("rating.mixedPlanHint")}>
              <Text type="warning" style={{ fontSize: 11 }}>
                {t("rating.mixedPlan")}
              </Text>
            </Tooltip>
          )}
        </div>
      ),
    },
    {
      title:
        feeFraction > 0 ? (
          <Tooltip title={t("fees.profitHint", { pct: feePct })}>{t("fees.profitAfterFees", { pct: feePct })}</Tooltip>
        ) : (
          t("rating.profit")
        ),
      dataIndex: "profit",
      key: "profit",
      align: "right",
      sorter: (a, b) => a.profit - b.profit,
      render: (v: number) => <Text type={v >= 0 ? "success" : "danger"}>{formatISK(v)}</Text>,
    },
    {
      title: t("rating.margin"),
      dataIndex: "margin",
      key: "margin",
      align: "right",
      sorter: (a, b) => a.margin - b.margin,
      render: (v: number) => `${(v * 100).toFixed(1)}%`,
    },
    {
      title: t("rating.time"),
      dataIndex: "craftTime",
      key: "craftTime",
      align: "right",
      sorter: (a, b) => a.craftTime - b.craftTime,
      render: (v: number) => formatDuration(v),
    },
    {
      title: <Tooltip title={t("rating.worthUntilHint")}>{t("rating.worthUntil")}</Tooltip>,
      key: "worthUntil",
      align: "right",
      // Computed lazily — only for the rows being rendered (the current page).
      render: (_: unknown, r: CraftProfit) => {
        const l = limitOf(r);
        if (l.runs === 0) return "—";
        const text = `${l.capped ? "≥ " : l.approximate ? "≈ " : ""}${formatQuantity(l.units)}`;
        return l.approximate ? <Tooltip title={t("rating.worthUntilApprox")}>{text}</Tooltip> : text;
      },
    },
    {
      title: t("rating.iskPerHour"),
      dataIndex: "profitPerHour",
      key: "profitPerHour",
      align: "right",
      sorter: (a, b) => a.profitPerHour - b.profitPerHour,
      render: (v: number) => formatISK(v),
    },
    {
      title: <Tooltip title={t("rating.salesPerDayHint")}>{t("rating.salesPerDay")}</Tooltip>,
      dataIndex: "salesPerDay",
      key: "salesPerDay",
      align: "right",
      sorter: (a, b, order) => nullsLast(a.salesPerDay, b.salesPerDay, order),
      render: (v: number | null) => (v == null ? "—" : formatSalesPerDay(v)),
    },
    {
      title: (
        <Tooltip title={soldHint(t, sales, locale)}>
          {t("rating.sold")}
          <br />
          <Text type="secondary" style={{ fontSize: 11, fontWeight: "normal" }}>
            {t("rating.soldWindows")}
          </Text>
        </Tooltip>
      ),
      key: "sold",
      align: "right",
      sorter: (a, b, order) => nullsLast(a.sold?.[1] ?? null, b.sold?.[1] ?? null, order),
      // Click: the item's market card (price history exists even without sales).
      render: (_: unknown, r: CraftProfit) => (
        <Tooltip
          styles={{ root: { maxWidth: 460 } }}
          title={
            <>
              {r.soldPrices && <SoldPrices prices={r.soldPrices} currentSell={r.sellPriceMarket} inTooltip />}
              <div style={{ fontSize: 12, marginTop: r.soldPrices ? 4 : 0, opacity: 0.75 }}>
                {t("history.clickHint")}
              </div>
            </>
          }
        >
          <span
            role="button"
            tabIndex={0}
            style={{ whiteSpace: "nowrap", borderBottom: "1px dotted currentColor", cursor: "pointer" }}
            onClick={(e) => {
              e.stopPropagation();
              onShowDeals({ itemId: r.itemId, name: r.name, currentSell: r.sellPriceMarket });
            }}
          >
            {r.sold == null ? "—" : r.sold.map(formatQuantity).join(" / ")}
          </span>
        </Tooltip>
      ),
    },
    {
      title: <Tooltip title={t("rating.supplyDaysHint")}>{t("rating.supplyDays")}</Tooltip>,
      dataIndex: "supplyDays",
      key: "supplyDays",
      align: "right",
      sorter: (a, b, order) => nullsLast(a.supplyDays, b.supplyDays, order),
      render: (_: unknown, r: CraftProfit) => (
        <Tooltip title={supplyHint(t, r, locale)}>
          {r.supplyDays == null ? (
            "—"
          ) : (
            <Text type={supplyTone(r.supplyDays)}>
              {r.supply?.atLeast ? "≥ " : ""}
              {formatDays(r.supplyDays)}
            </Text>
          )}
        </Tooltip>
      ),
    },
    {
      title: <Tooltip title={t("rating.profitPerDayHint")}>{t("rating.profitPerDay")}</Tooltip>,
      dataIndex: "profitPerDay",
      key: "profitPerDay",
      align: "right",
      defaultSortOrder: "descend",
      sorter: (a, b, order) => nullsLast(a.profitPerDay, b.profitPerDay, order),
      render: (v: number | null) =>
        v == null ? "—" : <Text type={v >= 0 ? "success" : "danger"}>{formatISK(v)}</Text>,
    },
  ];
}

/** Tooltip of the "sold" column: what it is and how much history there is. */
function supplyHint(t: TFunction, r: CraftProfit, locale: string): string | null {
  const s = r.supply;
  if (!s) return null;
  if (s.unlimited) return t("rating.supplyNpc");
  const parts = [
    `${s.atLeast ? "≥ " : ""}${t("rating.supplyCell", { units: formatQuantity(s.units), orders: formatQuantity(s.orders) })}`,
  ];
  if (s.at != null) parts.push(t("rating.supplyAt", { date: new Date(s.at).toLocaleString(locale) }));
  if (r.supplyDays == null) parts.push(t("rating.supplyNoSales"));
  return parts.join(" · ");
}

function soldHint(t: TFunction, sales: SalesData | null, locale: string): string {
  if (!sales) return `${t("rating.soldHint")} ${t("rating.soldNoHistory")}`;
  return `${t("rating.soldHint")} ${t("rating.soldHistory", {
    since: new Date(sales.startedAt).toLocaleString(locale),
    days: historyDays(sales).toFixed(1),
  })}`;
}

export function RatingPage() {
  const { t, i18n } = useTranslation();
  const [sales, setSales] = useState<SalesData | null>(null);
  const { feeFraction } = useSaleFees();
  const [rawData, setData] = useState<GameData | null>(null);
  // Recipes as they run in the player's facility (structure, modules, corp tech).
  const data = useFacilityData(rawData);
  const [ciSnapshot, setSnapshot] = useState<BooksSnapshot | null>(null);
  // Live orders fetched by the button (on this page or the cheap-orders one) while newer than the CI
  // snapshot, with newer books the calculator loaded over them.
  const { snapshot: picked, isLive, freshCount, progress: refresh } = usePickedBooks(ciSnapshot);
  // Corp market stock joins the books when switched on (bought first at the same price).
  const corpBooks = useCorpBooks(picked?.books ?? NO_BOOKS, data);
  const snapshot = useMemo(
    () => picked && (corpBooks === picked.books ? picked : { ...picked, books: corpBooks }),
    [picked, corpBooks],
  );
  const { manual } = useManualPrices();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const { priceOverrides: storedOverrides, priceMeta, pricesLoading, setPriceOverride } = usePrices();
  const priceOverrides = manual ? storedOverrides : NO_OVERRIDES;
  const overridesKey = JSON.stringify([...priceOverrides].sort((a, b) => a[0] - b[0]));
  const [disabledCategories, setDisabledCategories] = useState<Set<string>>(loadDisabledCategories);
  const [sellBasis, setSellBasis] = useState<SellBasis>(loadSellBasis);
  useEffect(() => saveSellBasis(sellBasis), [sellBasis]);
  const [hideInfeasible, setHideInfeasible] = useState<boolean>(loadHideInfeasible);
  useEffect(() => saveHideInfeasible(hideInfeasible), [hideInfeasible]);
  const [hideNoDeals, setHideNoDeals] = useState<boolean>(loadHideNoDeals);
  useEffect(() => saveHideNoDeals(hideNoDeals), [hideNoDeals]);
  const [search, setSearch] = useState("");
  const [drawerItemId, setDrawerItemId] = useState<number | null>(null);
  const [dealsTarget, setDealsTarget] = useState<MarketHistoryTarget | null>(null);
  const { levels: skillLevels, levelsKey: skillsKey } = useSkillProfile();

  // Profitable-volume limits, computed on demand per rendered row and cached until inputs change.
  const limitCache = useMemo(
    () => new Map<number, RunLimit>(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data, snapshot, overridesKey, feeFraction, skillsKey, sellBasis],
  );
  const limitOf = useCallback(
    (r: CraftProfit): RunLimit => {
      let l = limitCache.get(r.itemId);
      if (!l) {
        l =
          data && snapshot
            ? profitableRuns({
                data,
                books: snapshot.books,
                priceOverrides,
                levels: skillLevels,
                itemId: r.itemId,
                netSellPrice: r.netSellPrice,
              })
            : { runs: 0, units: 0, capped: false, approximate: false };
        limitCache.set(r.itemId, l);
      }
      return l;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [limitCache, data, snapshot, overridesKey, skillLevels],
  );
  const columns = useMemo(
    () => buildColumns(t, sales, i18n.language, feeFraction, limitOf, setDealsTarget, sellBasis),
    [t, sales, i18n.language, feeFraction, limitOf, sellBasis],
  );

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    Promise.all([loadGameData(reloadKey > 0), loadBooksSnapshot(), loadSales()])
      .then(([d, snap, sold]) => {
        if (active) {
          setData(d);
          setSnapshot(snap);
          setSales(sold);
          setLoading(false);
        }
      })
      .catch((e: unknown) => {
        if (active) {
          setError(e instanceof Error ? e.message : String(e));
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [reloadKey]);

  useEffect(() => {
    saveDisabledCategories(disabledCategories);
  }, [disabledCategories]);

  // Category → subcategories (recipe groups); the filter stores what is switched off.
  const groupsByCategory = useMemo(() => (data ? categoryGroups(data) : new Map<string, string[]>()), [data]);
  const categories = useMemo(() => [...groupsByCategory.keys()], [groupsByCategory]);
  const toggleCategory = useCallback(
    (category: string) =>
      setDisabledCategories((prev) => toggleCategoryIn(prev, category, groupsByCategory.get(category) ?? [])),
    [groupsByCategory],
  );
  const toggleGroup = useCallback(
    (category: string, group: string) =>
      setDisabledCategories((prev) => toggleGroupIn(prev, category, group, groupsByCategory.get(category) ?? [])),
    [groupsByCategory],
  );
  const include = useCallback((r: Recipe) => isShown(disabledCategories, r), [disabledCategories]);
  const shownCategories = categories.filter(
    (c) => categoryState(disabledCategories, c, groupsByCategory.get(c) ?? []) !== "off",
  ).length;
  const allEnabled = disabledCategories.size === 0;

  // "Refresh selected": the products the filter and the search show, with their whole craft chains.
  const selectedIds = useMemo(() => {
    if (!data) return [];
    const q = search.trim().toLowerCase();
    const products: number[] = [];
    for (const r of data.recipeByItemId.values())
      if (include(r) && (!q || r.name.toLowerCase().includes(q))) products.push(r.itemId);
    return chainItemIds(data, products);
  }, [data, include, search]);

  const refreshLive = useCallback(async () => {
    if (!data) return;
    const { failed } = await refreshLiveBooks(ratingItemIds(data), ciSnapshot);
    if (failed > 0) void message.warning(t("rating.liveFailed", { count: failed }));
  }, [data, ciSnapshot, t]);

  const refreshSelected = useCallback(async () => {
    const { failed } = await refreshSomeBooks(selectedIds);
    if (failed > 0) void message.warning(t("rating.liveFailedSome", { count: failed }));
  }, [selectedIds, t]);

  const allRows = useMemo(() => {
    if (!data || !snapshot) return [];
    return rankCraftProfits({
      data,
      books: snapshot.books,
      priceOverrides,
      levels: skillLevels,
      include,
      asOf: Date.parse(snapshot.fetchedAt) || Date.now(),
      sales,
      saleFee: feeFraction,
      sellBasis,
    });
    // priceOverrides is tracked by content (overridesKey): usePrices returns a new Map each render
  }, [data, snapshot, overridesKey, include, sales, feeFraction, skillLevels, sellBasis]);
  const infeasibleCount = useMemo(() => allRows.filter((r) => r.infeasibleNow).length, [allRows]);
  // No sales.json at all (no history) → the filter has no effect rather than hiding everything.
  const noDealsCount = useMemo(
    () => (sales ? allRows.filter((r) => !sales.real.has(r.itemId)).length : 0),
    [allRows, sales],
  );
  const rows = useMemo(() => {
    let out = hideInfeasible ? allRows.filter((r) => !r.infeasibleNow) : allRows;
    if (hideNoDeals && sales) out = out.filter((r) => sales.real.has(r.itemId));
    const q = search.trim().toLowerCase();
    if (q) out = out.filter((r) => r.name.toLowerCase().includes(q));
    return out;
  }, [allRows, hideInfeasible, hideNoDeals, sales, search]);

  if (loading) {
    return (
      <div style={{ textAlign: "center", padding: 80 }}>
        <Spin size="large" tip={t("rating.loading")}>
          <div style={{ padding: 40 }} />
        </Spin>
      </div>
    );
  }

  if (error) {
    return (
      <Alert
        type="error"
        message={t("common.loadErrorTitle")}
        description={error}
        action={
          <Button onClick={() => setReloadKey((k) => k + 1)} icon={<ReloadOutlined />}>
            {t("common.retry")}
          </Button>
        }
        showIcon
      />
    );
  }

  return (
    <Card
      title={
        allEnabled
          ? t("rating.title")
          : t("rating.titleSelected", { enabled: shownCategories, total: categories.length })
      }
    >
      <Text type="secondary">{t("rating.description")}</Text> <Link to="/skills">{t("skills.editProfile")}</Link>
      <div style={{ marginTop: 8, display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        {snapshot && (
          <Text type="secondary" style={{ fontSize: 12 }}>
            {t(isLive ? "rating.live" : "rating.snapshot", {
              time: new Date(snapshot.fetchedAt).toLocaleString(i18n.language),
            })}
            {freshCount > 0 && ` ${t("rating.fresh", { count: freshCount })}`}
          </Text>
        )}
        {refresh ? (
          <span style={{ display: "inline-flex", alignItems: "center", gap: 8, minWidth: 280 }}>
            <Progress
              percent={Math.floor((refresh.done / refresh.total) * 100)}
              size="small"
              style={{ width: 160, margin: 0 }}
            />
            <Text type="secondary" style={{ fontSize: 12 }}>
              {t("rating.liveProgress", { done: refresh.done, total: refresh.total })}
            </Text>
          </span>
        ) : (
          <>
            <Button size="small" icon={<CloudDownloadOutlined />} onClick={() => void refreshLive()}>
              {t("rating.liveButton")}
            </Button>
            {(!allEnabled || search.trim() !== "") && selectedIds.length > 0 && (
              <Tooltip title={t("rating.refreshSelectedHint", { count: selectedIds.length })}>
                <Button size="small" icon={<CloudDownloadOutlined />} onClick={() => void refreshSelected()}>
                  {t("rating.refreshSelected", { count: selectedIds.length })}
                </Button>
              </Tooltip>
            )}
          </>
        )}
      </div>
      {!snapshot && !refresh && (
        <Alert style={{ marginTop: 12 }} type="error" showIcon message={t("rating.snapshotMissing")} />
      )}
      <div style={{ marginTop: 12 }}>
        <Space size={8} wrap align="center">
          <Input
            allowClear
            size="small"
            style={{ width: 240 }}
            prefix={<SearchOutlined />}
            placeholder={t("rating.search")}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <Divider type="vertical" />
          <Text strong>{t("rating.sellBasis")}</Text>
          <Segmented<SellBasis>
            size="small"
            value={sellBasis}
            onChange={setSellBasis}
            options={[
              { value: "real", label: t("rating.sellBasisReal") },
              { value: "ask", label: t("rating.sellBasisAsk") },
            ]}
          />
          <Divider type="vertical" />
          <Tooltip title={t("rating.hideInfeasibleHint")}>
            <Checkbox checked={hideInfeasible} onChange={(e) => setHideInfeasible(e.target.checked)}>
              {t("rating.hideInfeasible")} ({infeasibleCount})
            </Checkbox>
          </Tooltip>
          <Tooltip title={t("rating.hideNoDealsHint")}>
            <Checkbox checked={hideNoDeals} disabled={!sales} onChange={(e) => setHideNoDeals(e.target.checked)}>
              {t("rating.hideNoDeals")} ({noDealsCount})
            </Checkbox>
          </Tooltip>
        </Space>
      </div>
      <div style={{ marginTop: 12 }}>
        <Space size={8} wrap align="center">
          <Text strong>{t("rating.categories")}</Text>
          {categories.map((c) => {
            const groups = groupsByCategory.get(c) ?? [];
            const state = categoryState(disabledCategories, c, groups);
            const shownGroups = groups.filter((g) => isShown(disabledCategories, { categoryName: c, groupName: g }));
            return (
              <span key={c} style={{ whiteSpace: "nowrap" }}>
                <Checkbox
                  checked={state === "on"}
                  indeterminate={state === "partial"}
                  onChange={() => toggleCategory(c)}
                >
                  {c}
                </Checkbox>
                {groups.length > 1 && (
                  <Popover
                    trigger="click"
                    placement="bottomLeft"
                    title={c}
                    content={
                      <Space direction="vertical" size={4}>
                        {groups.map((g) => (
                          <Checkbox
                            key={g}
                            checked={isShown(disabledCategories, { categoryName: c, groupName: g })}
                            onChange={() => toggleGroup(c, g)}
                          >
                            {g}
                          </Checkbox>
                        ))}
                      </Space>
                    }
                  >
                    <Button
                      type="text"
                      size="small"
                      title={t("rating.subcategories")}
                      style={{ padding: "0 4px", marginLeft: -6 }}
                    >
                      {state === "partial" && (
                        <Text type="secondary" style={{ fontSize: 12 }}>
                          {shownGroups.length}/{groups.length}{" "}
                        </Text>
                      )}
                      <DownOutlined style={{ fontSize: 10 }} />
                    </Button>
                  </Popover>
                )}
              </span>
            );
          })}
          <Divider type="vertical" />
          <Button size="small" onClick={() => setDisabledCategories(new Set())}>
            {t("common.all")}
          </Button>
          <Button size="small" onClick={() => setDisabledCategories(new Set(categories))}>
            {t("common.none")}
          </Button>
        </Space>
      </div>
      <Table<CraftProfit>
        style={{ marginTop: 16 }}
        rowKey="itemId"
        columns={columns}
        dataSource={rows}
        size="small"
        pagination={{
          defaultPageSize: 50,
          pageSizeOptions: [25, 50, 100, 200],
          showSizeChanger: true,
          showTotal: (total) => t("rating.total", { count: total }),
        }}
        scroll={{ x: true }}
        onRow={(r) => ({
          style: { cursor: "pointer" },
          onClick: () => setDrawerItemId(r.itemId),
        })}
      />
      <MarketHistoryModal target={dealsTarget} onClose={() => setDealsTarget(null)} />
      {data && snapshot && (
        <RatingPriceDrawer
          open={drawerItemId != null}
          data={data}
          books={snapshot.books}
          editable={manual}
          itemId={drawerItemId}
          realSellPrice={allRows.find((r) => r.itemId === drawerItemId && r.realBasis === "real")?.sellPrice ?? null}
          priceOverrides={priceOverrides}
          priceMeta={priceMeta}
          pricesLoading={pricesLoading}
          onPriceChange={setPriceOverride}
          onClose={() => setDrawerItemId(null)}
        />
      )}
    </Card>
  );
}

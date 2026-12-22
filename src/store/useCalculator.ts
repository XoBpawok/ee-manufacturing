import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { loadGameData } from "../api/client";
import type { GameData } from "../api/types";
import { mergeOwned } from "../domain/myStock";
import { useMyStock } from "./myStock";
import { computeCalculation, subtreeItemIds, type BuildNode, type TreeSummary } from "../domain/tree";
import { lowestAsks, salesPerDay, type Books } from "../domain/orderbook";
import { bookSupply, type SupplyInfo } from "../domain/supply";
import { bestPerDay, observedPerDay, type SalesData } from "../domain/sales";
import { loadSales } from "../api/sales";
import { findProfitLimit, type ProfitLimit } from "../domain/limit";
import { netSale } from "../domain/fees";
import { useSaleFees } from "./saleFees";
import { useProductionLines } from "./productionLines";
import { usePrices } from "./usePrices";
import { useMarketBooks } from "./useMarketBooks";
import { useCorpBooks } from "./corpStock";
import { corpUnits } from "../domain/corpStock";
import { useAutoOptimize } from "./autoOptimize";
import { NO_OVERRIDES, useManualPrices } from "./manualPrices";
import type { PriceEntry } from "../api/prices";
import { useSkillProfile } from "./skillProfile";
import { useFacilityData } from "./facilityProfile";

export const NAGLFAR_ITEM_ID = 10701000201;

const RATING_DISABLED_CATEGORIES_KEY = "ec-manufacturing:ratingDisabledCategories:v1";
const ROOT_ITEM_ID_KEY = "ec-manufacturing:rootItemId:v1";

function loadRootItemId(): number | null {
  try {
    const raw = localStorage.getItem(ROOT_ITEM_ID_KEY);
    const n = raw == null ? NaN : Number(raw);
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

function saveRootItemId(id: number): void {
  try {
    localStorage.setItem(ROOT_ITEM_ID_KEY, String(id));
  } catch {
    // ignore
  }
}

/** Categories disabled on the rating page. Empty = all enabled. */
const RATING_SELL_BASIS_KEY = "ec-manufacturing:ratingSellBasis:v1";

export type SellBasis = "real" | "ask";

/** Rating sell price basis; "real" unless the user picked the cheapest order. */
export function loadSellBasis(): SellBasis {
  try {
    return localStorage.getItem(RATING_SELL_BASIS_KEY) === "ask" ? "ask" : "real";
  } catch {
    return "real";
  }
}

const RATING_HIDE_INFEASIBLE_KEY = "ec-manufacturing:ratingHideInfeasible:v1";

/** Rating: hide rows the calculator can't make now (infeasibleNow). Default: hidden. */
export function loadHideInfeasible(): boolean {
  try {
    return localStorage.getItem(RATING_HIDE_INFEASIBLE_KEY) !== "0";
  } catch {
    return true;
  }
}

export function saveHideInfeasible(hide: boolean): void {
  try {
    localStorage.setItem(RATING_HIDE_INFEASIBLE_KEY, hide ? "1" : "0");
  } catch {
    // localStorage unavailable — ignore
  }
}

const RATING_HIDE_NO_DEALS_KEY = "ec-manufacturing:ratingHideNoDeals:v1";

/** Rating: hide items without tracked deals in 7 days. Default: shown. */
export function loadHideNoDeals(): boolean {
  try {
    return localStorage.getItem(RATING_HIDE_NO_DEALS_KEY) === "1";
  } catch {
    return false;
  }
}

export function saveHideNoDeals(hide: boolean): void {
  try {
    localStorage.setItem(RATING_HIDE_NO_DEALS_KEY, hide ? "1" : "0");
  } catch {
    // localStorage unavailable — ignore
  }
}

export function saveSellBasis(basis: SellBasis): void {
  try {
    localStorage.setItem(RATING_SELL_BASIS_KEY, basis);
  } catch {
    // localStorage unavailable — ignore
  }
}

export function loadDisabledCategories(): Set<string> {
  try {
    const raw = localStorage.getItem(RATING_DISABLED_CATEGORIES_KEY);
    if (!raw) return new Set();
    const arr = JSON.parse(raw) as string[];
    return new Set(Array.isArray(arr) ? arr.map(String) : []);
  } catch {
    return new Set();
  }
}

export function saveDisabledCategories(s: Set<string>): void {
  try {
    localStorage.setItem(RATING_DISABLED_CATEGORIES_KEY, JSON.stringify([...s]));
  } catch {
    // localStorage unavailable / quota exceeded — ignore
  }
}

interface LoadState {
  data: GameData | null;
  loading: boolean;
  error: string | null;
}

export interface Calculator {
  data: GameData | null;
  loading: boolean;
  error: string | null;
  refresh: () => void;

  rootItemId: number;
  setRootItemId: (id: number) => void;
  desiredQty: number;
  setDesiredQty: (q: number) => void;

  /** Levels in effect: custom ones for this check, else the skills-page profile. */
  skillLevels: Map<string, number>;
  /** True while the calculator uses its own levels instead of the profile. */
  customSkills: boolean;
  /** Edits a level; the first edit copies the profile into custom levels. */
  setSkillLevel: (name: string, level: number) => void;
  /** Custom levels: every skill at 5. */
  maxSkills: () => void;
  /** Back to the skills-page profile. */
  useProfileSkills: () => void;

  materialEfficiency: number | null;
  setMaterialEfficiency: (value: number | null) => void;

  buildSet: Set<number>;
  toggleBuild: (itemId: number) => void;

  auto: boolean;
  setAuto: (on: boolean) => void;

  /** "Have N" marks of this calculation (0 = take none from the stock); reset when the item changes. */
  ownedMarks: Map<number, number>;
  /** My stock, when its header switch is on. */
  stockOwned: Map<number, number> | null;
  /** What the calculation owns: the stock with the marks on top. */
  owned: Map<number, number>;
  /** The part of `owned` this item's tree can use at all (materials, blueprints, recursively). */
  ownedRelevant: Map<number, number>;
  /** Sets a mark; null removes it (the stock applies again). */
  setOwnedMark: (itemId: number, qty: number | null) => void;
  clearOwnedMarks: () => void;

  /** Manual prices switch (global). Off → overrides are ignored. */
  manualPrices: boolean;
  /** Overrides in effect (empty when manual prices are off). */
  priceOverrides: Map<number, number>;
  priceMeta: Map<number, PriceEntry>;
  /** Cheapest live sell order per item ("market value" captions). */
  marketPrices: Map<number, number>;
  /** Units of a shopping-list item bought from the corp stock ("corp market" switch). */
  corpTake: Map<number, number>;
  /** Order books: items still loading (first page), loaded, and loading deeper pages. */
  ordersPending: number;
  ordersTotal: number;
  ordersLoadingMore: number;
  ordersFailed: number;
  pricesLoading: boolean;
  setPriceOverride: (itemId: number, price: number) => void;

  books: Books; // the calculation's books (corp stock included)
  tree: BuildNode | null;
  summary: TreeSummary | null;
  /** How many units are still worth crafting and selling, and up to which price to buy. */
  profitLimit: ProfitLimit | null;
  /** Estimated units/day the market buys of the finished item (lower bound; null = unknown). */
  finishedSalesPerDay: number | null;
  /** Units of the finished item listed on the market (null = no book). */
  finishedSupply: SupplyInfo | null;
  productionLines: number;
  setProductionLines: (n: number) => void;
}

export function useCalculator(): Calculator {
  const [{ data: rawData, loading, error }, setLoad] = useState<LoadState>({
    data: null,
    loading: true,
    error: null,
  });
  // Recipes as they run in the player's facility (structure, modules, corp tech).
  const data = useFacilityData(rawData);

  // Preselect an item passed from the rating page (#/?item=<id>); otherwise restore
  // the last-used item from localStorage so refresh/navigation keeps your place.
  const [searchParams] = useSearchParams();
  const [rootItemId, setRootItemId] = useState(() => {
    const raw = searchParams.get("item");
    const n = raw ? Number(raw) : NaN;
    if (Number.isFinite(n) && n > 0) return n;
    return loadRootItemId() ?? NAGLFAR_ITEM_ID;
  });
  // Quantity passed along with the item (#/?item=<id>&qty=<n>, e.g. from the stock blueprints tab).
  const [desiredQty, setDesiredQty] = useState(() => {
    const n = Math.floor(Number(searchParams.get("qty")));
    return Number.isFinite(n) && n >= 1 ? n : 1;
  });
  const profile = useSkillProfile();
  const [customLevels, setCustomLevels] = useState<Map<string, number> | null>(null);
  // Another skill profile picked: it replaces the levels set for this calculation only.
  const profileId = profile.profiles.activeId;
  const [levelsProfile, setLevelsProfile] = useState(profileId);
  if (levelsProfile !== profileId) {
    setLevelsProfile(profileId);
    setCustomLevels(null);
  }
  const skillLevels = customLevels ?? profile.levels;
  const [materialEfficiency, setMaterialEfficiency] = useState<number | null>(null);
  const [manualBuildSet, setManualBuildSet] = useState<Set<number>>(new Set());
  const { auto, setAuto } = useAutoOptimize(); // global, set in the header's "Advanced" popover
  const [ownedMarks, setOwnedMarks] = useState<Map<number, number>>(new Map());
  const myStock = useMyStock();
  const stockOwned = myStock.enabled ? myStock.stock : null;
  const owned = useMemo(() => mergeOwned(stockOwned, ownedMarks), [stockOwned, ownedMarks]);
  const ownedKey = useMemo(() => JSON.stringify([...owned].sort((a, b) => a[0] - b[0])), [owned]);
  const { priceOverrides: storedOverrides, priceMeta, pricesLoading, setPriceOverride } = usePrices();
  const { manual: manualPrices } = useManualPrices();
  const priceOverrides = manualPrices ? storedOverrides : NO_OVERRIDES;

  const doLoad = useCallback((force: boolean) => {
    setLoad({ data: null, loading: true, error: null });
    loadGameData(force)
      .then((d) => setLoad({ data: d, loading: false, error: null }))
      .catch((e: unknown) =>
        setLoad({ data: null, loading: false, error: e instanceof Error ? e.message : String(e) }),
      );
  }, []);

  useEffect(() => {
    doLoad(false);
  }, [doLoad]);

  useEffect(() => {
    saveRootItemId(rootItemId);
  }, [rootItemId]);

  const refresh = useCallback(() => doLoad(true), [doLoad]);

  const profileLevels = profile.levels;
  const setSkillLevel = useCallback(
    (name: string, level: number) => {
      setCustomLevels((prev) => new Map(prev ?? profileLevels).set(name, level));
    },
    [profileLevels],
  );
  const maxSkills = useCallback(() => setCustomLevels(new Map()), []);
  const useProfileSkills = useCallback(() => setCustomLevels(null), []);

  const toggleBuild = useCallback((itemId: number) => {
    setManualBuildSet((prev) => {
      const next = new Set(prev);
      if (next.has(itemId)) next.delete(itemId);
      else next.add(itemId);
      return next;
    });
  }, []);

  const handleSetRoot = useCallback((id: number) => {
    setRootItemId(id);
    setManualBuildSet(new Set()); // reset expansion when the item changes
    setOwnedMarks(new Map()); // marks belong to one calculation
  }, []);

  // Every item the tree can touch needs its live order book before we can price it.
  const itemIds = useMemo(
    () => (data && data.recipeByItemId.has(rootItemId) ? subtreeItemIds(data, rootItemId) : []),
    [data, rootItemId],
  );
  const [wantMore, setWantMore] = useState<Set<number>>(new Set());
  const market = useMarketBooks(itemIds, wantMore);
  // Corp market stock joins the books (when switched on): bought first at the same price.
  const books = useCorpBooks(market.books, data);
  const booksReady = itemIds.length > 0 && market.pending === 0;

  // overrides are a fresh Map on every render of usePrices: key the memo on their content.
  const overridesKey = useMemo(() => JSON.stringify([...priceOverrides].sort((a, b) => a[0] - b[0])), [priceOverrides]);

  const calcResult = useMemo(() => {
    if (!data || !booksReady) return null;
    return computeCalculation({
      data,
      rootItemId,
      desiredQty,
      levels: skillLevels,
      materialEfficiency,
      books,
      priceOverrides,
      auto,
      manualBuildSet,
      owned,
    });
  }, [
    ownedKey,
    data,
    booksReady,
    rootItemId,
    desiredQty,
    skillLevels,
    materialEfficiency,
    books,
    overridesKey,
    auto,
    manualBuildSet,
  ]);

  const { feeFraction } = useSaleFees();
  const sellPrice = calcResult?.summary.sellPrice ?? null;
  const profitLimit = useMemo(() => {
    if (!data || !calcResult || sellPrice == null) return null;
    return findProfitLimit({
      data,
      rootItemId,
      levels: skillLevels,
      materialEfficiency,
      books,
      priceOverrides,
      auto,
      manualBuildSet,
      netSellPrice: netSale(sellPrice, feeFraction),
    });
  }, [calcResult, sellPrice, feeFraction]); // calcResult already tracks every other input

  // Items whose loaded pages don't cover the quantity (or the profit limit) → load deeper
  // pages, then recompute.
  const needsMoreKey = calcResult
    ? [...new Set([...calcResult.needsMore, ...(profitLimit?.needsMore ?? [])])].sort().join(",")
    : "";
  useEffect(() => {
    setWantMore(new Set(needsMoreKey ? needsMoreKey.split(",").map(Number) : []));
  }, [needsMoreKey]);

  const setOwnedMark = useCallback((itemId: number, qty: number | null) => {
    setOwnedMarks((prev) => {
      const next = new Map(prev);
      if (qty == null) next.delete(itemId);
      else next.set(itemId, Math.max(0, qty));
      return next;
    });
  }, []);
  const clearOwnedMarks = useCallback(() => setOwnedMarks(new Map()), []);

  const ownedRelevant = useMemo(() => {
    const ids = new Set(itemIds);
    ids.delete(rootItemId);
    return new Map([...owned].filter(([id]) => ids.has(id)));
  }, [owned, itemIds, rootItemId]);

  const buildSet = calcResult?.buildSet ?? manualBuildSet;
  const tree = calcResult?.tree ?? null;
  const summary = calcResult?.summary ?? null;
  const marketPrices = useMemo(() => lowestAsks(books), [books]);
  // Units of each bought material that come from the corp stock (walking the book cheapest-first).
  const corpTake = useMemo(() => {
    const out = new Map<number, number>();
    for (const m of summary?.shoppingList ?? []) {
      if (priceOverrides.has(m.itemId)) continue;
      const n = corpUnits(books.get(m.itemId), m.quantity);
      if (n > 0) out.set(m.itemId, n);
    }
    return out;
  }, [summary, books, overridesKey]);
  // Same demand estimate as the rating: the larger of order-based and tracked 7-day sales.
  const [sales, setSales] = useState<SalesData | null>(null);
  useEffect(() => {
    void loadSales().then(setSales);
  }, []);
  const finishedSalesPerDay = useMemo(
    () => bestPerDay(salesPerDay(market.books.get(rootItemId), Date.now()), observedPerDay(sales, rootItemId)),
    [market.books, rootItemId, sales],
  );
  // Supply of the finished item on the market (raw book: corp stock is not competition).
  const finishedSupply = useMemo(() => bookSupply(market.books.get(rootItemId)), [market.books, rootItemId]);
  const [productionLines, setProductionLines] = useProductionLines();

  return {
    data,
    loading,
    error,
    refresh,
    rootItemId,
    setRootItemId: handleSetRoot,
    desiredQty,
    setDesiredQty,
    skillLevels,
    customSkills: customLevels != null,
    setSkillLevel,
    maxSkills,
    useProfileSkills,
    materialEfficiency,
    setMaterialEfficiency,
    buildSet,
    toggleBuild,
    auto,
    setAuto,
    ownedMarks,
    stockOwned,
    owned,
    ownedRelevant,
    setOwnedMark,
    clearOwnedMarks,
    manualPrices,
    priceOverrides,
    books,
    priceMeta,
    marketPrices,
    corpTake,
    ordersPending: market.pending,
    ordersTotal: itemIds.length,
    ordersLoadingMore: market.loadingMore,
    ordersFailed: market.failed.length,
    pricesLoading,
    setPriceOverride,
    tree,
    summary,
    profitLimit,
    finishedSalesPerDay,
    finishedSupply,
    productionLines,
    setProductionLines,
  };
}

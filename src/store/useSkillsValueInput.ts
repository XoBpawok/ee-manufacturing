import { useEffect, useMemo, useState } from "react";
import { loadBooksSnapshot, type BooksSnapshot } from "../api/orderbook";
import { fetchPlexTicks } from "../api/plexTicks";
import { loadSales } from "../api/sales";
import type { SkillMeta } from "../api/skillMeta";
import type { GameData } from "../api/types";
import type { Books } from "../domain/orderbook";
import type { SalesData } from "../domain/sales";
import type { SkillsValueInput } from "../domain/skillsValue";
import { useCorpBooks } from "./corpStock";
import { useFacilityData } from "./facilityProfile";
import { usePickedBooks } from "./liveBooks";
import { useManualPrices } from "./manualPrices";
import { useProductionLines } from "./productionLines";
import { useReverseLines } from "./reverseLines";
import { useSaleFees } from "./saleFees";
import { useSkillProfile } from "./skillProfile";
import { loadSellBasis } from "./useCalculator";
import { usePrices } from "./usePrices";

const NO_BOOKS: Books = new Map();
const NO_OVERRIDES = new Map<number, number>();
const DAY_MS = 86_400_000;

/**
 * What the skills value page and the SP planner calculate from: the market (snapshot + fresher
 * books), sales, the active skill profile and the player's settings. `rawData` and `meta` come
 * from the page. `input` is null until everything is loaded, or when there are no books.
 */
export function useSkillsValueInput(rawData: GameData | null, meta: SkillMeta | null, reloadKey = 0) {
  const data = useFacilityData(rawData);
  const [market, setMarket] = useState<{ snapshot: BooksSnapshot | null; sales: SalesData | null } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [plexPrice, setPlexPrice] = useState<number | null | undefined>(undefined);
  const { snapshot: picked } = usePickedBooks(market?.snapshot ?? null);
  const corpBooks = useCorpBooks(picked?.books ?? NO_BOOKS, data);
  const { manual } = useManualPrices();
  const { priceOverrides: stored } = usePrices();
  const priceOverrides = manual ? stored : NO_OVERRIDES;
  const overridesKey = JSON.stringify([...priceOverrides].sort((a, b) => a[0] - b[0]));
  const { feeFraction } = useSaleFees();
  const { levels, levelsKey } = useSkillProfile();
  const [lines, setLines] = useProductionLines();
  const [revLines, setRevLines] = useReverseLines();
  const [sellBasis] = useState(loadSellBasis);

  useEffect(() => {
    let active = true;
    setLoadError(null);
    Promise.all([loadBooksSnapshot(), loadSales()])
      .then(([snapshot, sales]) => active && setMarket({ snapshot, sales }))
      .catch((e: unknown) => active && setLoadError(e instanceof Error ? e.message : String(e)));
    fetchPlexTicks(Date.now() - 3 * DAY_MS)
      .then((ticks) => active && setPlexPrice([...ticks].reverse().find((k) => k.ask != null)?.ask ?? null))
      .catch(() => active && setPlexPrice(null));
    return () => {
      active = false;
    };
  }, [reloadKey]);

  const sales = market?.sales ?? null;
  const input = useMemo<SkillsValueInput | null>(
    () =>
      data && market && picked && meta && plexPrice !== undefined
        ? {
            data,
            books: corpBooks,
            priceOverrides,
            sales,
            levels,
            saleFee: feeFraction,
            sellBasis,
            manLines: lines,
            revLines,
            meta,
            asOf: Date.parse(picked.fetchedAt) || Date.now(),
            plexPrice,
          }
        : null,
    // priceOverrides / levels are tracked by content
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      data,
      market,
      picked,
      corpBooks,
      overridesKey,
      levelsKey,
      feeFraction,
      sellBasis,
      lines,
      revLines,
      meta,
      plexPrice,
    ],
  );

  return {
    input,
    sales,
    loadError,
    /** Loading has finished (there may still be no books). */
    loaded: rawData != null && market != null,
    hasBooks: picked != null,
    lines,
    setLines,
    revLines,
    setRevLines,
    feeFraction,
    sellBasis,
  };
}

export type SkillsValueSource = ReturnType<typeof useSkillsValueInput>;

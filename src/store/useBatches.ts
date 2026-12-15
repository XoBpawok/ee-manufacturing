import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { lowestAsk } from "../domain/orderbook";
import { useMarketBooks } from "./useMarketBooks";
import { usePrices } from "./usePrices";
import { useManualPrices } from "./manualPrices";
import { deleteBatch, getBatch, listBatches, saveBatch, type BatchRow } from "../api/batches";
import type { Batch } from "../domain/batches";

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function useBatchList() {
  const [rows, setRows] = useState<BatchRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setRows(await listBatches());
    } catch (e) {
      setError(errText(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  const remove = useCallback(async (id: string) => {
    await deleteBatch(id);
    setRows((r) => r.filter((x) => x.id !== id));
  }, []);

  return { rows, loading, error, reload, remove };
}

const SAVE_DELAY_MS = 1000;

/**
 * One batch with delayed saving: edits apply at once and are written 1 s after the last one
 * (a failed write keeps them on screen with `saveError`; `retry` writes again).
 */
export function useBatch(id: string) {
  const [row, setRow] = useState<BatchRow | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const pending = useRef<Batch | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inFlight = useRef<Promise<void>>(Promise.resolve()); // writes go one after another, in order

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setRow(await getBatch(id));
    } catch (e) {
      setError(errText(e));
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  const flush = useCallback((): Promise<void> => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    inFlight.current = inFlight.current.then(async () => {
      const b = pending.current;
      if (!b) return;
      setSaving(true);
      try {
        await saveBatch(id, b);
        if (pending.current === b) pending.current = null;
        setSaveError(null);
      } catch (e) {
        setSaveError(errText(e));
      } finally {
        setSaving(pending.current != null && pending.current !== b);
      }
    });
    return inFlight.current;
  }, [id]);

  // Write what is pending when leaving the page.
  useEffect(() => () => void flush(), [flush]);

  const update = useCallback(
    (fn: (b: Batch) => Batch) => {
      setRow((r) => {
        if (!r) return r;
        const batch = fn(r.batch);
        if (batch === r.batch) return r;
        pending.current = batch;
        return { ...r, batch };
      });
      setSaving(true);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => void flush(), SAVE_DELAY_MS);
    },
    [flush],
  );

  return { row, loading, error, reload: load, update, saving, saveError, retry: flush };
}

/**
 * Current sell price of batch products, as the calculator takes it: a manual override (when
 * manual prices are on), else the cheapest live sell order. null = no orders.
 */
export function useBatchSellPrices(itemIds: number[]): Map<number, number | null> {
  const ids = useMemo(() => [...new Set(itemIds)].sort((a, b) => a - b), [itemIds]);
  const market = useMarketBooks(ids, NO_MORE);
  const { priceOverrides } = usePrices();
  const { manual } = useManualPrices();
  return useMemo(() => {
    const out = new Map<number, number | null>();
    for (const id of ids)
      out.set(id, (manual ? priceOverrides.get(id) : undefined) ?? lowestAsk(market.books, id) ?? null);
    return out;
  }, [ids, market.books, priceOverrides, manual]);
}

const NO_MORE = new Set<number>();

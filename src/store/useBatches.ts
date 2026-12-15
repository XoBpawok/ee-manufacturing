import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { lowestAsk } from "../domain/orderbook";
import { useMarketBooks } from "./useMarketBooks";
import { usePrices } from "./usePrices";
import { useManualPrices } from "./manualPrices";
import { deleteBatch, getBatch, listBatches, saveBatch, type BatchRow } from "../api/batches";
import { createBatchSaver } from "./batchSaver";
import type { Batch } from "../domain/batches";

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The app's batch write queue (survives leaving the batch card). */
export const batchSaver = createBatchSaver(saveBatch);

// Closing or reloading the tab with unsaved batch edits: the browser asks to confirm.
if (typeof window !== "undefined") {
  window.addEventListener("beforeunload", (e) => {
    if (!batchSaver.dirty()) return;
    e.preventDefault();
    e.returnValue = "";
  });
}

function useSaverVersion(): number {
  const [v, setV] = useState(0);
  useEffect(() => batchSaver.subscribe(() => setV((x) => x + 1)), []);
  return v;
}

export function useBatchList() {
  const [rows, setRows] = useState<BatchRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const version = useSaverVersion();

  const reload = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      await batchSaver.idle(); // never read before our own pending writes land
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

  // Edits not confirmed by the server (failed writes) show instead of the stored state.
  const shown = useMemo(
    () => rows.map((r) => ({ ...r, batch: batchSaver.unsaved(r.id) ?? r.batch })),
    [rows, version], // eslint-disable-line react-hooks/exhaustive-deps
  );

  return { rows: shown, loading, error, reload, remove };
}

const SAVE_DELAY_MS = 1000;

/**
 * One batch with delayed saving: edits apply at once and go to the write queue 1 s after the
 * last one (at once when the card closes). A failed write keeps its edits (here and after
 * reopening) with `saveError`; `retry` writes again.
 */
export function useBatch(id: string) {
  const [row, setRow] = useState<BatchRow | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [waiting, setWaiting] = useState(false); // an edit waits for the delay
  const current = useRef<Batch | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useSaverVersion();

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      await batchSaver.idle();
      const r = await getBatch(id);
      const local = batchSaver.unsaved(id);
      const next = r && local ? { ...r, batch: local } : r;
      current.current = next?.batch ?? null;
      setRow(next);
    } catch (e) {
      setError(errText(e));
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  const flush = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    setWaiting(false);
    if (current.current) void batchSaver.save(id, current.current);
  }, [id]);

  // Leaving the card: an edit still waiting for the delay goes to the queue now.
  useEffect(
    () => () => {
      if (timer.current) {
        clearTimeout(timer.current);
        if (current.current) void batchSaver.save(id, current.current);
      }
    },
    [id],
  );

  const update = useCallback(
    (fn: (b: Batch) => Batch) => {
      const cur = current.current;
      if (!cur) return;
      const next = fn(cur);
      if (next === cur) return;
      current.current = next;
      setRow((r) => (r ? { ...r, batch: next } : r));
      setWaiting(true);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(flush, SAVE_DELAY_MS);
    },
    [flush],
  );

  const saveError = batchSaver.error(id);
  const saving = waiting || (batchSaver.unsaved(id) != null && saveError == null);
  const retry = useCallback(() => batchSaver.retry(id), [id]);

  return { row, loading, error, reload: load, update, saving, saveError, retry };
}

/**
 * Current sell price of batch products, as the calculator takes it: a manual override (when
 * manual prices are on), else the cheapest live sell order. null = no orders.
 */
export function useBatchSellPrices(itemIds: number[]): { prices: Map<number, number | null>; loading: boolean } {
  const ids = useMemo(() => [...new Set(itemIds)].sort((a, b) => a - b), [itemIds]);
  const market = useMarketBooks(ids, NO_MORE);
  const { priceOverrides } = usePrices();
  const { manual } = useManualPrices();
  const prices = useMemo(() => {
    const out = new Map<number, number | null>();
    for (const id of ids)
      out.set(id, (manual ? priceOverrides.get(id) : undefined) ?? lowestAsk(market.books, id) ?? null);
    return out;
  }, [ids, market.books, priceOverrides, manual]);
  return { prices, loading: market.pending > 0 };
}

const NO_MORE = new Set<number>();

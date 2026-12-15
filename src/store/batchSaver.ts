// Batch write queue that outlives the batch card: writes run one after another (edits queued
// meanwhile collapse into the latest), a failed write keeps its unsaved copy and error until a
// retry succeeds, and readers can wait for pending writes (idle) so they never load stale data.
import type { Batch } from "../domain/batches";

export interface BatchSaver {
  /** Queue `b` as the batch's latest state; resolves once this queue entry is processed. */
  save(id: string, b: Batch): Promise<void>;
  /** Writes the unsaved copy again (after a failure). */
  retry(id: string): Promise<void>;
  /** The batch's state not yet confirmed by the server (queued, in flight or failed). */
  unsaved(id: string): Batch | undefined;
  error(id: string): string | null;
  /** Any batch with unsaved changes. */
  dirty(): boolean;
  /** Resolves when every queued write has been processed. */
  idle(): Promise<void>;
  subscribe(fn: () => void): () => void;
}

export function createBatchSaver(write: (id: string, b: Batch) => Promise<void>): BatchSaver {
  const queued = new Map<string, Batch>();
  const unsaved = new Map<string, Batch>();
  const errors = new Map<string, string>();
  const subs = new Set<() => void>();
  let chain: Promise<void> = Promise.resolve();
  const notify = () => subs.forEach((fn) => fn());

  const writeOne = async (id: string) => {
    const b = queued.get(id);
    if (!b) return;
    queued.delete(id);
    try {
      await write(id, b);
      if (unsaved.get(id) === b) {
        unsaved.delete(id);
        errors.delete(id);
      }
    } catch (e) {
      if (unsaved.get(id) === b) errors.set(id, e instanceof Error ? e.message : String(e));
    }
    notify();
  };

  const save = (id: string, b: Batch) => {
    unsaved.set(id, b);
    queued.set(id, b);
    errors.delete(id);
    notify();
    chain = chain.then(() => writeOne(id));
    return chain;
  };

  return {
    save,
    retry: (id) => {
      const b = unsaved.get(id);
      return b ? save(id, b) : Promise.resolve();
    },
    unsaved: (id) => unsaved.get(id),
    error: (id) => errors.get(id) ?? null,
    dirty: () => unsaved.size > 0,
    idle: async () => {
      let seen: Promise<void> | null = null;
      while (seen !== chain) {
        seen = chain;
        await chain;
      }
    },
    subscribe: (fn) => {
      subs.add(fn);
      return () => subs.delete(fn);
    },
  };
}

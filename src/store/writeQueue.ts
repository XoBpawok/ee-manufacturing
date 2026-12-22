// Write queue for documents saved whole (batches, skill / stock profiles). It outlives the component
// that edits them: writes run one after another (edits queued meanwhile collapse into the latest), a failed write keeps its unsaved copy and error until a
// retry succeeds, and readers can wait for pending writes (idle) so they never load stale data.

export interface WriteQueue<T> {
  /** Queue `b` as the document's latest state; resolves once this queue entry is processed. */
  save(id: string, b: T): Promise<void>;
  /** Writes the unsaved copy again (after a failure). */
  retry(id: string): Promise<void>;
  /** The document's state not yet confirmed by the server (queued, in flight or failed). */
  unsaved(id: string): T | undefined;
  error(id: string): string | null;
  /** Drops the unsaved copy and its error (the document was deleted). */
  forget(id: string): void;
  /** Any document with unsaved changes. */
  dirty(): boolean;
  /** Resolves when every queued write has been processed. */
  idle(): Promise<void>;
  subscribe(fn: () => void): () => void;
}

export function createWriteQueue<T>(write: (id: string, b: T) => Promise<void>): WriteQueue<T> {
  const queued = new Map<string, T>();
  const unsaved = new Map<string, T>();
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

  const save = (id: string, b: T) => {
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
    forget: (id) => {
      queued.delete(id);
      unsaved.delete(id);
      errors.delete(id);
      notify();
    },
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

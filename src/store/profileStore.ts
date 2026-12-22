// Profiles of one kind (skills or stock): named sets kept in the database, the only place they are
// edited. One is active; the browser remembers which, with a copy of its data so the app starts with the
// right numbers before the database answers. Editing waits for the first load (never over a stale copy);
// each edit applies at once and is written right away. With no profile in the database yet, the first
// edit creates one. Two devices editing the same profile: the last write wins.
import type { ProfilesApi } from "../api/profiles";
import { createWriteQueue } from "./writeQueue";

/** Coming back to the tab reloads the profiles, at most this often. */
const REFRESH_MS = 30_000;

export interface ProfileCodec<T> {
  /** Tolerant: malformed data gives an empty value, never throws. */
  parse(data: unknown): T;
  toJson(value: T): unknown;
}

export interface ProfileInfo {
  id: string;
  name: string;
}

export interface ProfileState<T> {
  value: T;
  /** null = nothing in the database yet (or not loaded). */
  activeId: string | null;
  profiles: ProfileInfo[];
  /** Loaded from the database, so it can be edited. */
  ready: boolean;
  loadError: string | null;
  saving: boolean;
  saveError: string | null;
}

export interface ProfileStore<T> {
  configured: boolean;
  getState(): ProfileState<T>;
  subscribe(fn: () => void): () => void;
  /** Loads the profiles and follows the tab's visibility; returns the cleanup. */
  start(): () => void;
  refresh(): Promise<void>;
  /** Edits the active profile (creates the first one if there is none); ignored until `ready`. */
  update(fn: (prev: T) => T): void;
  select(id: string): void;
  /** Creates a profile and makes it active. */
  create(name: string, value: T): Promise<void>;
  rename(id: string, name: string): Promise<void>;
  remove(id: string): Promise<void>;
  retry(): void;
}

interface Row<T> extends ProfileInfo {
  value: T;
}

type KeyValue = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function createProfileStore<T>(opts: {
  api: ProfilesApi | null;
  codec: ProfileCodec<T>;
  empty: () => T;
  /** Name of the profile the first edit creates. */
  defaultName: () => string;
  newId: () => string;
  /** localStorage key of the active profile's copy. */
  cacheKey: string;
  storage: KeyValue | null;
}): ProfileStore<T> {
  const { api, codec, empty, defaultName, newId, cacheKey, storage } = opts;
  // Profiles made by a first edit and not in the database yet: their first write inserts them.
  const drafts = new Set<string>();
  const queue = createWriteQueue<T>(async (id, value) => {
    if (!api) return; // no database (local development): in memory only
    if (drafts.has(id)) {
      await api.create({ id, name: rows.find((r) => r.id === id)?.name ?? defaultName(), data: codec.toJson(value) });
      drafts.delete(id);
    } else await api.save(id, codec.toJson(value));
  });
  const subs = new Set<() => void>();
  const none = empty();
  let rows: Row<T>[] = [];
  let activeId: string | null = null;
  let ready = api == null;
  let loadError: string | null = null;
  // Bumped by every local change of a row; a list read before the change must not undo it.
  let seq = 0;
  const changedAt = new Map<string, number>();
  let refreshing: Promise<void> | null = null;
  let refreshedAt = 0;

  const active = () => rows.find((r) => r.id === activeId);
  const touch = (id: string) => changedAt.set(id, ++seq);

  const writeCache = () => {
    const row = active();
    try {
      if (row)
        storage?.setItem(cacheKey, JSON.stringify({ id: row.id, name: row.name, data: codec.toJson(row.value) }));
      else storage?.removeItem(cacheKey);
    } catch {
      // storage is full or blocked: the choice lives until the reload
    }
  };

  const readCache = () => {
    try {
      const c = JSON.parse(storage?.getItem(cacheKey) ?? "null") as { id?: unknown; name?: unknown; data?: unknown };
      if (!c || typeof c.id !== "string" || typeof c.name !== "string") return;
      rows = [{ id: c.id, name: c.name, value: codec.parse(c.data) }];
      activeId = c.id;
    } catch {
      // no usable copy: wait for the database
    }
  };
  if (api) readCache();

  const compute = (): ProfileState<T> => {
    const row = active();
    const saveError = row ? queue.error(row.id) : null;
    return {
      value: row ? row.value : none,
      activeId: row ? row.id : null,
      profiles: rows.map(({ id, name }) => ({ id, name })),
      ready,
      loadError,
      saving: row != null && saveError == null && queue.unsaved(row.id) !== undefined,
      saveError,
    };
  };
  let state = compute();
  const emit = () => {
    state = compute();
    subs.forEach((fn) => fn());
  };
  queue.subscribe(emit);

  const select = (id: string) => {
    if (id === activeId || !rows.some((r) => r.id === id)) return;
    activeId = id;
    writeCache();
    emit();
  };

  const load = async () => {
    if (!api) return;
    await queue.idle(); // never read before our own pending writes land
    const since = seq;
    try {
      const list = await api.list();
      const mine = new Map(rows.map((r) => [r.id, r]));
      const keep = (id: string) => (changedAt.get(id) ?? 0) > since;
      const next = list
        // Deleted here while the list was loading.
        .filter((r) => mine.has(r.id) || !keep(r.id))
        .map((r): Row<T> => {
          const own = mine.get(r.id);
          if (own && keep(r.id)) return own;
          const unsaved = queue.unsaved(r.id); // a failed write: keep the edits
          return { id: r.id, name: r.name, value: unsaved !== undefined ? unsaved : codec.parse(r.data) };
        });
      // Created here while the list was loading, or not written yet.
      for (const r of rows) if ((keep(r.id) || drafts.has(r.id)) && !next.some((n) => n.id === r.id)) next.push(r);
      // Deleted on another device: its unsaved edits have nowhere to go.
      for (const r of rows) if (!next.some((n) => n.id === r.id)) queue.forget(r.id);
      if (!next.some((r) => r.id === activeId)) activeId = next[0]?.id ?? null;
      ready = true;
      rows = next;
      loadError = null;
      refreshedAt = Date.now();
      writeCache();
    } catch (e) {
      loadError = e instanceof Error ? e.message : String(e);
    }
    emit();
  };
  const refresh = () => (refreshing ??= load().finally(() => (refreshing = null)));

  return {
    configured: api != null,
    getState: () => state,
    subscribe: (fn) => {
      subs.add(fn);
      return () => subs.delete(fn);
    },
    refresh,
    select,
    start: () => {
      if (!api) return () => {};
      void refresh();
      const onVisibility = () => {
        if (document.visibilityState === "visible" && Date.now() - refreshedAt > REFRESH_MS) void refresh();
      };
      // Closing the tab with unsaved edits: the browser asks to confirm.
      const onUnload = (e: BeforeUnloadEvent) => {
        if (!queue.dirty()) return;
        e.preventDefault();
        e.returnValue = "";
      };
      document.addEventListener("visibilitychange", onVisibility);
      window.addEventListener("beforeunload", onUnload);
      return () => {
        document.removeEventListener("visibilitychange", onVisibility);
        window.removeEventListener("beforeunload", onUnload);
      };
    },
    update: (fn) => {
      if (!ready) return;
      let row = active();
      if (!row) {
        row = { id: newId(), name: defaultName(), value: none };
        rows = [...rows, row];
        activeId = row.id;
        drafts.add(row.id);
      }
      const { id } = row;
      const value = fn(row.value);
      rows = rows.map((r) => (r.id === id ? { ...r, value } : r));
      touch(id);
      writeCache();
      void queue.save(id, value); // notifies the subscribers
    },
    create: async (name, value) => {
      if (!api) throw new Error("no database");
      const r = await api.create({ id: newId(), name, data: codec.toJson(value) });
      rows = [...rows.filter((x) => x.id !== r.id), { id: r.id, name: r.name, value: codec.parse(r.data) }];
      touch(r.id);
      select(r.id);
    },
    rename: async (id, name) => {
      if (!api) throw new Error("no database");
      await queue.idle(); // it may still be being created
      await api.rename(id, name);
      rows = rows.map((r) => (r.id === id ? { ...r, name } : r));
      touch(id);
      writeCache();
      emit();
    },
    remove: async (id) => {
      if (!api) throw new Error("no database");
      await queue.idle();
      if (!drafts.has(id)) await api.remove(id);
      drafts.delete(id);
      rows = rows.filter((r) => r.id !== id);
      if (id === activeId) activeId = rows[0]?.id ?? null;
      writeCache();
      touch(id);
      queue.forget(id);
      emit();
    },
    retry: () => {
      if (activeId) void queue.retry(activeId);
    },
  };
}

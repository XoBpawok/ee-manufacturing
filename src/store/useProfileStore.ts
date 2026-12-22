import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { createProfileStore, type ProfileInfo, type ProfileState, type ProfileStore } from "./profileStore";

/** The profile side of a provider's value: which one is active, the list and what can be done with it. */
export interface ProfilesControl extends Omit<ProfileState<unknown>, "value"> {
  /** The database is set up (otherwise edits live in memory only). */
  configured: boolean;
  profiles: ProfileInfo[];
  select: (id: string) => void;
  /** Creates a profile (a copy of the active data, or empty) and makes it active. */
  create: (name: string, from: "current" | "empty") => Promise<void>;
  rename: (id: string, name: string) => Promise<void>;
  remove: (id: string) => Promise<void>;
  refresh: () => Promise<void>;
  retry: () => void;
}

function browserStorage(): Storage | null {
  try {
    return localStorage;
  } catch {
    return null;
  }
}

export function useProfileStore<T>(
  options: () => Omit<Parameters<typeof createProfileStore<T>>[0], "storage" | "newId">,
): { value: T; store: ProfileStore<T>; control: ProfilesControl } {
  const [{ store, empty }] = useState(() => {
    const opts = options();
    const store = createProfileStore<T>({ ...opts, storage: browserStorage(), newId: () => crypto.randomUUID() });
    return { store, empty: opts.empty };
  });
  useEffect(() => store.start(), [store]);
  const state = useSyncExternalStore(store.subscribe, store.getState);
  const control = useMemo<ProfilesControl>(() => {
    const { value: _value, ...rest } = state;
    return {
      ...rest,
      configured: store.configured,
      select: store.select,
      create: (name, from) => store.create(name, from === "current" ? store.getState().value : empty()),
      rename: store.rename,
      remove: store.remove,
      refresh: store.refresh,
      retry: store.retry,
    };
  }, [state, store, empty]);
  return { value: state.value, store, control };
}

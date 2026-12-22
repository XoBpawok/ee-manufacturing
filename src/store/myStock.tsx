import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import i18n from "i18next";
import { profilesApi } from "../api/profiles";
import { enabledTotal, newStationId, stationsFrom, stationsToJson, type StockStation } from "../domain/myStock";
import { useProfileStore, type ProfilesControl } from "./useProfileStore";

// "My stock" (#/stock): items the player owns, split into named stations: the active stock profile from
// the database. With the header switch on, the calculator takes the
// enabled stations free of charge (see domain/myStock.ts). Off by default.
const CACHE_KEY = "ec-manufacturing:activeStockProfile:v1";
const ENABLED_KEY = "ec-manufacturing:myStockEnabled:v1";

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // ignore
  }
}

// The stock used to live in this browser only; the database replaced it (user, 2026-12-22).
try {
  for (const v of ["v1", "v2"]) localStorage.removeItem(`ec-manufacturing:myStock:${v}`);
} catch {
  // ignore
}

interface Value {
  enabled: boolean;
  setEnabled: (on: boolean) => void;
  /** What the calculator takes: the sum over the enabled stations. */
  stock: Map<number, number>;
  stations: StockStation[];
  /** Adds an empty enabled station; returns its id. */
  addStation: (name: string) => string;
  renameStation: (id: string, name: string) => void;
  setStationEnabled: (id: string, on: boolean) => void;
  removeStation: (id: string) => void;
  clearStation: (id: string) => void;
  /** Sets the units of an item at a station; 0 or less removes it. */
  setStationQty: (id: string, itemId: number, qty: number) => void;
  /** Replaces everything at a station (import from the game). */
  replaceStationItems: (id: string, items: Map<number, number>) => void;
  profiles: ProfilesControl;
}

const Ctx = createContext<Value | null>(null);

export function MyStockProvider({ children }: { children: ReactNode }) {
  const [enabled, setEnabledState] = useState(() => read(ENABLED_KEY) === "1");
  const {
    value: stations,
    store,
    control: profiles,
  } = useProfileStore<StockStation[]>(() => ({
    api: profilesApi("stock"),
    codec: {
      parse: (d) => stationsFrom((d as { stations?: unknown } | null)?.stations),
      toJson: (v) => ({ stations: stationsToJson(v) }),
    },
    empty: () => [],
    defaultName: () => i18n.t("profiles.defaultName"),
    cacheKey: CACHE_KEY,
  }));

  const setEnabled = useCallback((on: boolean) => {
    setEnabledState(on);
    write(ENABLED_KEY, on ? "1" : "0");
  }, []);

  const update = store.update;
  const patch = useCallback(
    (id: string, fn: (s: StockStation) => StockStation) => update((prev) => prev.map((s) => (s.id === id ? fn(s) : s))),
    [update],
  );

  const addStation = useCallback(
    (name: string) => {
      const id = newStationId(store.getState().value);
      update((prev) => [...prev, { id, name, enabled: true, items: new Map() }]);
      return id;
    },
    [store, update],
  );
  const renameStation = useCallback((id: string, name: string) => patch(id, (s) => ({ ...s, name })), [patch]);
  const setStationEnabled = useCallback(
    (id: string, on: boolean) => patch(id, (s) => ({ ...s, enabled: on })),
    [patch],
  );
  const removeStation = useCallback((id: string) => update((prev) => prev.filter((s) => s.id !== id)), [update]);
  const clearStation = useCallback((id: string) => patch(id, (s) => ({ ...s, items: new Map() })), [patch]);
  const setStationQty = useCallback(
    (id: string, itemId: number, qty: number) =>
      patch(id, (s) => {
        const items = new Map(s.items);
        if (qty > 0) items.set(itemId, qty);
        else items.delete(itemId);
        return { ...s, items };
      }),
    [patch],
  );
  const replaceStationItems = useCallback(
    (id: string, items: Map<number, number>) => patch(id, (s) => ({ ...s, items: new Map(items) })),
    [patch],
  );

  const stock = useMemo(() => enabledTotal(stations), [stations]);
  const value = useMemo(
    () => ({
      enabled,
      setEnabled,
      stock,
      stations,
      addStation,
      renameStation,
      setStationEnabled,
      removeStation,
      clearStation,
      setStationQty,
      replaceStationItems,
      profiles,
    }),
    [
      enabled,
      setEnabled,
      stock,
      stations,
      addStation,
      renameStation,
      setStationEnabled,
      removeStation,
      clearStation,
      setStationQty,
      replaceStationItems,
      profiles,
    ],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useMyStock(): Value {
  const v = useContext(Ctx);
  if (!v) throw new Error("useMyStock outside MyStockProvider");
  return v;
}

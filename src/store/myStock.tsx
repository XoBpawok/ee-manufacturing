import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import i18n from "i18next";
import { enabledTotal, newStationId, parseStations, serializeStations, type StockStation } from "../domain/myStock";

// "My stock" (#/stock): items the player owns, split into named stations, saved in this browser.
// With the header switch on, the calculator takes the enabled stations free of charge (see
// domain/myStock.ts). Off by default. The flat v1 stock is migrated into one station (and kept).
const STATIONS_KEY = "ec-manufacturing:myStock:v2";
const LEGACY_KEY = "ec-manufacturing:myStock:v1";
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
}

const noop = () => {};
const Ctx = createContext<Value>({
  enabled: false,
  setEnabled: noop,
  stock: new Map(),
  stations: [],
  addStation: () => "",
  renameStation: noop,
  setStationEnabled: noop,
  removeStation: noop,
  clearStation: noop,
  setStationQty: noop,
  replaceStationItems: noop,
});

export function MyStockProvider({ children }: { children: ReactNode }) {
  const [enabled, setEnabledState] = useState(() => read(ENABLED_KEY) === "1");
  const [stations, setStations] = useState(() =>
    parseStations(read(STATIONS_KEY), read(LEGACY_KEY), i18n.t("stock.defaultStation")),
  );

  const setEnabled = useCallback((on: boolean) => {
    setEnabledState(on);
    write(ENABLED_KEY, on ? "1" : "0");
  }, []);

  // Latest stations, so addStation can pick a fresh id synchronously.
  const stationsRef = useRef(stations);
  const update = useCallback((fn: (prev: StockStation[]) => StockStation[]) => {
    setStations((prev) => {
      const next = fn(prev);
      stationsRef.current = next;
      write(STATIONS_KEY, serializeStations(next));
      return next;
    });
  }, []);
  const patch = useCallback(
    (id: string, fn: (s: StockStation) => StockStation) => update((prev) => prev.map((s) => (s.id === id ? fn(s) : s))),
    [update],
  );

  const addStation = useCallback(
    (name: string) => {
      const id = newStationId(stationsRef.current);
      update((prev) => [...prev, { id, name, enabled: true, items: new Map() }]);
      return id;
    },
    [update],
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
    ],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useMyStock(): Value {
  return useContext(Ctx);
}

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { parseStock, serializeStock } from "../domain/myStock";

// "My stock" (#/stock): items the player owns, saved in this browser. With the header switch
// on, the calculator takes them free of charge (see domain/myStock.ts). Off by default.
const STOCK_KEY = "ec-manufacturing:myStock:v1";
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
  stock: Map<number, number>;
  /** Sets the units of an item; 0 or less removes it. */
  setQty: (itemId: number, qty: number) => void;
  clear: () => void;
}

const Ctx = createContext<Value>({
  enabled: false,
  setEnabled: () => {},
  stock: new Map(),
  setQty: () => {},
  clear: () => {},
});

export function MyStockProvider({ children }: { children: ReactNode }) {
  const [enabled, setEnabledState] = useState(() => read(ENABLED_KEY) === "1");
  const [stock, setStock] = useState(() => parseStock(read(STOCK_KEY)));

  const setEnabled = useCallback((on: boolean) => {
    setEnabledState(on);
    write(ENABLED_KEY, on ? "1" : "0");
  }, []);

  const update = useCallback((fn: (prev: Map<number, number>) => Map<number, number>) => {
    setStock((prev) => {
      const next = fn(prev);
      write(STOCK_KEY, serializeStock(next));
      return next;
    });
  }, []);

  const setQty = useCallback(
    (itemId: number, qty: number) =>
      update((prev) => {
        const next = new Map(prev);
        if (qty > 0) next.set(itemId, qty);
        else next.delete(itemId);
        return next;
      }),
    [update],
  );
  const clear = useCallback(() => update(() => new Map()), [update]);

  const value = useMemo(
    () => ({ enabled, setEnabled, stock, setQty, clear }),
    [enabled, setEnabled, stock, setQty, clear],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useMyStock(): Value {
  return useContext(Ctx);
}

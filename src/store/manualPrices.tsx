import { createContext, useCallback, useContext, useState, type ReactNode } from "react";

// Global "manual prices" switch. Off (default): every price comes from live market orders.
// On: price overrides (Supabase `prices`) apply — to play with what-if profitability.
const KEY = "ec-manufacturing:manualPrices:v1";

function load(): boolean {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

const Ctx = createContext<{ manual: boolean; setManual: (on: boolean) => void }>({
  manual: false,
  setManual: () => {},
});

export function ManualPricesProvider({ children }: { children: ReactNode }) {
  const [manual, setState] = useState(load);
  const setManual = useCallback((on: boolean) => {
    setState(on);
    try {
      localStorage.setItem(KEY, on ? "1" : "0");
    } catch {
      // ignore
    }
  }, []);
  return <Ctx.Provider value={{ manual, setManual }}>{children}</Ctx.Provider>;
}

export function useManualPrices() {
  return useContext(Ctx);
}

/** Shared empty map: overrides in effect when manual prices are off. */
export const NO_OVERRIDES: Map<number, number> = new Map();

import { createContext, useCallback, useContext, useState, type ReactNode } from "react";

// Calculator auto-optimization (buy vs craft picked for every node). On by default; switched off only in
// the header's "Advanced" popover, so the choice is remembered.
const KEY = "ec-manufacturing:autoOptimize:v1";

function load(): boolean {
  try {
    return localStorage.getItem(KEY) !== "0";
  } catch {
    return true;
  }
}

const Ctx = createContext<{ auto: boolean; setAuto: (on: boolean) => void }>({ auto: true, setAuto: () => {} });

export function AutoOptimizeProvider({ children }: { children: ReactNode }) {
  const [auto, setState] = useState(load);
  const setAuto = useCallback((on: boolean) => {
    setState(on);
    try {
      localStorage.setItem(KEY, on ? "1" : "0");
    } catch {
      // ignore
    }
  }, []);
  return <Ctx.Provider value={{ auto, setAuto }}>{children}</Ctx.Provider>;
}

export function useAutoOptimize() {
  return useContext(Ctx);
}

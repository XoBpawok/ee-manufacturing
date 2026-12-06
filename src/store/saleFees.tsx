import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { DEFAULT_SALE_FEES, parseSaleFees, saleFeeFraction, type SaleFees } from "../domain/fees";

// Selling fees (sales tax + broker / contract fee), kept in localStorage so they survive reloads.
const KEY = "ec-manufacturing:saleFees:v1";

function load(): SaleFees {
  try {
    const raw = localStorage.getItem(KEY);
    return raw == null ? DEFAULT_SALE_FEES : parseSaleFees(JSON.parse(raw));
  } catch {
    return DEFAULT_SALE_FEES;
  }
}

interface Value {
  fees: SaleFees;
  /** Share of the sale price lost to fees (0..1); 0 when off. */
  feeFraction: number;
  setFees: (patch: Partial<SaleFees>) => void;
}

const Ctx = createContext<Value>({
  fees: DEFAULT_SALE_FEES,
  feeFraction: 0,
  setFees: () => {},
});

export function SaleFeesProvider({ children }: { children: ReactNode }) {
  const [fees, setState] = useState(load);
  const setFees = useCallback((patch: Partial<SaleFees>) => {
    setState((prev) => {
      const next = parseSaleFees({ ...prev, ...patch });
      try {
        localStorage.setItem(KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);
  const value = useMemo(() => ({ fees, feeFraction: saleFeeFraction(fees), setFees }), [fees, setFees]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSaleFees() {
  return useContext(Ctx);
}

import { useCallback, useState } from "react";

// Number of parallel production lines (jobs are spread evenly over them), kept in localStorage.
const KEY = "ec-manufacturing:productionLines:v1";
export const MAX_PRODUCTION_LINES = 50;

function load(): number {
  try {
    const n = Number(localStorage.getItem(KEY));
    return Number.isFinite(n) && n >= 1 ? Math.min(MAX_PRODUCTION_LINES, Math.floor(n)) : 1;
  } catch {
    return 1;
  }
}

export function useProductionLines(): [number, (n: number) => void] {
  const [lines, setState] = useState(load);
  const set = useCallback((n: number) => {
    const v = Math.min(MAX_PRODUCTION_LINES, Math.max(1, Math.floor(n) || 1));
    setState(v);
    try {
      localStorage.setItem(KEY, String(v));
    } catch {
      // ignore
    }
  }, []);
  return [lines, set];
}

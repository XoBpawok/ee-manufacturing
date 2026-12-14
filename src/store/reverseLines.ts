import { useCallback, useState } from "react";
import { MAX_PRODUCTION_LINES } from "./productionLines";

// Reverse-engineering lines (their own queues in game, separate from manufacturing), kept in localStorage.
const KEY = "ec-manufacturing:reverseLines:v1";

function load(): number {
  try {
    const n = Number(localStorage.getItem(KEY));
    return Number.isFinite(n) && n >= 1 ? Math.min(MAX_PRODUCTION_LINES, Math.floor(n)) : 1;
  } catch {
    return 1;
  }
}

export function useReverseLines(): [number, (n: number) => void] {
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

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { fetchCorpSheet, type CorpSheet } from "../api/corpStock";
import type { GameData } from "../api/types";
import { corpStockById, withCorpStock, type CorpMode, type CorpStock } from "../domain/corpStock";
import type { Books } from "../domain/orderbook";

// Global "corp market" switch. On: the corp sheet's stock joins the order books at the Jita
// price — bought first at a tie ("tie") or before any market order ("always"; see CorpMode).
// Off (default): market orders only.
const KEY = "ec-manufacturing:corpStock:v1";
const MODE_KEY = "ec-manufacturing:corpStockMode:v1";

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

type SheetState =
  { status: "idle" } | { status: "loading" } | { status: "ok"; sheet: CorpSheet } | { status: "error"; error: string };

interface Value {
  enabled: boolean;
  setEnabled: (on: boolean) => void;
  mode: CorpMode;
  setMode: (mode: CorpMode) => void;
  state: SheetState;
  /** Fetch the sheet again. */
  reload: () => void;
}

const Ctx = createContext<Value>({
  enabled: false,
  setEnabled: () => {},
  mode: "tie",
  setMode: () => {},
  state: { status: "idle" },
  reload: () => {},
});

export function CorpStockProvider({ children }: { children: ReactNode }) {
  const [enabled, setEnabledState] = useState(() => read(KEY) === "1");
  const [mode, setModeState] = useState<CorpMode>(() => (read(MODE_KEY) === "always" ? "always" : "tie"));
  const [state, setSheet] = useState<SheetState>({ status: "idle" });
  const [reloadKey, setReloadKey] = useState(0);

  const setEnabled = useCallback((on: boolean) => {
    setEnabledState(on);
    write(KEY, on ? "1" : "0");
  }, []);
  const setMode = useCallback((m: CorpMode) => {
    setModeState(m);
    write(MODE_KEY, m);
  }, []);
  const reload = useCallback(() => setReloadKey((k) => k + 1), []);

  // Loaded when first switched on (and on reload); kept while the page lives.
  const loadedKey = useRef<number | null>(null);
  useEffect(() => {
    if (!enabled || loadedKey.current === reloadKey) return;
    loadedKey.current = reloadKey;
    let alive = true;
    setSheet({ status: "loading" });
    fetchCorpSheet()
      .then((sheet) => alive && setSheet({ status: "ok", sheet }))
      .catch((e: unknown) => alive && setSheet({ status: "error", error: e instanceof Error ? e.message : String(e) }));
    return () => {
      alive = false;
      loadedKey.current = null; // unmounted / re-run before the answer: load again
    };
  }, [enabled, reloadKey]);

  const value = useMemo(
    () => ({ enabled, setEnabled, mode, setMode, state, reload }),
    [enabled, setEnabled, mode, setMode, state, reload],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useCorpStockSwitch() {
  return useContext(Ctx);
}

/** Corp stock by item id while the switch is on and the sheet is loaded; null otherwise. */
export function useCorpStock(data: GameData | null): CorpStock | null {
  const { enabled, state } = useContext(Ctx);
  const sheet = state.status === "ok" ? state.sheet : null;
  return useMemo(
    () => (enabled && sheet && data?.nameByItemId ? corpStockById(sheet.rows, data.nameByItemId).stock : null),
    [enabled, sheet, data],
  );
}

/** `books` with the corp stock added (the same map when the switch is off). */
export function useCorpBooks(books: Books, data: GameData | null): Books {
  const stock = useCorpStock(data);
  const { mode } = useContext(Ctx);
  return useMemo(() => withCorpStock(books, stock, mode), [books, stock, mode]);
}

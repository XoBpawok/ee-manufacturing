import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

// Colour theme: follows the OS by default (live), or forced light / dark. Kept in localStorage.
const KEY = "ec-manufacturing:theme:v1";

export type ThemeMode = "system" | "light" | "dark";

function load(): ThemeMode {
  try {
    const v = localStorage.getItem(KEY);
    return v === "light" || v === "dark" || v === "system" ? v : "system";
  } catch {
    return "system";
  }
}

const query = () =>
  typeof window.matchMedia === "function" ? window.matchMedia("(prefers-color-scheme: dark)") : null;

interface Value {
  mode: ThemeMode;
  /** What is actually shown: the OS preference when mode is "system". */
  dark: boolean;
  setMode: (m: ThemeMode) => void;
}

const Ctx = createContext<Value>({ mode: "system", dark: false, setMode: () => {} });

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<ThemeMode>(load);
  const [systemDark, setSystemDark] = useState(() => query()?.matches ?? false);
  useEffect(() => {
    const mq = query();
    if (!mq) return;
    const on = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  const dark = mode === "dark" || (mode === "system" && systemDark);
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = dark ? "dark" : "light";
    root.style.colorScheme = dark ? "dark" : "light";
  }, [dark]);
  const value = useMemo(
    () => ({
      mode,
      dark,
      setMode: (m: ThemeMode) => {
        setModeState(m);
        try {
          localStorage.setItem(KEY, m);
        } catch {
          // ignore
        }
      },
    }),
    [mode, dark],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useTheme() {
  return useContext(Ctx);
}

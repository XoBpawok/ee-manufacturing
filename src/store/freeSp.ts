import { useCallback, useState } from "react";

// Unspent SP of the player, per skill profile (each game account has its own), in localStorage.
const KEY = "ec-manufacturing:freeSp:v1";
const NO_PROFILE = "-";

function load(): Record<string, number> {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    if (!v || typeof v !== "object" || Array.isArray(v)) return {};
    return Object.fromEntries(Object.entries(v).filter(([, n]) => Number.isFinite(n) && n >= 0));
  } catch {
    return {};
  }
}

export function useFreeSp(profileId: string | null): [number | null, (sp: number | null) => void] {
  const [all, setAll] = useState(load);
  const id = profileId ?? NO_PROFILE;
  const set = useCallback(
    (sp: number | null) =>
      setAll((prev) => {
        const next = { ...prev };
        if (sp == null) delete next[id];
        else next[id] = Math.max(0, Math.floor(sp));
        try {
          localStorage.setItem(KEY, JSON.stringify(next));
        } catch {
          // ignore
        }
        return next;
      }),
    [id],
  );
  return [all[id] ?? null, set];
}

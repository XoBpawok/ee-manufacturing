import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { SkillLevels } from "../domain/skills";

// The player's own industry skill levels (skills page). Used by the rating and, unless the
// calculator sets custom levels for one check, by the calculator. Missing skill = level 5.
// Same key the calculator used before, so levels set there carry over.
const KEY = "ec-manufacturing:skillLevels:v1";

function load(): SkillLevels {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return new Map();
    const obj = JSON.parse(raw) as Record<string, number>;
    return new Map(Object.entries(obj).filter(([, v]) => Number.isFinite(v)));
  } catch {
    return new Map();
  }
}

interface SkillProfile {
  levels: SkillLevels;
  /** Stable content key of `levels` (for memo deps / caches). */
  levelsKey: string;
  /** The player has set at least one level (otherwise every skill counts as 5). */
  isSet: boolean;
  setLevel: (name: string, level: number) => void;
  setLevels: (levels: SkillLevels) => void;
}

const Ctx = createContext<SkillProfile | null>(null);

export function skillLevelsKey(levels: SkillLevels): string {
  return JSON.stringify([...levels].sort((a, b) => a[0].localeCompare(b[0])));
}

export function SkillProfileProvider({ children }: { children: ReactNode }) {
  const [levels, setLevelsState] = useState<SkillLevels>(load);

  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(levels)));
    } catch {
      // ignore
    }
  }, [levels]);

  const setLevel = useCallback((name: string, level: number) => {
    setLevelsState((prev) => new Map(prev).set(name, level));
  }, []);
  const setLevels = useCallback((next: SkillLevels) => setLevelsState(new Map(next)), []);
  const levelsKey = useMemo(() => skillLevelsKey(levels), [levels]);

  const value = useMemo(
    () => ({ levels, levelsKey, isSet: levels.size > 0, setLevel, setLevels }),
    [levels, levelsKey, setLevel, setLevels],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSkillProfile(): SkillProfile {
  const v = useContext(Ctx);
  if (!v) throw new Error("useSkillProfile outside SkillProfileProvider");
  return v;
}

import { createContext, useCallback, useContext, useMemo, type ReactNode } from "react";
import i18n from "i18next";
import { profilesApi } from "../api/profiles";
import { levelsFrom, type SkillLevels } from "../domain/skills";
import { useProfileStore, type ProfilesControl } from "./useProfileStore";

// The player's industry skill levels (skills page): the active skill profile from the database.
// Used by the rating and, unless the calculator sets custom levels for one check,
// by the calculator. Missing skill = level 5.
const CACHE_KEY = "ec-manufacturing:activeSkillProfile:v1";

// Levels used to live in this browser only; the database replaced them (user, 2026-12-22).
try {
  localStorage.removeItem("ec-manufacturing:skillLevels:v1");
} catch {
  // ignore
}

interface SkillProfile {
  levels: SkillLevels;
  /** Stable content key of `levels` (for memo deps / caches). */
  levelsKey: string;
  /** The player has set at least one level (otherwise every skill counts as 5). */
  isSet: boolean;
  setLevel: (name: string, level: number) => void;
  setLevels: (levels: SkillLevels) => void;
  profiles: ProfilesControl;
}

const Ctx = createContext<SkillProfile | null>(null);

export function skillLevelsKey(levels: SkillLevels): string {
  return JSON.stringify([...levels].sort((a, b) => a[0].localeCompare(b[0])));
}

export function SkillProfileProvider({ children }: { children: ReactNode }) {
  const {
    value: levels,
    store,
    control: profiles,
  } = useProfileStore<SkillLevels>(() => ({
    api: profilesApi("skills"),
    codec: {
      parse: (d) => levelsFrom((d as { levels?: unknown } | null)?.levels),
      toJson: (v) => ({ levels: Object.fromEntries(v) }),
    },
    empty: () => new Map(),
    defaultName: () => i18n.t("profiles.defaultName"),
    cacheKey: CACHE_KEY,
  }));

  const setLevel = useCallback(
    (name: string, level: number) => store.update((prev) => new Map(prev).set(name, level)),
    [store],
  );
  const setLevels = useCallback((next: SkillLevels) => store.update(() => new Map(next)), [store]);
  const levelsKey = useMemo(() => skillLevelsKey(levels), [levels]);

  const value = useMemo(
    () => ({ levels, levelsKey, isSet: levels.size > 0, setLevel, setLevels, profiles }),
    [levels, levelsKey, setLevel, setLevels, profiles],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSkillProfile(): SkillProfile {
  const v = useContext(Ctx);
  if (!v) throw new Error("useSkillProfile outside SkillProfileProvider");
  return v;
}

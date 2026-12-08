import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { GameData } from "../api/types";
import { applyFacility, DEFAULT_FACILITY_SETUP, facilitySetupKey, type FacilitySetup } from "../domain/facility";

// Where the player builds: structure, its modules, corp tech (skills page). The calculator,
// the rating and «Вигідно до» use it. Saved in this browser.
const KEY = "ec-manufacturing:facility:v1";

function load(): FacilitySetup {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return DEFAULT_FACILITY_SETUP;
    const obj = JSON.parse(raw) as Partial<FacilitySetup>;
    if (typeof obj.building !== "string") return DEFAULT_FACILITY_SETUP;
    const levels: Record<string, number> = {};
    for (const [k, v] of Object.entries(obj.levels ?? {})) if (Number.isFinite(v)) levels[k] = v;
    return { building: obj.building, levels };
  } catch {
    return DEFAULT_FACILITY_SETUP;
  }
}

interface FacilityProfile {
  setup: FacilitySetup;
  /** Stable content key of `setup` (memo deps). */
  setupKey: string;
  setBuilding: (key: string) => void;
  setLevel: (key: string, level: number) => void;
  setSetup: (setup: FacilitySetup) => void;
}

const Ctx = createContext<FacilityProfile | null>(null);

export function FacilityProfileProvider({ children }: { children: ReactNode }) {
  const [setup, setSetupState] = useState<FacilitySetup>(load);

  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(setup));
    } catch {
      // ignore
    }
  }, [setup]);

  const setBuilding = useCallback((building: string) => setSetupState((prev) => ({ ...prev, building })), []);
  const setLevel = useCallback(
    (key: string, level: number) => setSetupState((prev) => ({ ...prev, levels: { ...prev.levels, [key]: level } })),
    [],
  );
  const setSetup = useCallback((next: FacilitySetup) => setSetupState(next), []);
  const setupKey = useMemo(() => facilitySetupKey(setup), [setup]);

  const value = useMemo(
    () => ({ setup, setupKey, setBuilding, setLevel, setSetup }),
    [setup, setupKey, setBuilding, setLevel, setSetup],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useFacilityProfile(): FacilityProfile {
  const v = useContext(Ctx);
  if (!v) throw new Error("useFacilityProfile outside FacilityProfileProvider");
  return v;
}

/** Game data as it runs in the player's facility (recipes adjusted); null stays null. */
export function useFacilityData(raw: GameData | null): GameData | null {
  const { setup, setupKey } = useFacilityProfile();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => (raw ? applyFacility(raw, setup) : null), [raw, setupKey]);
}

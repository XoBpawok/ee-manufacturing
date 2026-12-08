import { describe, expect, it } from "vitest";
import type { GameData, Recipe } from "../api/types";
import { normalizeFacilities, type RawFacilities } from "../api/normalize";
import {
  applyFacility,
  DEFAULT_FACILITY_SETUP,
  facilityBonuses,
  facilityBreakdown,
  facilityName,
  NO_FACILITY,
  typicalPassRates,
} from "./facility";
import { materialAmend, effectivePassRate } from "./skills";

// Excerpt of echoes.mobi /data/facilities.json (2026-12-08).
const raw: RawFacilities = {
  default_building: "corp_outpost",
  buildings: [
    {
      key: "npc_station",
      names: { en: "NPC Station" },
      npc: true,
      base_ship: 0,
      base_cap: 0,
      base_re_bp: 0,
      base_re_mod: 0,
    },
    {
      key: "keepstar",
      names: { en: "Keepstar", kr: "키프스타" },
      base_ship: 3,
      base_cap: 3,
      base_intermediate: 3,
      base_chip: 3,
      base_structure: 3,
      base_re_bp: 10,
      base_re_mod: 10,
    },
  ],
  modules: [
    { key: "assembly_workshop", names: { en: "Assembly Workshop Module" }, channel: "ship", values: [1, 3, 5, 7] },
    { key: "parts_factory", names: { en: "Capital Ship Parts Factory Module" }, channel: "cap", values: [1, 2, 3, 4] },
    { key: "weird", names: { en: "Unknown" }, channel: "laser", values: [9] },
  ],
  corptech: [
    {
      key: "cap_manu_tech",
      names: { en: "Capital Ship Manufacture Technology Upgrade" },
      channel: "cap",
      values: [0.4, 0.8, 1.2, 1.6, 2, 2.4, 2.8, 3.2, 3.6, 4],
    },
  ],
  re_modules: [{ key: "space_lab", names: { en: "Space Lab" }, channel: "module", values: [10, 15, 20, 25] }],
};
const facilities = normalizeFacilities(raw);

const recipe = (over: Partial<Recipe>): Recipe => ({
  itemId: 1,
  blueprintId: 2,
  name: "X",
  categoryName: "",
  groupName: "",
  groupId: 0,
  kind: "manufacture",
  outputNumber: 1,
  manufactureCost: 0,
  manufactureTime: 0,
  passRate: 1,
  skills: [],
  materialBase: 150,
  materialFloor: 75,
  materials: [],
  ...over,
});

const data = (recipes: Recipe[]): GameData => ({
  craftables: [],
  iconByItemId: new Map(),
  skillByName: new Map(),
  facilities,
  recipeByItemId: new Map(recipes.map((r) => [r.itemId, r])),
});

describe("normalizeFacilities", () => {
  it("maps reverse channels and drops unknown ones", () => {
    expect(facilities.upgrades.map((u) => [u.key, u.channel, u.kind])).toEqual([
      ["assembly_workshop", "ship", "module"],
      ["parts_factory", "cap", "module"],
      ["cap_manu_tech", "cap", "corptech"],
      ["space_lab", "reverse_module", "module"],
    ]);
    expect(facilities.buildings[1].base).toMatchObject({ cap: 3, reverse_blueprint: 10, reverse_module: 10 });
  });
});

describe("facilityBonuses", () => {
  it("sums building base, module tier and corp tech level per channel", () => {
    const b = facilityBonuses(facilities, {
      building: "keepstar",
      levels: { parts_factory: 4, cap_manu_tech: 10, space_lab: 2 },
    });
    expect(b.get("cap")).toBeCloseTo(3 + 4 + 4);
    expect(b.get("ship")).toBe(3);
    expect(b.get("reverse_module")).toBe(10 + 15);
  });

  it("NPC station without upgrades gives nothing", () => {
    expect(facilityBonuses(facilities, NO_FACILITY).size).toBe(0);
  });

  it("levels beyond the last tier count as the last tier", () => {
    expect(facilityBonuses(facilities, { building: "npc_station", levels: { assembly_workshop: 9 } }).get("ship")).toBe(
      7,
    );
  });
});

describe("applyFacility", () => {
  it("lowers the material amend by the channel's points, down to the floor (echoes.mobi /estimate)", () => {
    // Naglfar at max skills: 150 − 55 = 95; with 10 facility points → 85.
    const naglfar = recipe({ facilityChannel: "cap", skills: [], materialBase: 150 - 55 });
    const d = applyFacility(data([naglfar]), { building: "keepstar", levels: { parts_factory: 4, cap_manu_tech: 5 } });
    expect(materialAmend(d.recipeByItemId.get(1)!, new Map(), new Map())).toBeCloseTo(95 - 3 - 4 - 2);
    const deep = applyFacility(data([recipe({ facilityChannel: "cap", materialBase: 80 })]), {
      building: "keepstar",
      levels: { parts_factory: 4 },
    });
    expect(materialAmend(deep.recipeByItemId.get(1)!, new Map(), new Map())).toBe(75);
  });

  it("raises reverse success multiplicatively, capped at 100% (0.25 + 15 pts → 0.2875)", () => {
    const none = new Map();
    const re = recipe({
      itemId: 1,
      kind: "reverse",
      passRate: 0.25,
      materialBase: 100,
      facilityChannel: "reverse_module",
    });
    const sure = recipe({
      itemId: 2,
      kind: "reverse",
      passRate: 0.95,
      materialBase: 100,
      facilityChannel: "reverse_module",
    });
    const d = applyFacility(data([re, sure]), { building: "npc_station", levels: { space_lab: 2 } });
    expect(d.recipeByItemId.get(1)!.facilityRatePoints).toBe(15);
    expect(effectivePassRate(d.recipeByItemId.get(1)!, none, none)).toBeCloseTo(0.2875);
    expect(d.recipeByItemId.get(1)!.materialBase).toBe(100);
    expect(effectivePassRate(d.recipeByItemId.get(2)!, none, none)).toBe(1);
  });

  it("leaves recipes without a channel (or another channel) untouched", () => {
    const none = recipe({ itemId: 1 });
    const ship = recipe({ itemId: 2, facilityChannel: "ship" });
    const d = applyFacility(data([none, ship]), { building: "npc_station", levels: { parts_factory: 4 } });
    expect(d.recipeByItemId.get(1)).toBe(none);
    expect(d.recipeByItemId.get(2)).toBe(ship);
  });

  it("returns the same data when there is no bonus", () => {
    const d = data([recipe({ facilityChannel: "cap" })]);
    expect(applyFacility(d, NO_FACILITY)).toBe(d);
  });

  it("default setup is the user's Keepstar", () => {
    expect(DEFAULT_FACILITY_SETUP.building).toBe("keepstar");
  });
});

describe("facilityName", () => {
  it("maps app language codes to echoes.mobi ones, falls back to English", () => {
    expect(facilityName({ en: "Keepstar", kr: "키프스타" }, "ko")).toBe("키프스타");
    expect(facilityName({ en: "Keepstar" }, "uk")).toBe("Keepstar");
  });
});

describe("facilityBreakdown", () => {
  it("lists the building first, then each fitted upgrade; sums to the channel bonus", () => {
    const setup = { building: "keepstar", levels: { parts_factory: 4, cap_manu_tech: 5, assembly_workshop: 2 } };
    const parts = facilityBreakdown(facilities, setup, "cap");
    expect(parts.map((p) => [p.key, p.kind, p.level, p.points])).toEqual([
      ["keepstar", "building", 0, 3],
      ["parts_factory", "module", 4, 4],
      ["cap_manu_tech", "corptech", 5, 2],
    ]);
    expect(parts.reduce((s, p) => s + p.points, 0)).toBeCloseTo(facilityBonuses(facilities, setup).get("cap")!);
  });

  it("NPC station adds no part", () => {
    expect(
      facilityBreakdown(facilities, { building: "npc_station", levels: { space_lab: 4 } }, "reverse_module"),
    ).toEqual([expect.objectContaining({ key: "space_lab", points: 25 })]);
  });
});

describe("typicalPassRates", () => {
  it("most common base success rate per reverse channel", () => {
    const re = (itemId: number, passRate: number, ch: "reverse_blueprint" | "reverse_module") =>
      recipe({ itemId, kind: "reverse", passRate, facilityChannel: ch });
    const d = data([
      re(1, 0.4, "reverse_blueprint"),
      re(2, 0.4, "reverse_blueprint"),
      re(3, 0.8, "reverse_blueprint"),
      re(4, 0.25, "reverse_module"),
    ]);
    expect(typicalPassRates(d)).toEqual({ reverse_blueprint: 0.4, reverse_module: 0.25 });
  });
});

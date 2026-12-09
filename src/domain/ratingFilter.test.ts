import { describe, expect, it } from "vitest";
import { categoryState, groupKey, isShown, toggleCategory, toggleGroup } from "./ratingFilter";

const groups = ["Cruisers", "Frigates", "Destroyers"];
const k = (g: string) => groupKey("Ships", g);

describe("ratingFilter", () => {
  it("старий формат (лише категорії) ховає всю категорію", () => {
    const d = new Set(["Ships"]);
    expect(isShown(d, { categoryName: "Ships", groupName: "Frigates" })).toBe(false);
    expect(isShown(d, { categoryName: "Implants", groupName: "Implants" })).toBe(true);
    expect(categoryState(d, "Ships", groups)).toBe("off");
  });

  it("вимкнена група ховає лише її; категорія — частково", () => {
    const d = toggleGroup(new Set(), "Ships", "Frigates", groups);
    expect(d).toEqual(new Set([k("Frigates")]));
    expect(isShown(d, { categoryName: "Ships", groupName: "Frigates" })).toBe(false);
    expect(isShown(d, { categoryName: "Ships", groupName: "Cruisers" })).toBe(true);
    expect(categoryState(d, "Ships", groups)).toBe("partial");
  });

  it("група у вимкненій категорії вмикає лише її", () => {
    const d = toggleGroup(new Set(["Ships"]), "Ships", "Cruisers", groups);
    expect(d).toEqual(new Set([k("Frigates"), k("Destroyers")]));
    expect(categoryState(d, "Ships", groups)).toBe("partial");
  });

  it("вимкнули останню групу → зберігається як категорія", () => {
    const d = toggleGroup(new Set([k("Frigates"), k("Destroyers")]), "Ships", "Cruisers", groups);
    expect(d).toEqual(new Set(["Ships"]));
  });

  it("категорія: увімкнена → вимкнена; частково або вимкнена → уся ввімкнена", () => {
    expect(toggleCategory(new Set(), "Ships", groups)).toEqual(new Set(["Ships"]));
    expect(toggleCategory(new Set([k("Frigates"), "Other"]), "Ships", groups)).toEqual(new Set(["Other"]));
    expect(toggleCategory(new Set(["Ships"]), "Ships", groups)).toEqual(new Set());
  });
});

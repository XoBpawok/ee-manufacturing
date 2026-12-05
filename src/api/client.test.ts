import { afterEach, describe, expect, it, vi } from "vitest";
import { loadGameData } from "./client";

const emptyBundle: Record<string, unknown> = {
  "blueprints.json": { blueprints: [] },
  "re-recipes.json": { recipes: [] },
  "prices.json": { prices: { "41000000000": { avg: 7 } } },
  "skills.json": { by_material_attr: {} },
  "names.en.json": { items: {}, categories: {}, groups: {}, species: {} },
  "items.json": {},
};

function stubFetch(live: (file: string) => unknown) {
  const calls: string[] = [];
  vi.stubGlobal("fetch", async (url: string) => {
    calls.push(url);
    const file = url.slice(url.lastIndexOf("/") + 1);
    const body = url.startsWith("https://echoes.mobi/") ? live(file) : emptyBundle[file];
    return { ok: true, status: 200, json: async () => body } as Response;
  });
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("loadGameData", () => {
  it("uses live echoes.mobi data when it is valid", async () => {
    const calls = stubFetch((file) => emptyBundle[file]);
    const data = await loadGameData();
    expect(data.priceByItemId.get(41000000000)).toBe(7);
    expect(calls.every((u) => u.startsWith("https://echoes.mobi/data/"))).toBe(true);
  });

  it("falls back to the snapshot when live JSON has an unexpected shape", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const calls = stubFetch(() => ({})); // valid JSON, wrong format
    const data = await loadGameData();
    expect(data.priceByItemId.get(41000000000)).toBe(7);
    expect(calls.some((u) => !u.startsWith("https://echoes.mobi/"))).toBe(true);
  });
});

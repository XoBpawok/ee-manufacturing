import { afterEach, describe, expect, it, vi } from "vitest";
import { parsePlexHistory } from "./plexHistory";

describe("parsePlexHistory", () => {
  it("sorts and maps dates to UTC ms", () => {
    const r = parsePlexHistory({
      updated_at: "2026-12-09T16:41:40+00:00",
      points: [
        ["2020-08-25", 20, 21],
        ["2020-08-18", 10, 11],
      ],
    });
    expect(r.updatedAt).toBe(Date.UTC(2026, 11, 9, 16, 41, 40));
    expect(r.weekly).toEqual([
      { t: Date.UTC(2020, 7, 18), price: 11 },
      { t: Date.UTC(2020, 7, 25), price: 21 },
    ]);
  });

  it("prefers the no-outlier value, falls back to the average, drops non-positive", () => {
    const r = parsePlexHistory({
      points: [
        ["2020-08-18", 10, null],
        ["2020-08-25", 0, 0],
        ["2020-09-01", 5, 6],
      ],
    });
    expect(r.updatedAt).toBeNull();
    expect(r.weekly.map((p) => p.price)).toEqual([10, 6]);
  });

  it("garbage → empty", () => {
    expect(parsePlexHistory(null)).toEqual({ updatedAt: null, weekly: [] });
    expect(parsePlexHistory({ points: "x" })).toEqual({ updatedAt: null, weekly: [] });
    expect(parsePlexHistory({ points: [["bad", 1, 1], null] })).toEqual({ updatedAt: null, weekly: [] });
  });
});

describe("loadPlexHistory", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });
  const ok = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body)));

  it("live down → snapshot", async () => {
    const fetch = vi.fn((url: string) =>
      url.startsWith("https://") ? Promise.reject(new Error("down")) : ok({ points: [["2020-08-18", 1, 2]] }),
    );
    vi.stubGlobal("fetch", fetch);
    const { loadPlexHistory } = await import("./plexHistory");
    expect((await loadPlexHistory()).weekly).toEqual([{ t: Date.UTC(2020, 7, 18), price: 2 }]);
  });

  it("live and snapshot down → empty, no throw", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(new Response("nope", { status: 404 }))),
    );
    const { loadPlexHistory } = await import("./plexHistory");
    expect(await loadPlexHistory()).toEqual({ updatedAt: null, weekly: [] });
  });
});

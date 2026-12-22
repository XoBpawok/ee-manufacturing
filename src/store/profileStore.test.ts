import { describe, expect, it, vi } from "vitest";
import type { ProfileRow, ProfilesApi } from "../api/profiles";
import { createProfileStore } from "./profileStore";

function setup(initial: ProfileRow[] = [], kv = new Map<string, string>()) {
  const db = new Map(initial.map((r) => [r.id, { ...r }]));
  let n = 0;
  const api = {
    list: vi.fn(async () => [...db.values()].map((r) => ({ ...r }))),
    create: vi.fn(async (row: ProfileRow) => {
      db.set(row.id, row);
      return { ...row };
    }),
    save: vi.fn(async (id: string, data: unknown) => {
      const row = db.get(id);
      if (!row) throw new Error("profile not found");
      row.data = data;
    }),
    rename: vi.fn(async (id: string, name: string) => void (db.get(id)!.name = name)),
    remove: vi.fn(async (id: string) => void db.delete(id)),
  } satisfies ProfilesApi;
  const make = (withApi: ProfilesApi | null = api) =>
    createProfileStore<string>({
      api: withApi,
      codec: { parse: (d) => String(d), toJson: (v) => v },
      empty: () => "",
      defaultName: () => "Main profile",
      newId: () => `new${++n}`,
      cacheKey: "k",
      storage: {
        getItem: (k) => kv.get(k) ?? null,
        setItem: (k, v) => void kv.set(k, v),
        removeItem: (k) => void kv.delete(k),
      },
    });
  return { db, api, make };
}

const A = { id: "a", name: "Main", data: "A" };
const B = { id: "b", name: "Alt", data: "B" };

/** Lets the write queue and the fake database settle. */
const settle = () => new Promise((r) => setTimeout(r, 0));

describe("profileStore", () => {
  it("takes the first profile when none was picked in this browser", async () => {
    const { make } = setup([A, B]);
    const s = make();
    await s.refresh();
    expect(s.getState()).toMatchObject({ value: "A", activeId: "a", ready: true });
  });

  it("writes every edit at once; edits during a write collapse into the latest", async () => {
    const { db, api, make } = setup([A]);
    const s = make();
    await s.refresh();
    s.update((v) => v + "1");
    expect(s.getState()).toMatchObject({ value: "A1", saving: true });
    await settle();
    expect(db.get("a")!.data).toBe("A1");
    s.update((v) => v + "2");
    s.update((v) => v + "3");
    await settle();
    expect(db.get("a")!.data).toBe("A123");
    expect(api.save).toHaveBeenCalledTimes(2);
    expect(s.getState().saving).toBe(false);
  });

  it("an empty database: the first edit creates a profile, the next ones update it", async () => {
    const { db, api, make } = setup();
    const s = make();
    await s.refresh();
    expect(s.getState()).toMatchObject({ value: "", activeId: null, ready: true });
    s.update(() => "first");
    await settle();
    s.update(() => "second");
    await settle();
    expect([...db.values()]).toEqual([{ id: "new1", name: "Main profile", data: "second" }]);
    expect(api.create).toHaveBeenCalledTimes(1);
  });

  it("a failed first write survives a refresh and is created by the retry", async () => {
    const { db, api, make } = setup();
    const s = make();
    await s.refresh();
    api.create.mockRejectedValueOnce(new Error("offline"));
    s.update(() => "first");
    await settle();
    await s.refresh();
    expect(s.getState()).toMatchObject({ value: "first", saveError: "offline" });
    s.retry();
    await settle();
    expect(db.get("new1")!.data).toBe("first");
  });

  it("no edits before the database answers (they would go over a stale copy)", async () => {
    const { db, api, make } = setup([A]);
    const first = make();
    await first.refresh();
    db.get("a")!.data = "from another device";
    const s = make();
    expect(s.getState()).toMatchObject({ value: "A", activeId: "a", ready: false });
    s.update(() => "lost");
    expect(s.getState().value).toBe("A");
    await s.refresh();
    expect(s.getState()).toMatchObject({ value: "from another device", ready: true });
    expect(api.save).not.toHaveBeenCalled();
  });

  it("a failed first load keeps the copy, read-only", async () => {
    const { api, make } = setup([A]);
    await make().refresh();
    api.list.mockRejectedValueOnce(new Error("down"));
    const s = make();
    await s.refresh();
    expect(s.getState()).toMatchObject({ value: "A", ready: false, loadError: "down" });
  });

  it("switching right after an edit saves it to the profile it was made in", async () => {
    const { db, make } = setup([A, B]);
    const s = make();
    await s.refresh();
    s.update(() => "edited");
    s.select("b");
    await settle();
    expect(s.getState().value).toBe("B");
    expect([db.get("a")!.data, db.get("b")!.data]).toEqual(["edited", "B"]);
  });

  it("remembers the picked profile", async () => {
    const { make } = setup([A, B]);
    const s = make();
    await s.refresh();
    s.select("b");
    const again = make();
    await again.refresh();
    expect(again.getState()).toMatchObject({ value: "B", activeId: "b" });
  });

  it("a list read before an edit does not undo it", async () => {
    const { api, make } = setup([A]);
    const s = make();
    await s.refresh();
    let answer!: (r: ProfileRow[]) => void;
    api.list.mockImplementationOnce(() => new Promise((r) => (answer = r)));
    const p = s.refresh();
    await settle();
    s.update(() => "edited");
    await settle(); // saved while the list is still loading
    answer([A]);
    await p;
    expect(s.getState().value).toBe("edited");
  });

  it("a failed write keeps the edits through a refresh until a retry", async () => {
    const { db, api, make } = setup([A]);
    const s = make();
    await s.refresh();
    api.save.mockRejectedValueOnce(new Error("offline"));
    s.update(() => "edited");
    await settle();
    expect(s.getState()).toMatchObject({ saveError: "offline", saving: false });
    await s.refresh();
    expect(s.getState().value).toBe("edited");
    s.retry();
    await settle();
    expect(db.get("a")!.data).toBe("edited");
    expect(s.getState().saveError).toBeNull();
  });

  it("deleted on another device: moves to the first one left", async () => {
    const { db, make } = setup([A, B]);
    const s = make();
    await s.refresh();
    db.delete("a");
    await s.refresh();
    expect(s.getState()).toMatchObject({ value: "B", activeId: "b", profiles: [{ id: "b", name: "Alt" }] });
  });

  it("create, rename and remove", async () => {
    const { db, make } = setup([A]);
    const s = make();
    await s.refresh();
    await s.create("Copy", s.getState().value);
    expect(s.getState()).toMatchObject({ value: "A", activeId: "new1" });
    await s.rename("new1", "Renamed");
    expect(s.getState().profiles.map((p) => p.name)).toEqual(["Main", "Renamed"]);
    await s.remove("new1");
    expect(s.getState()).toMatchObject({ value: "A", activeId: "a" });
    await s.remove("a");
    expect(s.getState()).toMatchObject({ value: "", activeId: null, profiles: [] });
    expect(db.size).toBe(0);
  });

  it("without a database edits live in memory", async () => {
    const { make } = setup();
    const s = make(null);
    s.update(() => "x");
    await settle();
    expect(s.getState()).toMatchObject({ value: "x", ready: true, saveError: null });
  });
});

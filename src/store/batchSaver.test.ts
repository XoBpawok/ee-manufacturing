import { describe, expect, it } from "vitest";
import { createBatchSaver } from "./batchSaver";
import { parseBatch, type Batch } from "../domain/batches";

const batch = (note: string): Batch => ({ ...parseBatch({}), note });

function deferredSave() {
  const calls: { id: string; b: Batch; resolve: () => void; reject: (e: Error) => void }[] = [];
  const save = (id: string, b: Batch) => new Promise<void>((resolve, reject) => calls.push({ id, b, resolve, reject }));
  return { calls, save };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe("batchSaver", () => {
  it("writes one after another and coalesces edits queued meanwhile into the latest", async () => {
    const { calls, save } = deferredSave();
    const s = createBatchSaver(save);
    void s.save("a", batch("1"));
    await tick();
    void s.save("a", batch("2"));
    void s.save("a", batch("3"));
    await tick();
    expect(calls.map((c) => c.b.note)).toEqual(["1"]); // the second write waits for the first
    calls[0].resolve();
    await tick();
    await tick();
    expect(calls.map((c) => c.b.note)).toEqual(["1", "3"]);
    calls[1].resolve();
    await s.idle();
    expect(s.unsaved("a")).toBeUndefined();
  });

  it("idle() waits for pending writes (a reload after Back sees the saved data)", async () => {
    const { calls, save } = deferredSave();
    const s = createBatchSaver(save);
    void s.save("a", batch("x"));
    let idle = false;
    void s.idle().then(() => (idle = true));
    await tick();
    expect(idle).toBe(false);
    calls[0].resolve();
    await tick();
    await tick();
    expect(idle).toBe(true);
  });

  it("a failed write keeps the unsaved copy and its error until a retry succeeds", async () => {
    const { calls, save } = deferredSave();
    const s = createBatchSaver(save);
    const p = s.save("a", batch("lost?"));
    await tick();
    calls[0].reject(new Error("boom"));
    await p;
    expect(s.unsaved("a")?.note).toBe("lost?");
    expect(s.error("a")).toBe("boom");
    expect(s.dirty()).toBe(true);
    const r = s.retry("a");
    await tick();
    calls[1].resolve();
    await r;
    expect(s.unsaved("a")).toBeUndefined();
    expect(s.error("a")).toBeNull();
    expect(s.dirty()).toBe(false);
  });

  it("notifies subscribers of state changes", async () => {
    const { calls, save } = deferredSave();
    const s = createBatchSaver(save);
    let n = 0;
    const off = s.subscribe(() => n++);
    const p = s.save("a", batch("1"));
    await tick();
    calls[0].resolve();
    await p;
    expect(n).toBeGreaterThan(0);
    off();
  });
});

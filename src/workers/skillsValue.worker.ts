// Runs the skills value evaluation (domain/skillsValue.ts) off the main thread.
import { evaluateSkillsValue, type SkillsValueInput, type SkillsValueResult } from "../domain/skillsValue";

export type SkillsValueRequest = { type: "run"; input: SkillsValueInput };
export type SkillsValueMessage =
  | { type: "progress"; done: number; total: number }
  | { type: "done"; result: SkillsValueResult }
  | { type: "error"; message: string };

const post = (m: SkillsValueMessage) => self.postMessage(m);

self.onmessage = (e: MessageEvent<SkillsValueRequest>) => {
  if (e.data?.type !== "run") return;
  try {
    let last = 0;
    const result = evaluateSkillsValue(e.data.input, (done, total) => {
      const now = Date.now();
      if (now - last > 100 || done === total) {
        last = now;
        post({ type: "progress", done, total });
      }
    });
    post({ type: "done", result });
  } catch (err) {
    post({ type: "error", message: err instanceof Error ? err.message : String(err) });
  }
};

// Runs the skills value evaluation (domain/skillsValue.ts) and the SP planner (domain/skillPlan.ts)
// off the main thread.
import { planSkillTraining, type SkillPlanInput, type SkillPlanResult } from "../domain/skillPlan";
import { evaluateSkillsValue, type SkillsValueInput, type SkillsValueResult } from "../domain/skillsValue";

export type SkillsValueRequest = { type: "run"; input: SkillsValueInput } | { type: "plan"; input: SkillPlanInput };
export type SkillsValueMessage =
  | { type: "progress"; done: number; total: number }
  | { type: "done"; result: SkillsValueResult }
  | { type: "plan"; result: SkillPlanResult }
  | { type: "error"; message: string };

const post = (m: SkillsValueMessage) => self.postMessage(m);

self.onmessage = (e: MessageEvent<SkillsValueRequest>) => {
  const req = e.data;
  if (req?.type !== "run" && req?.type !== "plan") return;
  try {
    let last = 0;
    if (req.type === "plan") {
      const result = planSkillTraining(req.input, (done) => {
        const now = Date.now();
        if (now - last <= 100) return;
        last = now;
        post({ type: "progress", done, total: 0 });
      });
      post({ type: "plan", result });
      return;
    }
    const result = evaluateSkillsValue(req.input, (done, total) => {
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

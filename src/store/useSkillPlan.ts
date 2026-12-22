import { useCallback, useEffect, useRef, useState } from "react";
import type { SkillPlanInput, SkillPlanResult } from "../domain/skillPlan";
import type { SkillsValueMessage, SkillsValueRequest } from "../workers/skillsValue.worker";

/** Plans the training for an SP budget in a web worker, on demand (it takes seconds). */
export function useSkillPlan() {
  const [plan, setPlan] = useState<{ input: SkillPlanInput; result: SkillPlanResult } | null>(null);
  /** Moves priced so far; null = not running. */
  const [done, setDone] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const worker = useRef<Worker | null>(null);

  const stop = useCallback(() => {
    worker.current?.terminate();
    worker.current = null;
    setDone(null);
  }, []);
  useEffect(() => () => worker.current?.terminate(), []);

  const run = useCallback(
    (input: SkillPlanInput) => {
      stop();
      const w = new Worker(new URL("../workers/skillsValue.worker.ts", import.meta.url), { type: "module" });
      worker.current = w;
      setError(null);
      setDone(0);
      w.onmessage = (e: MessageEvent<SkillsValueMessage>) => {
        const m = e.data;
        if (m.type === "progress") setDone(m.done);
        else {
          if (m.type === "plan") setPlan({ input, result: m.result });
          else if (m.type === "error") setError(m.message);
          stop();
        }
      };
      w.onerror = (e) => {
        setError(e.message || "worker failed");
        stop();
      };
      w.postMessage({ type: "plan", input } satisfies SkillsValueRequest);
    },
    [stop],
  );
  return { plan, done, error, run, stop };
}

import { useCallback, useEffect, useRef, useState } from "react";
import type { SkillsValueInput, SkillsValueResult } from "../domain/skillsValue";
import type { SkillsValueMessage } from "../workers/skillsValue.worker";

export interface SkillsValueState {
  result: SkillsValueResult | null;
  progress: { done: number; total: number } | null;
  error: string | null;
  /** Recompute with the same input. */
  run: () => void;
}

/**
 * Evaluates the skills value in a web worker whenever `input` changes (pass a memoized object;
 * null = not ready). A new run terminates the previous worker.
 */
export function useSkillsValue(input: SkillsValueInput | null): SkillsValueState {
  const [result, setResult] = useState<SkillsValueResult | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const worker = useRef<Worker | null>(null);

  useEffect(() => {
    if (!input) return;
    const w = new Worker(new URL("../workers/skillsValue.worker.ts", import.meta.url), { type: "module" });
    worker.current = w;
    setError(null);
    setProgress({ done: 0, total: 1 });
    w.onmessage = (e: MessageEvent<SkillsValueMessage>) => {
      const m = e.data;
      if (m.type === "progress") setProgress({ done: m.done, total: m.total });
      else if (m.type === "done") {
        setResult(m.result);
        setProgress(null);
        w.terminate();
      } else if (m.type === "error") {
        setError(m.message);
        setProgress(null);
        w.terminate();
      }
    };
    w.onerror = (e) => {
      setError(e.message || "worker failed");
      setProgress(null);
      w.terminate();
    };
    w.postMessage({ type: "run", input });
    return () => w.terminate();
  }, [input, nonce]);

  const run = useCallback(() => setNonce((n) => n + 1), []);
  return { result, progress, error, run };
}

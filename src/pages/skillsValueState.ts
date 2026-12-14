export type SkillsValueView = "loading" | "loadError" | "noBooks" | "workerError" | "result";

/** What the skills value page shows below its controls. */
export function skillsValueView(s: {
  loadError: string | null;
  workerError: string | null;
  /** Game data and the books snapshot have finished loading. */
  loaded: boolean;
  hasBooks: boolean;
  hasResult: boolean;
}): SkillsValueView {
  if (s.hasResult) return "result";
  if (s.loadError) return "loadError";
  if (s.workerError) return "workerError";
  if (s.loaded && !s.hasBooks) return "noBooks";
  return "loading";
}

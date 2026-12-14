import { describe, expect, it } from "vitest";
import { skillsValueView } from "./skillsValueState";

const base = { loadError: null, workerError: null, loaded: false, hasBooks: false, hasResult: false };

describe("skillsValueView", () => {
  it("loading until data and a result arrive", () => {
    expect(skillsValueView(base)).toBe("loading");
    expect(skillsValueView({ ...base, loaded: true, hasBooks: true })).toBe("loading");
  });
  it("a load failure is an error with a retry, not a spinner", () => {
    expect(skillsValueView({ ...base, loadError: "boom" })).toBe("loadError");
  });
  it("data loaded but no order books at all → its own message", () => {
    expect(skillsValueView({ ...base, loaded: true, hasBooks: false })).toBe("noBooks");
  });
  it("a worker failure without a result stops the spinner", () => {
    expect(skillsValueView({ ...base, loaded: true, hasBooks: true, workerError: "x" })).toBe("workerError");
  });
  it("keeps the last result when a rerun fails", () => {
    expect(skillsValueView({ ...base, loaded: true, hasBooks: true, hasResult: true, workerError: "x" })).toBe(
      "result",
    );
  });
});

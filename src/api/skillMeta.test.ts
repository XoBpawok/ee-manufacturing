import { describe, expect, it } from "vitest";
import type { Skill } from "./types";
import { parseSkillMeta } from "./skillMeta";

const skills = new Map<string, Skill>([
  ["Frigate Manufacture", { id: 1, name: "Frigate Manufacture", efficiency: [], time: [] }],
]);

describe("parseSkillMeta", () => {
  it("maps ranks and line bonuses to skill names", () => {
    const meta = parseSkillMeta(
      {
        categories: [
          {
            subs: [
              {
                skills: [
                  { skill_id: 1, rank: 0.22 },
                  { skill_id: 99, rank: 3 },
                ],
              },
            ],
          },
        ],
      },
      { "1": { m: [0, 0, 0, 0, 2], r: [0, 0, 0, 0, 0] } },
      skills,
    );
    expect(meta.rankByName.get("Frigate Manufacture")).toBe(0.22);
    expect(meta.rankByName.size).toBe(1);
    expect(meta.jobsByName.get("Frigate Manufacture")!.m[4]).toBe(2);
  });
  it("garbage → empty maps", () => {
    const meta = parseSkillMeta("nope", null, skills);
    expect(meta.rankByName.size).toBe(0);
    expect(meta.jobsByName.size).toBe(0);
  });
});

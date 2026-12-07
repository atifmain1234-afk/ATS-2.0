import { describe, it, expect } from "vitest";
import { cohortStats, pct } from "@/lib/engine/cohort";
import type { RequirementMatch } from "@/lib/engine/evaluate";

const req = (skill: string, status: RequirementMatch["status"]): RequirementMatch => ({ skill, kind: "required", status, evidence: [] });
describe("cohort statistics", () => {
  const members = [
    { inspected: true, normalised: 80, coverage: 75, potential: "Strong Potential" as const, requirements: [req("SQL", "evidenced_in_code"), req("React", "stated")] },
    { inspected: false, normalised: 60, coverage: 60, potential: "Developing Potential" as const, requirements: [req("SQL", "stated"), req("React", "not_found")] },
    { inspected: false, normalised: null, coverage: 0, potential: "Insufficient Evidence" as const, requirements: [req("SQL", "unreadable"), req("React", "unreadable")] },
    { inspected: true, normalised: 90, coverage: 30, potential: "Strong Potential" as const, requirements: [req("SQL", "stated"), req("React", "evidenced_in_code")] },
  ];
  it("excludes candidates without evidence from each denominator", () => {
    const s = cohortStats(members, ["SQL", "React"], []);
    const sql = s.gaps.find((g) => g.skill === "SQL")!;
    expect(sql).toMatchObject({ stated: 3, readable: 3, observed: 1, inspected: 2 }); // unreadable resume and uninspected candidates are not counted against anyone
    expect(pct(sql.observed, sql.inspected)).toBe(50);
    expect(pct(0, 0)).toBeNull();
  });
  it("readiness counts only rankable candidates", () => {
    const s = cohortStats(members, ["SQL"], []);
    expect(s.readiness).toEqual({ "Strong Potential": 1, "Developing Potential": 1 });
    expect(s.notRanked).toBe(2);
  });
});

import type { PotentialLevel } from "@/lib/types";
import type { RequirementMatch } from "./evaluate";
import { isRankable } from "./compare";

export interface CohortMember { inspected: boolean; normalised: number | null; coverage: number; potential: PotentialLevel; requirements: RequirementMatch[] }

export interface SkillGap {
  skill: string; kind: "required" | "preferred";
  stated: number; readable: number;        // stated (or code/manual) among candidates whose resume could be read
  observed: number; inspected: number;     // seen in code among candidates whose repositories were inspected
}

/**
 * Cohort statistics for placement readiness and skill gaps. Denominators only include candidates for whom
 * the evidence exists: unreadable resumes are left out of "stated", and candidates without an inspected
 * repository are left out of "observed in inspected repositories". Wording is about evidence, not proficiency.
 */
export function cohortStats(members: CohortMember[], required: string[], preferred: string[]) {
  const readiness: Record<string, number> = {};
  let notRanked = 0;
  for (const m of members) {
    if (!isRankable(m)) { notRanked++; continue; }
    readiness[m.potential] = (readiness[m.potential] ?? 0) + 1;
  }
  const gaps: SkillGap[] = [...required.map((s) => ({ s, k: "required" as const })), ...preferred.map((s) => ({ s, k: "preferred" as const }))].map(({ s, k }) => {
    let stated = 0, readable = 0, observed = 0, inspected = 0;
    for (const m of members) {
      const r = m.requirements.find((x) => x.skill === s);
      if (r && r.status !== "unreadable") { readable++; if (r.status !== "not_found") stated++; }
      if (m.inspected) { inspected++; if (r?.status === "evidenced_in_code") observed++; }
    }
    return { skill: s, kind: k, stated, readable, observed, inspected };
  });
  return { total: members.length, notRanked, readiness, gaps };
}

export const pct = (n: number, d: number) => (d ? Math.round((n / d) * 100) : null);

import type { Candidate, Rubric, Scorecard } from "./types";
import { consistencyOf, evaluate, levelFor, type EvaluationResult } from "./engine/evaluate";

export { levelFor };

/** Claim-Evidence Consistency Score for a demo candidate (null when no claim could be checked). */
export const consistencyScore = (c: Candidate): number | null => consistencyOf(c.claims);

/** Runs the shared engine for an in-browser demo candidate (repository inspection is available there). */
export function evaluateCandidate(c: Candidate, rubric: Rubric): EvaluationResult {
  return evaluate(rubric, {
    pages: [c.resumeText],
    extraction: c.resumeText.trim() ? "complete" : "none",
    codeSkills: c.evidencedSkills,
    claims: c.claims,
    repos: c.repos,
    verification: "available",
  });
}

/**
 * Scores one candidate against ONE vacancy rubric. Scores from different rubrics are never comparable.
 * Unavailable evidence and human-assessed items are excluded from the assessable weight, never guessed.
 */
export function scoreCandidate(c: Candidate, rubric: Rubric): Scorecard {
  const e = evaluateCandidate(c, rubric);
  const checked = c.claims.filter((x) => x.status !== "Unable to Verify").length;
  return {
    total: Math.round(e.normalised ?? 0),
    awarded: e.awarded,
    assessable: e.assessable,
    normalised: e.normalised,
    weightCoverage: e.coverage,
    potential: e.potential,
    confidence: e.confidence,
    consistency: rubric.items.some((i) => i.id === "project_evidence") || rubric.kind === "faculty" ? e.consistency : null,
    coverage: c.claims.length ? Math.round((checked / c.claims.length) * 100) : 0,
    breakdown: e.criteria.map((x) => ({
      id: x.id, label: x.label, max: x.max, status: x.status, score: x.points,
      basis: x.status === "scored" ? x.explanation : x.missing ?? x.explanation,
    })),
  };
}

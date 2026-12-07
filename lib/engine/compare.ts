import type { CriterionResult } from "./evaluate";

/**
 * Comparison rules. A normalised score only means something next to its coverage: 90 on 30% of a rubric
 * is not comparable with 70 on 90%. So:
 *  - a candidate is RANKED only when at least MIN_RANK_COVERAGE % of the rubric weight was assessed;
 *  - side-by-side comparisons also show a like-for-like score over the criteria assessed for everyone;
 *  - a large coverage spread is flagged.
 */
export const MIN_RANK_COVERAGE = 50;
export const COVERAGE_SPREAD_WARNING = 20;

export interface Rankable { normalised: number | null; coverage: number }

export const isRankable = (e: Rankable | null | undefined): boolean => !!e && e.normalised !== null && e.coverage >= MIN_RANK_COVERAGE;

/** Ranked order: normalised score, then higher coverage first on ties. */
export const byRank = (a: Rankable, b: Rankable) => (b.normalised ?? -1) - (a.normalised ?? -1) || b.coverage - a.coverage;

export function rankReason(e: Rankable | null | undefined): string | null {
  if (!e) return "Not evaluated on the current rubric yet.";
  if (e.normalised === null) return "Nothing could be assessed yet (no readable evidence). Not scored as zero.";
  if (e.coverage < MIN_RANK_COVERAGE) return `Only ${e.coverage}% of the rubric could be assessed (ranking needs ${MIN_RANK_COVERAGE}%). Add reviewer scores, correct missing details or verify repositories.`;
  return null;
}

export interface LikeForLike { criteria: string[]; assessable: number; scores: (number | null)[] }

/** Score each candidate only on the criteria that were scored for ALL of them. */
export function likeForLike(sets: CriterionResult[][]): LikeForLike {
  if (sets.length === 0) return { criteria: [], assessable: 0, scores: [] };
  const shared = sets[0].filter((c) => c.status === "scored" && sets.every((s) => s.find((x) => x.id === c.id)?.status === "scored")).map((c) => c.id);
  const assessable = sets[0].filter((c) => shared.includes(c.id)).reduce((a, c) => a + c.max, 0);
  const scores = sets.map((s) => {
    if (!assessable) return null;
    const pts = s.filter((c) => shared.includes(c.id)).reduce((a, c) => a + (c.points ?? 0), 0);
    return Math.round((pts / assessable) * 1000) / 10;
  });
  return { criteria: shared, assessable, scores };
}

export const coverageSpread = (cov: number[]) => (cov.length ? Math.max(...cov) - Math.min(...cov) : 0);

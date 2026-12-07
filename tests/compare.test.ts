import { describe, it, expect } from "vitest";
import { MIN_RANK_COVERAGE, byRank, coverageSpread, isRankable, likeForLike, rankReason } from "@/lib/engine/compare";
import type { CriterionResult } from "@/lib/engine/evaluate";

const c = (id: string, max: number, points: number | null): CriterionResult =>
  ({ id, label: id, max, assess: "auto", status: points === null ? "not_available" : "scored", points, explanation: "", evidence: [], confidence: null });

describe("coverage-aware comparison rules", () => {
  it("a perfect score on a small part of the rubric is not ranked above a solid score on most of it", () => {
    const narrow = { normalised: 100, coverage: 25 };
    const broad = { normalised: 72, coverage: 80 };
    expect(isRankable(narrow)).toBe(false);
    expect(isRankable(broad)).toBe(true);
    expect(rankReason(narrow)).toMatch(/Only 25% of the rubric/);
    expect(isRankable({ normalised: 60, coverage: MIN_RANK_COVERAGE })).toBe(true);
  });
  it("nothing assessable is never ranked and never a zero", () => {
    expect(isRankable({ normalised: null, coverage: 0 })).toBe(false);
    expect(rankReason({ normalised: null, coverage: 0 })).toMatch(/Not scored as zero/);
  });
  it("ties break toward more coverage", () => {
    const rows = [{ normalised: 70, coverage: 55 }, { normalised: 70, coverage: 90 }, { normalised: 80, coverage: 50 }].sort(byRank);
    expect(rows.map((r) => r.coverage)).toEqual([50, 90, 55]);
  });
  it("like-for-like scores use only criteria scored for everyone", () => {
    const a = [c("skills", 30, 24), c("experience", 20, 20), c("education", 10, null)];
    const b = [c("skills", 30, 15), c("experience", 20, null), c("education", 10, 10)];
    const l = likeForLike([a, b]);
    expect(l.criteria).toEqual(["skills"]);
    expect(l.assessable).toBe(30);
    expect(l.scores).toEqual([80, 50]);
    expect(likeForLike([[c("x", 10, null)], [c("x", 10, 5)]]).scores).toEqual([null, null]);
    expect(coverageSpread([30, 80, 55])).toBe(50);
  });
});

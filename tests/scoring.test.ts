import { describe, it, expect } from "vitest";
import { sampleWorkspace } from "@/lib/sample";
import { scoreCandidate, consistencyScore, levelFor } from "@/lib/scoring";
import { parseJD, presetRubric, validateRubric, RubricError } from "@/lib/rubrics";
import type { Candidate } from "@/lib/types";

const ws = sampleWorkspace();
const by = (id: string) => ws.candidates.find((c) => c.id === id)!;
const rubricOf = (vid: string) => ws.vacancies.find((v) => v.id === vid)!.rubric;

describe("rubric validation", () => {
  it("every preset totals exactly 100", () => {
    for (const p of ["software", "data-ai", "business", "placement", "faculty"] as const) expect(validateRubric(presetRubric(p)).ok).toBe(true);
  });
  it("rejects weights that do not total 100", () => {
    const r = presetRubric("software"); r.items[0].max = 30;
    const v = validateRubric(r);
    expect(v.ok).toBe(false);
    expect(v.errors.join(" ")).toMatch(/exactly 100/);
  });
  it("rejects negative or fractional weights", () => {
    const r = presetRubric("software"); r.items[0].max = -5; r.items[1].max = 55;
    expect(validateRubric(r).ok).toBe(false);
    const f = presetRubric("software"); f.items[0].max = 24.5; f.items[1].max = 25.5;
    expect(validateRubric(f).ok).toBe(false);
  });
  it("refuses to score with an invalid rubric", () => {
    const r = presetRubric("software"); r.items[0].max = 99;
    expect(() => scoreCandidate(by("s-meera"), r)).toThrow(RubricError);
  });
});

describe("score aggregation", () => {
  const sc = (id: string, vid: string) => scoreCandidate(by(id), rubricOf(vid));
  it("ranks the evidence-rich builder above the broad-claims resume (stated experience is not cut by repository findings)", () => {
    expect(sc("s-meera", "v-corp").total).toBeGreaterThan(sc("s-rohan", "v-corp").total + 15);
  });
  it("never exceeds 100 and never exceeds a criterion maximum", () => {
    for (const c of ws.candidates) {
      const s = scoreCandidate(c, rubricOf(c.vacancyId));
      expect(s.total).toBeLessThanOrEqual(100);
      for (const b of s.breakdown) if (b.score !== null) expect(b.score).toBeLessThanOrEqual(b.max);
    }
  });
  it("gives low consistency to inflated claims and high to supported ones", () => {
    expect(consistencyScore(by("s-rohan"))!).toBeLessThan(25);
    expect(consistencyScore(by("s-meera"))!).toBeGreaterThan(85);
  });
  it("scores the career switcher on evidence, not pedigree", () => {
    expect(sc("s-sana", "v-corp").total).toBeGreaterThan(sc("s-rohan", "v-corp").total);
  });
  it("handles missing evidence: no claims checked means Insufficient Evidence, not a punishment score", () => {
    const empty = { ...by("s-sana"), claims: [], evidencedSkills: [], repoRuns: [], repos: [] } as Candidate;
    const s = scoreCandidate(empty, rubricOf("v-corp"));
    expect(s.consistency).toBeNull();
    const pe = s.breakdown.find((b) => b.id === "project_evidence")!;
    expect(pe.status).toBe("not_available"); // excluded, never a zero
    expect(pe.score).toBeNull();
    expect(pe.basis).toMatch(/Not a negative signal/);
  });
  it("excludes human-assessed criteria instead of guessing them", () => {
    const s = sc("s-meera", "v-corp");
    for (const id of ["practical", "understanding"]) expect(s.breakdown.find((b) => b.id === id)!).toMatchObject({ status: "pending", score: null });
    expect(s.total).toBeGreaterThan(50);
  });
  it("AI-assistance observations carry no points", () => {
    const a = by("s-rohan");
    expect(scoreCandidate(a, rubricOf("v-corp")).total).toBe(scoreCandidate({ ...a, aiIndicators: [] }, rubricOf("v-corp")).total);
  });
});

describe("vacancy isolation", () => {
  it("the same candidate scores differently under different rubrics, with no shared state", () => {
    const m = by("s-meera");
    const a = scoreCandidate(m, presetRubric("software"));
    const heavy = presetRubric("software");
    heavy.items = heavy.items.map((i) => ({ ...i, max: i.id === "experience" ? 30 : i.id === "technical_skills" ? 10 : i.max }));
    const b = scoreCandidate(m, heavy);
    expect(a.total).not.toBe(b.total);
    expect(scoreCandidate(m, presetRubric("software")).total).toBe(a.total); // unchanged by the other rubric
  });
  it("business preset does not use GitHub evidence", () => {
    const r = presetRubric("business");
    expect(r.items.some((i) => i.id === "project_evidence")).toBe(false);
    expect(scoreCandidate(by("s-sana"), r).consistency).toBeNull();
  });
  it("faculty candidates are scored on the academic rubric", () => {
    expect(scoreCandidate(by("s-anita"), rubricOf("v-fac")).breakdown.map((b) => b.id)).toContain("publications");
  });
});

describe("potential level", () => {
  it("requires checked evidence for 'Demonstrated'", () => {
    expect(levelFor(90, 20)).toBe("Insufficient Evidence");
    expect(levelFor(90, 50)).toBe("Strong Potential");
    expect(levelFor(80, 80)).toBe("High Demonstrated Readiness");
    expect(levelFor(45, 80)).toBe("Developing Potential");
    expect(levelFor(20, 80)).toBe("Limited Alignment");
  });
});

describe("JD parsing", () => {
  it("separates required from preferred skills", () => {
    const r = parseJD("Backend Engineer\nRequirements\nPython, Django, SQL\nNice to have\nDocker, AWS", presetRubric("software"));
    expect(r.required).toEqual(expect.arrayContaining(["Python", "Django", "SQL"]));
    expect(r.preferred).toEqual(expect.arrayContaining(["Docker", "AWS"]));
  });
});

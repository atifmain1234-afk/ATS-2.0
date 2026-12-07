import { describe, it, expect, vi, afterEach } from "vitest";
import { sampleWorkspace, SYNTH_REPOS } from "@/lib/sample";
import { validateExcerpt, validateCitations } from "@/lib/verify";
import { scoreCandidate } from "@/lib/scoring";

afterEach(() => vi.unstubAllGlobals());

describe("demo workflow works with no network and no credentials", () => {
  // Any network call during the demo is a failure.
  const guard = () => vi.stubGlobal("fetch", vi.fn(() => { throw new Error("network used by demo"); }));

  it("loads 3 vacancies and 7 cached candidates, all labelled as demonstration data", () => {
    guard();
    const w = sampleWorkspace();
    expect(w.vacancies).toHaveLength(3);
    expect(w.candidates).toHaveLength(7);
    expect(w.candidates.every((c) => c.sample)).toBe(true);
  });
  it("every candidate scorecard opens (computes) against its own vacancy rubric", () => {
    guard();
    const w = sampleWorkspace();
    for (const c of w.candidates) {
      const s = scoreCandidate(c, w.vacancies.find((v) => v.id === c.vacancyId)!.rubric);
      expect(s.breakdown.length).toBeGreaterThan(3);
      expect(s.total).toBeGreaterThanOrEqual(0);
    }
  });
  it("every forensic finding in the sample cites only paths and excerpts that exist in its synthetic snapshot", () => {
    const w = sampleWorkspace();
    let excerpts = 0;
    for (const c of w.candidates) for (const cl of c.claims) {
      if (!cl.repoUrl) continue;
      const repo = SYNTH_REPOS[cl.repoUrl];
      expect(repo, `repo for ${cl.claim}`).toBeDefined();
      expect(validateCitations(cl.files, repo.tree)).toEqual(cl.files);
      for (const e of cl.excerpts) { excerpts++; expect(validateExcerpt(e, repo)).toBe(true); }
      expect(cl.limitations.length).toBeGreaterThan(0);
    }
    expect(excerpts).toBeGreaterThan(10);
  });
  it("every Supported sample finding carries at least one validated excerpt", () => {
    const w = sampleWorkspace();
    for (const c of w.candidates) for (const cl of c.claims) if (cl.status === "Supported" && cl.repoUrl) expect(cl.excerpts.length).toBeGreaterThan(0);
  });
  it("comparison inputs exist for two candidates in the same vacancy", () => {
    const w = sampleWorkspace();
    const same = w.candidates.filter((c) => c.vacancyId === "v-corp");
    expect(same.length).toBeGreaterThanOrEqual(2);
    const [a, b] = same.map((c) => scoreCandidate(c, w.vacancies[0].rubric));
    expect(a.total).not.toBe(b.total);
  });
  it("sample candidates use only reserved example domains for contact data", () => {
    const w = sampleWorkspace();
    for (const c of w.candidates) if (c.profile.email) expect(c.profile.email).toMatch(/@example\.(com|edu)$/);
  });
});

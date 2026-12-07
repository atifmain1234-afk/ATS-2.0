import { describe, it, expect } from "vitest";
import { evaluate, detectSkills, type ScoringInput } from "@/lib/engine/evaluate";
import { presetRubric, validateRubric } from "@/lib/rubrics";
import type { Rubric } from "@/lib/types";

const base = (o: Partial<ScoringInput> = {}): ScoringInput => ({ pages: [], extraction: "complete", codeSkills: [], claims: [], repos: [], verification: "pending_integration", ...o });
const resume = [
  "Asha Verma\nasha@example.com\nB.Tech Computer Science, 2023",
  "Experience\nSoftware Engineer, 2 years building React and Node.js services\nSkills: SQL, REST APIs, Testing, Docker",
];

describe("worked example from the spec", () => {
  it("52 awarded of 70 assessable gives 74.3 normalised and 70% coverage", () => {
    const r: Rubric = { kind: "role", preset: "software", title: "x", required: [], preferred: [], items: [
      { id: "panel_a", label: "Panel A", max: 40, assess: "human" },
      { id: "panel_b", label: "Panel B", max: 30, assess: "human" },
      { id: "panel_c", label: "Panel C", max: 30, assess: "human" },
    ] };
    const e = evaluate(r, base({ assessments: { panel_a: { points: 30, note: "solid task" }, panel_b: { points: 22, note: "good interview" } } }));
    expect(e).toMatchObject({ awarded: 52, assessable: 70, normalised: 74.3, coverage: 70 });
    expect(e.criteria.find((c) => c.id === "panel_c")).toMatchObject({ status: "pending", pending: "human", points: null });
  });
});

describe("fairness rules", () => {
  it("F1: a candidate without GitHub is not scored lower than an identical candidate with an uninspected repo", () => {
    const r = presetRubric("software");
    const a = evaluate(r, base({ pages: resume }));
    const b = evaluate(r, base({ pages: resume, repos: ["https://github.com/asha/app"] }));
    expect(a.normalised).toBe(b.normalised);
    expect(a.criteria.find((c) => c.id === "project_evidence")!.points).toBeNull();
  });
  it("F1 (verification available): no checkable claims means not_available, not zero", () => {
    const e = evaluate(presetRubric("software"), base({ pages: resume, verification: "available" }));
    expect(e.criteria.find((c) => c.id === "project_evidence")).toMatchObject({ status: "not_available", points: null });
  });
  it("F2: sharing a repository never lowers credit for a stated skill", () => {
    const r = presetRubric("software");
    const noRepo = evaluate(r, base({ pages: resume, verification: "available" }));
    const repoNothingFound = evaluate(r, base({ pages: resume, verification: "available", repos: ["https://github.com/a/b"], claims: [] }));
    const pts = (e: typeof noRepo) => e.criteria.find((c) => c.id === "technical_skills")!.points;
    expect(pts(repoNothingFound)).toBe(pts(noRepo));
  });
  it("F4: missing education or experience is excluded, not scored zero", () => {
    const e = evaluate(presetRubric("software"), base({ pages: ["Ravi\nSkills: React, SQL"] }));
    for (const id of ["education", "experience"]) expect(e.criteria.find((c) => c.id === id)).toMatchObject({ status: "not_available", points: null });
    expect(e.assessable).toBe(25); // only technical skills could be assessed
  });
  it("a scanned PDF (no text) is never penalised: nothing scored, nothing zeroed, flagged", () => {
    const e = evaluate(presetRubric("software"), base({ pages: ["", ""], extraction: "none" }));
    expect(e.awarded).toBe(0);
    expect(e.assessable).toBe(0);
    expect(e.normalised).toBeNull();
    expect(e.potential).toBe("Insufficient Evidence");
    expect(e.flags.join(" ")).toMatch(/not penalised/);
    expect(e.requirements.every((m) => m.status === "unreadable")).toBe(true);
  });
  it("manual corrections count as evidence and are labelled manual", () => {
    const e = evaluate(presetRubric("software"), base({ pages: [""], extraction: "none", statedSkills: [{ name: "React", source: "manual" }], manualLines: ["B.Tech Computer Science"] }));
    expect(e.requirements.find((m) => m.skill === "React")!.status).toBe("manual");
    expect(e.criteria.find((c) => c.id === "education")!.evidence[0]).toMatchObject({ source: "manual" });
  });
});

describe("evidence and explanations", () => {
  it("maps each required skill to the page and line where it is stated", () => {
    const e = evaluate(presetRubric("software"), base({ pages: resume }));
    const sql = e.requirements.find((m) => m.skill === "SQL")!;
    expect(sql).toMatchObject({ status: "stated", kind: "required" });
    expect(sql.evidence[0]).toMatchObject({ source: "resume", page: 2 });
    expect(e.criteria.find((c) => c.id === "education")!.evidence[0].page).toBe(1);
    expect(e.criteria.find((c) => c.id === "experience")!.explanation).toMatch(/2 year/);
  });
  it("is deterministic and keeps every score within its maximum", () => {
    const r = presetRubric("data-ai");
    const a = evaluate(r, base({ pages: resume }));
    expect(evaluate(r, base({ pages: resume }))).toEqual(a);
    for (const c of a.criteria) if (c.points !== null) expect(c.points).toBeLessThanOrEqual(c.max);
    expect(a.awarded).toBeLessThanOrEqual(a.assessable);
  });
  it("GitHub-dependent criteria are pending integration, never simulated", () => {
    const e = evaluate(presetRubric("software"), base({ pages: resume, repos: ["https://github.com/a/b"] }));
    const pe = e.criteria.find((c) => c.id === "project_evidence")!;
    expect(pe).toMatchObject({ status: "pending", pending: "integration", points: null });
    expect(pe.evidence[0].text).toMatch(/github.com\/a\/b/);
  });
  it("reviewer points above the maximum are capped", () => {
    const e = evaluate(presetRubric("software"), base({ pages: resume, assessments: { practical: { points: 99, note: "excellent" } } }));
    expect(e.criteria.find((c) => c.id === "practical")!.points).toBe(15);
  });
  it("detectSkills reports the first page of each skill", () => {
    expect(detectSkills(resume).find((s) => s.name === "React")).toMatchObject({ page: 2, source: "resume" });
  });
});

describe("rubric validation for stored versions", () => {
  it("rejects auto scoring for unknown criteria and duplicate ids", () => {
    const r = presetRubric("software");
    expect(validateRubric({ ...r, items: [...r.items.slice(0, 5), { id: "custom", label: "Custom", max: 10, assess: "auto" }] }).ok).toBe(false);
    expect(validateRubric({ ...r, items: [...r.items.slice(0, 5), { id: "practical", label: "Dup", max: 10, assess: "human" }] }).ok).toBe(false);
    expect(validateRubric({ ...r, items: [...r.items.slice(0, 5), { id: "culture_add", label: "Panel interview", max: 10, assess: "human" }] }).ok).toBe(true);
  });
});

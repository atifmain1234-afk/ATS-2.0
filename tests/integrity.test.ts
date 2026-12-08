import { describe, it, expect } from "vitest";
import { analyze, validateExcerpt, type Snap } from "@/lib/verify";
import { classifyLine, extractClaimDetails, repoRelations, claimTexts } from "@/lib/claims";
import { evaluate, experienceOf, type ScoringInput } from "@/lib/engine/evaluate";
import { forensicInput, type StoredVerification } from "@/lib/forensics/service";
import { parsePdfBytes } from "@/lib/ingest/pdf";
import { extractCandidate } from "@/lib/ingest/extract";
import { makePdf, column } from "./fixtures/pdf";
import type { Rubric } from "@/lib/types";

const RUBRIC: Rubric = {
  kind: "role", preset: "data-ai", title: "Data Analyst", required: ["Python", "SQL"], preferred: ["Machine Learning"],
  items: [
    { id: "technical_skills", label: "Technical skills", max: 30, assess: "auto" },
    { id: "project_evidence", label: "Verified project evidence", max: 25, assess: "auto" },
    { id: "experience", label: "Relevant experience", max: 15, assess: "auto" },
    { id: "education", label: "Education", max: 10, assess: "auto" },
    { id: "practical", label: "Practical assessment", max: 20, assess: "human" },
  ],
} as Rubric;

const report = (url: string, relation: string, a: ReturnType<typeof analyze>, sha = "a".repeat(40)): StoredVerification => ({
  id: url, repo_url: url, status: "completed", commit_sha: sha, findings: a.claims, evidenced_skills: a.evidencedSkills, context: { relation }, questions: a.questions, error: null, created_at: "2026-12-08",
});

const pagesToInput = (pages: string[], reports: StoredVerification[] = []): ScoringInput => {
  const p = extractCandidate(pages);
  return { pages, extraction: "complete", statedSkills: p.skills, ...forensicInput(reports, p), repos: p.repos };
};

// ---------------------------------------------------------------- fixture A: Anaya Rao (ATS-010, ATS-011, ATS-012, ATS-013)
const ANAYA = [
  "Anaya Rao", "anaya.rao@example.com | github.com/anaya-rao",
  "Experience", "Data Analyst Intern, Northwind Retail (Jun 2024 – Nov 2024)",
  "Cleaned sales data with pandas, generated summary reports and evaluated precision and recall of a churn classifier",
  "Learning resources", "Studied the scikit-learn source to learn how estimators work: github.com/scikit-learn/scikit-learn",
  "Skills: Python, SQL, pandas, scikit-learn", "B.Sc Statistics, Example University, 2024",
].join("\n");
const SKLEARN: Snap = {
  owner: "scikit-learn", repo: "scikit-learn", truncated: false, commitSha: "b".repeat(40), readme: "scikit-learn is a Python module for machine learning", deps: ["numpy", "scipy"],
  tree: ["sklearn/linear_model/_logistic.py", "sklearn/ensemble/_forest.py", "sklearn/base.py", "pyproject.toml"],
  files: {
    "sklearn/linear_model/_logistic.py": "class LogisticRegression(LinearClassifierMixin):\n    def fit(self, X, y):\n        self.coef_ = solve(X, y)\n        return self",
    "sklearn/ensemble/_forest.py": "class RandomForestClassifier(ForestClassifier):\n    def fit(self, X, y):\n        trees = [self._make_estimator() for _ in range(self.n_estimators)]\n        model.fit(X, y)",
    "sklearn/base.py": "def clone(estimator):\n    return estimator",
  },
};

describe("fixture A: third-party learning reference (Anaya Rao)", () => {
  const relations = repoRelations([ANAYA], ["https://github.com/scikit-learn/scikit-learn"]);
  const claims = claimTexts(extractClaimDetails([ANAYA]));
  const a = analyze(claims, [SKLEARN], relations[0].relation);

  it("classifies the repository as a third-party learning resource, not the candidate's project", () => {
    expect(relations[0].relation).toBe("third_party");
    expect(relations[0].basis).toMatch(/reference or learning resource/);
  });
  it("splits the compound claim into atomic claims", () => {
    expect(claims).toEqual(expect.arrayContaining(["Cleaned sales data with pandas", "generated summary reports", "evaluated precision and recall of a churn classifier"]));
  });
  it("generic model.fit() does not establish pandas cleaning, reports or precision/recall", () => {
    for (const c of a.claims) expect(c.status).not.toBe("Supported");
    const cleaning = a.claims.find((c) => /pandas/.test(c.claim))!;
    expect(["Not Found", "Unable to Verify"]).toContain(cleaning.status);
    const evalClaim = a.claims.find((c) => /precision/.test(c.claim))!;
    expect(evalClaim.excerpts.some((e) => /\.fit\(/.test(e.text))).toBe(false);
  });
  it("findings state that repository content is not the candidate's work", () => {
    expect(a.claims[0].limitations).toMatch(/not credited as the candidate's own work/);
  });
  it("no verified personal project credit and no code-skill credit", () => {
    const input = pagesToInput([ANAYA], [report("https://github.com/scikit-learn/scikit-learn", "third_party", a)]);
    expect(input.claims).toHaveLength(0);
    expect(input.codeSkills).toHaveLength(0);
    const r = evaluate(RUBRIC, input);
    const pe = r.criteria.find((c) => c.id === "project_evidence")!;
    expect(pe.status).toBe("not_available");
    expect(pe.points).toBeNull();
    expect(r.flags.join(" ")).toMatch(/scikit-learn\/scikit-learn is a reference or learning resource/);
  });
  it("interview questions ask about her own work, not scikit-learn internals", () => {
    expect(a.questions).toHaveLength(1);
    expect(a.questions[0].q).toMatch(/What did you build yourself/);
    expect(a.questions[0].q).not.toMatch(/_make_estimator|clone|LogisticRegression/);
  });
});

// ---------------------------------------------------------------- fixture B: Vikram Sen, zero inspected files (ATS-001, ATS-014, ATS-015)
const VIKRAM = [
  "Vikram Sen", "vikram@example.com",
  "Projects", "Inventory Tracker - github.com/vikram-sen/hello-world",
  "Built a Flask REST API with a PostgreSQL database and deployed it with Docker",
  "Experience", "Backend Developer, Acme Logistics (Jan 2022 – Jun 2023)",
  "Skills: Python, SQL, Flask, Docker", "B.Tech Computer Science, Example Institute, 2021",
].join("\n");
const HELLO: Snap = { owner: "vikram-sen", repo: "hello-world", tree: ["README"], files: {}, readme: "Hello World!", deps: [], truncated: false, commitSha: "c".repeat(40) };

describe("fixture B: repository with zero inspectable source files (Vikram Sen)", () => {
  const rel = repoRelations([VIKRAM], ["https://github.com/vikram-sen/hello-world"]);
  const claims = claimTexts(extractClaimDetails([VIKRAM]));
  const a = analyze(claims, [HELLO], rel[0].relation);

  it("returns Unable to Verify for every claim, never Not Found", () => {
    expect(a.inspection).toMatchObject({ sourceFiles: 0, meaningful: false });
    expect(a.claims.length).toBeGreaterThan(0);
    for (const c of a.claims) expect(c.status).toBe("Unable to Verify");
    expect(a.claims[0].evidence).toMatch(/No source code could be inspected/);
  });
  it("gives no zero project score and does not increase assessable points", () => {
    const withRepo = evaluate(RUBRIC, pagesToInput([VIKRAM], [report("https://github.com/vikram-sen/hello-world", rel[0].relation, a)]));
    const pe = withRepo.criteria.find((c) => c.id === "project_evidence")!;
    expect(pe.status).toBe("not_available");
    expect(pe.points).toBeNull();
    expect(withRepo.assessable).toBe(30 + 15 + 10);
  });
  it("repository verification never changes the experience score (no cross-criterion contamination)", () => {
    const before = evaluate(RUBRIC, pagesToInput([VIKRAM]));
    const contradicting = analyze(["Built a Flask REST API"], [{ ...HELLO, tree: ["app.py"], files: { "app.py": "print('hi')\n" } }], "personal");
    const after = evaluate(RUBRIC, pagesToInput([VIKRAM], [report("https://github.com/vikram-sen/hello-world", "personal", contradicting)]));
    const exp = (r: typeof before) => r.criteria.find((c) => c.id === "experience")!.points;
    expect(exp(after)).toBe(exp(before));
    expect(exp(before)).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------- fixture C: multi-column resume (Meera Jain) (ATS-002, ATS-003, ATS-016)
describe("fixture C: two-column resume (Meera Jain)", () => {
  it("reads columns in order, excludes headings and extracts specific atomic claims", async () => {
    const head = [{ x: 40, y: 760, text: "Meera Jain  meera.jain@example.com" }, { x: 40, y: 744, text: "AI Engineer Intern | Synthetic candidate" }];
    const left = column(["SKILLS", "Python, PyTorch, SQL, Docker", "EDUCATION", "B.Tech Computer Science", "Example University 2024", "LANGUAGES", "English, Hindi"], 40, 700);
    const right = column(["PROJECTS", "Trained a convolutional neural network in PyTorch for X-ray", "classification, integrated a SQL database for predictions", "and deployed the service with Docker",
      "EXPERIENCE", "Research Intern, Example Lab (May 2023 – Jul 2023)"], 250, 700);
    const pdf = await parsePdfBytes(makePdf([[...head, ...left, ...right]]));
    expect(pdf.diagnostics).toContainEqual(expect.objectContaining({ code: "multi_column", page: 1 }));
    expect(pdf.diagnostics.some((d) => d.code === "unreliable_order")).toBe(false);
    // No interleaving: the right column's sentence stays contiguous.
    expect(pdf.pages[0]).toContain("Trained a convolutional neural network in PyTorch for X-ray\nclassification, integrated a SQL database for predictions\nand deployed the service with Docker");
    const profile = extractCandidate(pdf.pages);
    expect(profile.claims).not.toContain("AI Engineer Intern | Synthetic candidate");
    expect(classifyLine("AI Engineer Intern | Synthetic candidate")).toBe("heading");
    expect(profile.claims.join(" | ")).not.toMatch(/English|SKILLS|Python, PyTorch/);
  });
  it("flags side-by-side text that cannot be separated and keeps its claims out of verification", async () => {
    // Overlapping columns with no clear gutter: reading order cannot be trusted.
    // Wide gaps on every row, at positions that move across the page: no gutter separates the text.
    const lefts = ["Built ETL jobs", "Implemented a data pipeline with Python", "Wrote SQL reports", "Designed a dashboard for weekly sales numbers", "Built APIs", "Automated cloud deployment of model training jobs"];
    const rows = Array.from({ length: 12 }, (_, i) => {
      const t = lefts[i % lefts.length];
      return [{ x: 40, y: 700 - i * 14, text: t }, { x: 40 + t.length * 5 + 80, y: 700 - i * 14, text: `and deployed service ${i} on AWS` }];
    }).flat();
    const pdf = await parsePdfBytes(makePdf([rows]));
    expect(pdf.diagnostics.some((d) => d.code === "unreliable_order")).toBe(true);
    const details = extractClaimDetails(pdf.pages, { unreliablePages: [1] });
    expect(details.length).toBeGreaterThan(0);
    expect(details.every((d) => d.unreliable)).toBe(true);
  });
});

// ---------------------------------------------------------------- fixture D: no repository
describe("fixture D: no repository", () => {
  const NOREPO = ["Ravi Kumar", "ravi@example.com", "Experience", "Data Analyst, Example Corp (Jan 2021 – Jan 2024)", "Skills: Python, SQL", "M.Sc Data Science, Example University"].join("\n");
  it("project evidence is unavailable, other criteria are assessed independently, no negative signal", () => {
    const r = evaluate(RUBRIC, pagesToInput([NOREPO]));
    const c = Object.fromEntries(r.criteria.map((x) => [x.id, x]));
    expect(c.project_evidence).toMatchObject({ status: "not_available", points: null });
    expect(c.project_evidence.missing).toMatch(/Not a negative signal/);
    expect(c.technical_skills.status).toBe("scored");
    expect(c.experience.status).toBe("scored");
    expect(c.education.status).toBe("scored");
    expect(r.assessable).toBe(55);
    expect(r.provisional).toBe(true);
  });
});

// ---------------------------------------------------------------- fixture E: genuine implementation
const PRIYA = [
  "Priya Nair", "priya@example.com | github.com/priya-nair",
  "Projects", "Churn Analysis - github.com/priya-nair/churn-analysis",
  "Cleaned customer data with pandas, evaluated precision and recall of a random forest classifier and exported a summary report to CSV",
  "Skills: Python, SQL, Machine Learning", "B.Tech Computer Science, Example University, 2023",
].join("\n");
const CHURN: Snap = {
  owner: "priya-nair", repo: "churn-analysis", truncated: false, commitSha: "d".repeat(40), readme: "Churn analysis", deps: ["pandas", "scikit-learn"],
  tree: ["requirements.txt", "src/clean.py", "src/train.py", "src/report.py"],
  files: {
    "requirements.txt": "pandas\nscikit-learn\n",
    "src/clean.py": "import pandas as pd\n\ndef clean(df):\n    df = df.dropna(subset=['tenure'])\n    df['charges'] = pd.to_numeric(df['charges'], errors='coerce')\n    return df.drop_duplicates()",
    "src/train.py": "from sklearn.ensemble import RandomForestClassifier\nfrom sklearn.metrics import precision_score, recall_score\n\nmodel = RandomForestClassifier(n_estimators=200)\nmodel.fit(X_train, y_train)\nprint(precision_score(y_test, pred), recall_score(y_test, pred))",
    "src/report.py": "def write(summary):\n    summary.to_csv('reports/summary.csv', index=False)",
  },
};

describe("fixture E: genuine implementation evidence", () => {
  const rel = repoRelations([PRIYA], ["https://github.com/priya-nair/churn-analysis"]);
  const claims = claimTexts(extractClaimDetails([PRIYA]));
  const a = analyze(claims, [CHURN], rel[0].relation);

  it("is the candidate's declared project (ownership matches the linked profile)", () => {
    expect(rel[0].relation).toBe("personal");
  });
  it("supports each atomic claim with claim-specific, validated citations", () => {
    const by = (re: RegExp) => a.claims.find((c) => re.test(c.claim))!;
    expect(by(/pandas/)).toMatchObject({ status: "Supported" });
    expect(by(/pandas/).files).toEqual(["src/clean.py"]);
    expect(by(/precision/).excerpts.some((e) => /precision_score\(/.test(e.text))).toBe(true);
    expect(by(/report/).files).toEqual(["src/report.py"]);
    for (const c of a.claims) for (const e of c.excerpts) expect(validateExcerpt(e, CHURN)).toBe(true);
    // Imports are never cited as evidence.
    expect(a.claims.flatMap((c) => c.excerpts).some((e) => /^(import|from)\s/.test(e.text))).toBe(false);
  });
  it("does not reuse one generic citation across unrelated claims (ATS-012)", () => {
    const cited = a.claims.flatMap((c) => c.excerpts.map((e) => `${e.file}:${e.line}`));
    const byClaim = new Map(a.claims.map((c) => [c.claim, new Set(c.excerpts.map((e) => `${e.file}:${e.line}`))]));
    expect(new Set(cited).size).toBeGreaterThanOrEqual(3);
    const sets = [...byClaim.values()];
    for (let i = 0; i < sets.length; i++) for (let j = i + 1; j < sets.length; j++) expect([...sets[i]].some((x) => sets[j].has(x))).toBe(false);
  });
  it("states the attribution limitation and scores deterministically", () => {
    expect(a.claims[0].limitations).toMatch(/not verified|not who wrote it/);
    const input = pagesToInput([PRIYA], [report("https://github.com/priya-nair/churn-analysis", "personal", a)]);
    const r1 = evaluate(RUBRIC, input), r2 = evaluate(RUBRIC, input);
    expect(r1).toEqual(r2);
    const pe = r1.criteria.find((c) => c.id === "project_evidence")!;
    expect(pe.status).toBe("scored");
    expect(pe.points).toBe(25);
    expect(r1.normalised).toBe(Math.round((r1.awarded / r1.assessable) * 1000) / 10);
  });
  it("questions are about her stated work, anchored on the cited file", () => {
    expect(a.questions[0].q).toMatch(/^In src\/\w+\.py, walk me through how you/);
  });
});

// ---------------------------------------------------------------- experience differentiation (ATS-006)
describe("experience scoring differentiates stated profiles (ATS-006)", () => {
  const L = (t: string) => ({ text: t, source: "resume" as const, page: 1 });
  const now = new Date("2026-12-01");
  it("uses dated ranges, merges overlaps and does not give every internship the same score", () => {
    const short = experienceOf([L("Data Intern, Acme (Jun 2024 – Aug 2024)")], now)!;
    const long = experienceOf([L("Software Engineer, Acme (Jan 2022 – Dec 2023)"), L("Backend Developer, Beta (Jun 2023 – Present)")], now)!;
    expect(short.factor).toBeLessThan(long.factor);
    expect(short.factor).toBeCloseTo(2 / 12 / 2, 2);
    expect(long.summary).toMatch(/dated roles/);
    const undated = experienceOf([L("Summer internship at Acme")], now)!;
    expect(undated.factor).toBe(0.25);
  });
  it("ignores education date ranges", () => {
    expect(experienceOf([L("B.Tech, Example University (2019 – 2023)")], now)).toBeNull();
  });
});

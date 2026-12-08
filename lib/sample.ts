import type { Candidate, ClaimAudit, RepoRun, Vacancy } from "./types";
import { presetRubric } from "./rubrics";
import { extractProfile } from "./profile";
import { analyze, mergeAudits, type Snap } from "./verify";
import { extractDeps } from "./github";
import { claimTexts, extractClaimDetails } from "./claims";

/**
 * DEMONSTRATION DATA. Every person, repository, publication and file below is fictional.
 * The repositories do not exist on GitHub. Each has a small synthetic snapshot (tree + file contents) bundled here,
 * and every cited path and excerpt is checked against that snapshot (see tests/sample.test.ts).
 * Nothing in the sample batch needs GitHub, Gemini or any network access.
 */

export interface SynthRepo {
  description: string;
  language: string;
  commits: number;
  tree: string[];
  files: Record<string, string>;
}

const R = {
  meera: "https://github.com/meera-iyer/campus-pulse",
  rohan: "https://github.com/rohan-malhotra/nexus-connect",
  sanaQuiz: "https://github.com/sana-qureshi/classquiz",
  sanaDash: "https://github.com/sana-qureshi/lab-data-dash",
  anita: "https://github.com/anita-deshmukh/ml-lab-manual",
} as const;

export const SYNTH_REPOS: Record<string, SynthRepo> = {
  [R.meera]: {
    description: "Campus event booking platform (synthetic)", language: "TypeScript", commits: 84,
    tree: ["package.json", "Dockerfile", ".github/workflows/ci.yml", "db/migrations/001_init.sql", "src/app/api/events/route.ts", "src/app/api/checkout/route.ts", "src/lib/auth.ts", "src/components/EventGrid.tsx", "tests/booking.test.ts", "README.md"],
    files: {
      "package.json": `{\n  "dependencies": {\n    "next": "15.0.0",\n    "react": "19.0.0",\n    "jsonwebtoken": "9.0.2",\n    "pg": "8.11.0",\n    "stripe": "16.0.0",\n    "tailwindcss": "3.4.0"\n  },\n  "devDependencies": {\n    "vitest": "2.1.0",\n    "typescript": "5.7.0"\n  }\n}`,
      "src/app/api/events/route.ts": `import { NextResponse } from "next/server";\nimport { db } from "@/lib/db";\n\nexport async function GET() {\n  const rows = await db.query("SELECT id, title, starts_at FROM events ORDER BY starts_at");\n  return NextResponse.json(rows);\n}\n\nexport async function POST(req: Request) {\n  const body = await req.json();\n  return NextResponse.json(await db.insertEvent(body), { status: 201 });\n}`,
      "src/lib/auth.ts": `import jwt from "jsonwebtoken";\n\nexport function signToken(user: { id: string }) {\n  return jwt.sign({ sub: user.id }, process.env.JWT_SECRET!, { expiresIn: "1h" });\n}\n\nexport function verifyToken(token: string) {\n  return jwt.verify(token, process.env.JWT_SECRET!);\n}`,
      "tests/booking.test.ts": `import { describe, it, expect } from "vitest";\nimport { bookSeat } from "../src/lib/booking";\n\ndescribe("booking", () => {\n  it("rejects double booking of the same seat", () => {\n    expect(() => bookSeat("e1", "A1", "u1") && bookSeat("e1", "A1", "u2")).toThrow();\n  });\n});`,
      "db/migrations/001_init.sql": `CREATE TABLE events (id serial primary key, title text, starts_at timestamptz);\nCREATE TABLE seats (id serial primary key, event_id int references events(id), label text);`,
      Dockerfile: `FROM node:20-alpine\nWORKDIR /app\nCOPY . .\nRUN npm ci && npm run build\nCMD ["npm","start"]`,
      ".github/workflows/ci.yml": `name: CI\non: [push]\njobs:\n  test:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v4\n      - run: npm ci && npm test`,
      "src/components/EventGrid.tsx": `export function EventGrid({ events }: { events: { id: string; title: string }[] }) {\n  return <div className="grid gap-4 sm:grid-cols-2">{events.map((e) => <div key={e.id}>{e.title}</div>)}</div>;\n}`,
      "src/app/api/checkout/route.ts": `import Stripe from "stripe";\nconst stripe = new Stripe(process.env.STRIPE_KEY!);\n\nexport async function POST() {\n  const session = await stripe.checkout.sessions.create({ mode: "payment", line_items: [] });\n  return Response.json({ url: session.url });\n}`,
    },
  },
  [R.rohan]: {
    description: "Real-time chat platform (synthetic)", language: "JavaScript", commits: 1,
    tree: ["package.json", "server.js", "README.md", "AGENTS.md", "views/index.html", "views/chat.html"],
    files: {
      "package.json": `{\n  "dependencies": {\n    "express": "4.18.0",\n    "ejs": "3.1.9",\n    "body-parser": "1.20.0"\n  }\n}`,
      "server.js": `const express = require("express");\nconst app = express();\n\napp.post("/login", (req, res) => {\n  if (req.body.user === "admin" && req.body.pass === "admin123") return res.send("ok");\n  res.status(401).send("no");\n});\n\napp.get("/api/messages", (req, res) => res.json([]));\n\napp.listen(3000);`,
    },
  },
  [R.sanaQuiz]: {
    description: "Quiz app for teachers (synthetic)", language: "JavaScript", commits: 44,
    tree: ["package.json", "src/components/BankEditor.jsx", "server/models/bank.js", "server/routes/results.js", "server/scoring.js", "server/scoring.test.js", "README.md"],
    files: {
      "package.json": `{\n  "dependencies": {\n    "react": "18.2.0",\n    "express": "4.18.0",\n    "sqlite3": "5.1.6"\n  },\n  "devDependencies": {\n    "jest": "29.7.0"\n  }\n}`,
      "src/components/BankEditor.jsx": `import { useState } from "react";\n\nexport default function BankEditor() {\n  const [questions, setQuestions] = useState([]);\n  return <div className="bank">{questions.length} questions</div>;\n}`,
      "server/models/bank.js": `const db = require("./db");\nmodule.exports = { all: () => db.query("SELECT * FROM question_bank") };`,
      "server/routes/results.js": `const router = require("express").Router();\nrouter.post("/results", (req, res) => { saveResult(req.body); res.sendStatus(201); });\nrouter.get("/results/:quizId", (req, res) => res.json(loadResults(req.params.quizId)));\nmodule.exports = router;`,
      "server/scoring.js": `exports.score = (answers, key) => answers.filter((a, i) => a === key[i]).length;`,
      "server/scoring.test.js": `const { score } = require("./scoring");\ndescribe("score", () => {\n  it("counts correct answers", () => { expect(score([1, 2], [1, 3])).toBe(1); });\n});`,
    },
  },
  [R.sanaDash]: {
    description: "Student performance dashboard (synthetic)", language: "JavaScript", commits: 17,
    tree: ["package.json", "src/Trend.jsx", "README.md"],
    files: {
      "package.json": `{\n  "dependencies": {\n    "react": "18.2.0",\n    "chart.js": "4.4.0"\n  }\n}`,
      "src/Trend.jsx": `import { Chart } from "chart.js";\nexport default function Trend({ data }) {\n  new Chart(document.getElementById("trend"), { type: "line", data });\n  return <canvas id="trend" />;\n}`,
    },
  },
  [R.anita]: {
    description: "Open ML lab manual and auto-grader (synthetic)", language: "Python", commits: 120,
    tree: ["requirements.txt", "autograder/grade.py", "labs/01_regression.ipynb", "README.md"],
    files: {
      "requirements.txt": `scikit-learn==1.4.0\nnumpy==1.26.0\npandas==2.1.0\nmatplotlib==3.8.0`,
      "autograder/grade.py": `import pandas as pd\nfrom sklearn.metrics import r2_score\n\ndef grade(submission_path, truth_path):\n    sub = pd.read_csv(submission_path)\n    truth = pd.read_csv(truth_path)\n    return r2_score(truth["y"], sub["y"])`,
    },
  },
};


const none = (c: string, why: string, lim: string): ClaimAudit => ({ claim: c, status: "Unable to Verify", evidence: why, files: [], excerpts: [], limitations: lim });

/** The synthetic repository as a snapshot the real engine can inspect. */
function snapOf(url: string): Snap {
  const [owner, repo] = url.replace("https://github.com/", "").split("/");
  const r = SYNTH_REPOS[url];
  const deps = Object.entries(r.files).flatMap(([p, t]) => (/(^|\/)(package\.json|requirements\.txt)$/.test(p) ? extractDeps(p, t) : []));
  return { owner, repo, tree: r.tree, readme: r.files["README.md"] ?? r.description, deps: [...new Set(deps)], files: r.files, truncated: false, commits: r.commits };
}

/**
 * Demo findings are computed by the same verification engine the workspaces use, over the bundled synthetic
 * snapshots, so the demo never shows results the engine would not produce.
 */
function engineFindings(resume: string, repos: string[]) {
  const texts = claimTexts(extractClaimDetails([resume]));
  const runs = repos.map((u) => analyze(texts, [snapOf(u)], "personal"));
  const claims = runs.reduce<ClaimAudit[]>((acc, r) => mergeAudits(acc, r.claims), []);
  const evidencedSkills = [...new Set(runs.flatMap((r) => r.evidencedSkills))];
  const questions = runs.flatMap((r) => r.questions).slice(0, 4);
  return { claims, evidencedSkills, questions };
}

const run = (repo: string, inspected: number): RepoRun => ({ repoUrl: repo, at: "2026-01-15T10:00:00.000Z", filesInTree: SYNTH_REPOS[repo].tree.length, filesInspected: inspected, commits: SYNTH_REPOS[repo].commits, truncated: false, demo: true, ai: "rules" });

export const SAMPLE_JD = `Full-Stack Developer
Requirements
React, Node.js, SQL, REST APIs, Testing
Nice to have
TypeScript, Docker, Authentication, AWS`;

export const SAMPLE_VACANCIES: Vacancy[] = [
  { id: "v-corp", template: "corporate", title: "Full-Stack Developer (demo vacancy)", jd: SAMPLE_JD, rubric: { ...presetRubric("software"), title: "Full-Stack Developer" }, sample: true },
  { id: "v-place", template: "campus", title: "Placement Drive: Software Engineer (demo)", jd: SAMPLE_JD, rubric: presetRubric("placement"), sample: true },
  { id: "v-fac", template: "campus", title: "Assistant Professor, CS (AI/ML) (demo)", jd: "Assistant Professor, Computer Science (AI/ML)\nRequirements\nMachine Learning, Python, Data Analysis\nNice to have\nDeep Learning, NLP", rubric: presetRubric("faculty"), sample: true },
];

type Base = Omit<Candidate, "id" | "vacancyId" | "profile" | "parseWarnings" | "pages" | "sample">;
type Draft = Omit<Base, "claims" | "evidencedSkills" | "aiIndicators" | "questions"> & { extraClaims?: ClaimAudit[]; extraQuestions?: Base["questions"] };

function withEngine({ extraClaims = [], extraQuestions = [], ...b }: Draft): Base {
  const e = engineFindings(b.resumeText, b.repos);
  return { ...b, claims: [...e.claims, ...extraClaims], evidencedSkills: e.evidencedSkills, aiIndicators: [], questions: [...e.questions, ...extraQuestions].slice(0, 5) };
}

const MEERA: Base = withEngine({
  name: "Meera Iyer", archetype: "Evidence-rich builder",
  headline: "Final-year B.Tech CSE. Ships full-stack projects with tests and CI.",
  resumeText: `Meera Iyer
meera.iyer@example.com
B.Tech Computer Science, 2025. Internship: 6 months backend intern at a logistics startup.
Skills: React, Next.js, TypeScript, Node.js, SQL, PostgreSQL, Docker, Testing, REST APIs, Git
Projects
Campus Pulse: built an events platform with REST APIs, JWT authentication and PostgreSQL schema for 6 tables.
Implemented unit tests with Vitest covering the booking logic and auth middleware.
Containerised the app with Docker and set up GitHub Actions CI pipeline.
Developed a responsive React dashboard with Next.js and Tailwind components.
Integrated Stripe test-mode checkout for paid events.
${R.meera}`,
  repos: [R.meera], repoRuns: [run(R.meera, 9)],
  skills: ["React", "Next.js", "TypeScript", "Node.js", "SQL", "Docker", "Testing", "REST APIs", "Git", "Authentication"],
  strengths: ["Project claims trace to specific files", "Tests cover the booking logic", "84 commits in the linked repository"],
  gaps: ["Stripe webhook handling not found in sampled files", "No AWS exposure evidenced"],
});

const ROHAN: Base = withEngine({
  name: "Rohan Malhotra", archetype: "Broad claims, thin evidence",
  headline: "Lists 14 technologies. The linked repository shows a small Express project.",
  resumeText: `Rohan Malhotra
rohan.m@example.com
B.Tech Information Technology, 2025. 2 years of full-stack experience.
Skills: React, Node.js, Express, MongoDB, SQL, Docker, Kubernetes, AWS, Machine Learning, Deep Learning, NLP, TypeScript, Testing, REST APIs, Authentication
Projects
Developed a real-time chat platform with WebSockets serving 10,000+ users.
Implemented JWT and OAuth authentication with role-based access control.
Deployed microservices on Kubernetes with a full CI/CD pipeline.
Built an ML recommendation engine with 98% accuracy using deep learning.
Designed a scalable React frontend and improved page load by 60%.
Achieved 95% test coverage with automated unit tests.
${R.rohan}`,
  repos: [R.rohan], repoRuns: [run(R.rohan, 2)],
  skills: ["React", "Node.js", "Express", "MongoDB", "SQL", "Docker", "AWS", "Machine Learning", "Deep Learning", "NLP", "TypeScript", "Testing", "REST APIs", "Authentication"],
  strengths: ["Working Express server with a login route"],
  gaps: ["Several project claims could not be matched to code in the linked repository", "Most listed skills are stated only; few are shown in code"],
});

const SANA: Base = withEngine({
  name: "Sana Qureshi", archetype: "Career switcher",
  headline: "Former biology teacher, 9 months into software. Steep, visible growth.",
  resumeText: `Sana Qureshi
sana.q@example.com
M.Sc Biology. Completed a 6-month web development bootcamp. Previously 4 years teaching high-school science.
Skills: JavaScript, React, Node.js, Express, SQL, Git, Communication, Data Analysis
Projects
Built a quiz app with React where teachers create question banks and view class analytics.
Developed a REST API with Express and SQLite to store results.
Wrote tests for the scoring functions using Jest.
Created a data dashboard that charts student performance over time.
${R.sanaQuiz}
${R.sanaDash}`,
  repos: [R.sanaQuiz, R.sanaDash], repoRuns: [run(R.sanaQuiz, 6), run(R.sanaDash, 2)],
  skills: ["JavaScript", "React", "Node.js", "Express", "SQL", "Git", "Communication", "Data Analysis"],
  strengths: ["61 commits across two projects", "Built for a real classroom need"],
  gaps: ["No TypeScript, Docker or cloud exposure yet", "Test coverage is thin", "Limited production experience"],
});

const ANITA: Base = withEngine({
  name: "Dr. Anita Deshmukh", archetype: "Faculty applicant",
  headline: "PhD in ML. Strong teaching and research record. Credentials need document verification.",
  resumeText: `Dr. Anita Deshmukh
anita.d@example.edu
Ph.D. Computer Science (Machine Learning), M.Tech Computer Engineering. NET qualified.
9 years of teaching experience as Lecturer and Assistant Professor in Machine Learning, Data Analysis and Python programming.
14 publications in peer-reviewed journals and conferences including IEEE and Springer venues. Guided 12 postgraduate dissertations.
Developed an open lab manual and auto-grader for Machine Learning practicals.
Specializations: Machine Learning, Deep Learning, NLP, Python, Data Analysis.
${R.anita}`,
  repos: [R.anita], repoRuns: [run(R.anita, 2)],
  skills: ["Machine Learning", "Deep Learning", "NLP", "Python", "Data Analysis"],
  strengths: ["Advanced qualification aligned to the vacancy", "Substantial teaching tenure and postgraduate supervision stated", "Teaching materials are public and reviewable"],
  gaps: ["Publication list not yet verified against Scopus or ORCID", "Demonstration class not yet held"],
  extraClaims: [
    none("14 publications in peer-reviewed journals and conferences including IEEE and Springer venues.", "Publications live outside GitHub. Verify through Scopus, ORCID or DBLP.", "Not checkable from repository evidence."),
    none("9 years of teaching experience as Lecturer and Assistant Professor in Machine Learning, Data Analysis and Python programming.", "Employment history needs experience letters from the institution.", "Not checkable from repository evidence."),
  ],
  extraQuestions: [{ q: "Pick one of your 14 publications. Which result would you reproduce live in class, and what is its main limitation?", anchor: "publications" }],
});

function build(b: Base, vacancyId: string, suffix: string): Candidate {
  return structuredClone({ ...b, id: `s-${suffix}`, vacancyId, profile: extractProfile(b.resumeText), parseWarnings: [], pages: 1, sample: true }) as Candidate;
}

const MULTICOL_NOTE = "Two-column layout detected: sidebar skills may read out of order. Not penalised.";
const HEADER_NOTE = "Header band merged into body text during extraction. Content recovered. Not penalised.";

/** Returns the full demo workspace: 3 vacancies with their cached, synthetic candidates. */
export function sampleWorkspace(): { vacancies: Vacancy[]; candidates: Candidate[] } {
  const rohan = (v: string, s: string) => { const c = build(ROHAN, v, s); c.parseWarnings = [MULTICOL_NOTE]; return c; };
  const sana = (v: string, s: string) => { const c = build(SANA, v, s); c.parseWarnings = [HEADER_NOTE]; return c; };
  return {
    vacancies: structuredClone(SAMPLE_VACANCIES),
    candidates: [
      build(MEERA, "v-corp", "meera"), rohan("v-corp", "rohan"), sana("v-corp", "sana"),
      build(MEERA, "v-place", "meera-p"), rohan("v-place", "rohan-p"), sana("v-place", "sana-p"),
      build(ANITA, "v-fac", "anita"),
    ],
  };
}

export const SAMPLE_BATCH = [build(MEERA, "v-corp", "meera"), build(ROHAN, "v-corp", "rohan"), build(SANA, "v-corp", "sana"), build(ANITA, "v-fac", "anita")];

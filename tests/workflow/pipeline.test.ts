import { describe, it, expect, beforeAll, afterEach, vi } from "vitest";
import { createHash } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { freshDb, addUser } from "../db/harness";
import { fakeSupabase } from "./fake-supabase";
import { makePdf, column } from "../fixtures/pdf";
import { evaluateApplication, registerDocuments, type StoredEvaluation } from "@/lib/recruitment/service";
import { enqueueDocuments, progressOf, requeueApplication, requeueVacancy, runQueue, type Job } from "@/lib/recruitment/pipeline";
import { presetRubric } from "@/lib/rubrics";

/**
 * Section 18 acceptance tests: the automated pipeline through the real server code on the real migrations.
 * GitHub and Gemini are mocked at the network boundary (fetch) only.
 */
const U = { owner: { id: "60000000-0000-4000-8000-000000000001" }, recruiter: { id: "60000000-0000-4000-8000-000000000002" }, reviewer: { id: "60000000-0000-4000-8000-000000000003" } };
let db: PGlite;
const files = new Map<string, Uint8Array>();
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const as = (u: { id: string }) => fakeSupabase(db, u, files) as any;
let org = "", vac = "";
const HEAD = "1234567890123456789012345678901234567890";
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

const net = { github: "ok" as "ok" | "down", gemini: "ok" as "ok" | "down", calls: { github: 0, gemini: 0 } };
function mockNetwork() {
  const repo: Record<string, string> = {
    "requirements.txt": "flask\npsycopg2\n",
    "app/api.py": "app = Flask(__name__)\n@app.get('/orders')\ndef orders():\n    return cur.execute('SELECT id, total FROM orders')",
    "Dockerfile": "FROM python:3.12-slim\nCMD [\"gunicorn\", \"app.api:app\"]",
  };
  const json = (o: unknown) => new Response(JSON.stringify(o), { status: 200 });
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL) => {
    const u = String(input);
    const host = new URL(u).hostname;
    if (host === "generativelanguage.googleapis.com") {
      net.calls.gemini++;
      if (net.gemini === "down") return new Response("", { status: 503 });
      const text = JSON.stringify({ summary: "Backend work with Flask is described.", strengths: [{ text: "Builds REST APIs", quote: "Built a Flask REST API with a PostgreSQL database" }], experience: [], verify: ["Confirm the Docker deployment."], missing: [], requirements: [], claims: [], questions: [] });
      return json({ candidates: [{ content: { parts: [{ text }] } }] });
    }
    net.calls.github++;
    if (net.github === "down") return new Response("", { status: 503 });
    if (/\/repos\/[^/]+\/[^/]+$/.test(u)) return json({ default_branch: "main", language: "Python", fork: false, stargazers_count: 1, owner: { type: "User" } });
    if (u.includes("/commits?")) return json([{ sha: HEAD }]);
    if (u.includes("/git/trees/")) return json({ tree: Object.keys(repo).map((p) => ({ path: p, type: "blob", size: 200 })) });
    if (u.includes("/readme")) return new Response("# Orders", { status: 200 });
    const m = u.match(/\/contents\/([^?]+)/);
    if (m) { const f = repo[decodeURIComponent(m[1])]; return new Response(f ?? "", { status: f ? 200 : 404 }); }
    return new Response("", { status: 404 });
  }));
}
afterEach(() => { net.github = "ok"; net.gemini = "ok"; });

const resume = (name: string, extra: string[] = []) => makePdf([column([name, `${name.split(" ")[0].toLowerCase()}@example.com`, "Projects",
  ...extra, "Experience", "Backend Developer, Acme (Jan 2023 – Dec 2024)", "Skills: Python, SQL, Docker", "B.Tech Computer Science, Example University"])]);
const withRepo = (name: string, repo: string) => resume(name, [`Orders Service - github.com/${repo}`, "Built a Flask REST API with a PostgreSQL database and deployed it with Docker"]);

async function upload(pdfs: Record<string, Uint8Array>): Promise<string[]> {
  const items = await registerDocuments(as(U.recruiter), org, vac, Object.entries(pdfs).map(([n, b]) => ({ name: `${n}.pdf`, size: b.length, sha256: sha(b) })));
  for (const [i, b] of Object.values(pdfs).entries()) await as(U.recruiter).storage.from("resumes").upload(items[i].path!, b, { contentType: "application/pdf" });
  return items.map((x) => x.docId!);
}
const jobFor = async (docId: string) => (await db.query<Job>("select * from public.processing_jobs where document_id = $1", [docId])).rows[0];
const latestEval = async (appId: string) => (await db.query<{ result: StoredEvaluation; rubric_version_id: string }>("select result, rubric_version_id from public.evaluations where application_id = $1 order by created_at desc limit 1", [appId])).rows[0];
const count = async (sql: string, p: unknown[] = []) => (await db.query<{ n: number }>(sql, p)).rows[0].n;

beforeAll(async () => {
  db = await freshDb();
  for (const [k, u] of Object.entries(U)) await addUser(db, u.id, `${k}@example.com`);
  org = (await as(U.owner).rpc("create_organization", { p_name: "Campus Placement Cell", p_template: "campus" })).data;
  await db.query("insert into public.organization_members (organization_id, user_id, role, email) values ($1, $2, 'recruiter', 'r@example.com'), ($1, $3, 'reviewer', 'v@example.com')", [org, U.recruiter.id, U.reviewer.id]);
  process.env.EVALUATION_SIGNING_KEY = (await db.query<{ value: string }>("select value from private.app_secrets")).rows[0].value;
  process.env.GEMINI_API_KEY = "test-key";
  const rubric = presetRubric("placement"); rubric.required = ["Python", "SQL", "REST APIs"]; rubric.preferred = ["Docker"];
  vac = (await as(U.recruiter).rpc("create_vacancy", { p_org: org, p_title: "Placement drive: Backend", p_description: "", p_rubric: rubric })).data;
  mockNetwork();
}, 60_000);

describe("automated pipeline (section 18, Campus workspace)", () => {
  let ids: string[] = [];
  it("1-3. one upload runs reading, repository check, assessment and AI notes with no manual step; no-repo resumes complete too", async () => {
    ids = await upload({ asha: withRepo("Asha Verma", "asha-dev/orders"), ravi: resume("Ravi Kumar") });
    await enqueueDocuments(as(U.recruiter), org, vac, ids);
    await runQueue(as(U.recruiter), U.recruiter.id, org, { vacancyId: vac });
    const [a, r] = [await jobFor(ids[0]), await jobFor(ids[1])];
    expect(a).toMatchObject({ stage: "ready", verify_state: "done", notes_state: "done" });
    expect(r).toMatchObject({ stage: "ready", verify_state: "none" });
    expect(await count("select count(*)::int n from public.repository_verifications")).toBe(1);
    expect(await count("select count(*)::int n from public.ai_insights")).toBe(2);
    const ea = await latestEval(a.application_id!);
    expect(ea.result.criteria.find((c) => c.id === "project_evidence")?.status).toBe("scored");
    const er = await latestEval(r.application_id!);
    expect(er.result.criteria.find((c) => c.id === "project_evidence")).toMatchObject({ status: "not_available", points: null });
  });

  it("2. a batch progresses independently: a damaged file needs attention without stopping the others", async () => {
    const bad = new TextEncoder().encode("%PDF-1.4 broken");
    const more = await upload({ meera: withRepo("Meera Jain", "meera-dev/orders"), broken: bad });
    await enqueueDocuments(as(U.recruiter), org, vac, more);
    await runQueue(as(U.recruiter), U.recruiter.id, org, { vacancyId: vac });
    expect((await jobFor(more[0])).stage).toBe("ready");
    expect((await jobFor(more[1])).stage).toBe("attention");
    const p = await progressOf(as(U.recruiter), org, vac);
    expect(p).toMatchObject({ total: 4, ready: 3, attention: 1, waiting: 0, processing: 0 });
  });

  it("4-5. GitHub and Gemini outages are processing states, not findings: the assessment still completes", async () => {
    net.github = "down"; net.gemini = "down";
    const [d] = await upload({ kiran: withRepo("Kiran Rao", "kiran-dev/orders") });
    await enqueueDocuments(as(U.recruiter), org, vac, [d]);
    for (let i = 0; i < 6; i++) {
      await db.query("update public.processing_jobs set next_run_at = now() where document_id = $1", [d]); // skip the backoff wait
      await runQueue(as(U.recruiter), U.recruiter.id, org, { vacancyId: vac });
    }
    const j = await jobFor(d);
    expect(j).toMatchObject({ stage: "partial", verify_state: "unavailable", notes_state: "unavailable" });
    const e = await latestEval(j.application_id!);
    expect(e.result.criteria.find((c) => c.id === "project_evidence")?.points ?? null).toBeNull(); // never zero
  });

  it("6-8. an interrupted job resumes after its lease expires, and a retry does not repeat completed work", async () => {
    const [d] = await upload({ dev: withRepo("Dev Patel", "dev-p/orders") });
    await enqueueDocuments(as(U.recruiter), org, vac, [d]);
    // A worker claimed the job and then disappeared (closed browser, timed-out function).
    await db.query("update public.processing_jobs set stage = 'reading', locked_until = now() + interval '1 hour' where document_id = $1", [d]);
    await runQueue(as(U.recruiter), U.recruiter.id, org, { vacancyId: vac });
    expect((await jobFor(d)).stage).toBe("reading"); // still leased: not touched
    await db.query("update public.processing_jobs set locked_until = now() - interval '1 second' where document_id = $1", [d]);
    await runQueue(as(U.recruiter), U.recruiter.id, org, { vacancyId: vac });
    const j = await jobFor(d);
    expect(j.stage).toBe("ready");
    const evals = await count("select count(*)::int n from public.evaluations where application_id = $1", [j.application_id]);
    const gh = net.calls.github;
    await requeueApplication(as(U.recruiter), org, j.application_id!, "scoring");
    await runQueue(as(U.recruiter), U.recruiter.id, org, { vacancyId: vac });
    expect(net.calls.github).toBe(gh); // no repeated GitHub requests
    expect(await count("select count(*)::int n from public.evaluations where application_id = $1", [j.application_id])).toBe(evals); // same inputs: no duplicate
  });

  it("two workers at once never process the same job twice", async () => {
    const [d] = await upload({ sara: withRepo("Sara Khan", "sara-k/orders") });
    await enqueueDocuments(as(U.recruiter), org, vac, [d]);
    await Promise.all([runQueue(as(U.recruiter), U.recruiter.id, org, { vacancyId: vac }), runQueue(as(U.owner), U.owner.id, org, { vacancyId: vac })]);
    const j = await jobFor(d);
    expect(j.stage).toBe("ready");
    expect(await count("select count(*)::int n from public.repository_verifications v join public.applications a on a.candidate_id = v.candidate_id where a.id = $1", [j.application_id])).toBe(1);
    expect(await count("select count(*)::int n from public.evaluations where application_id = $1", [j.application_id])).toBe(1);
  });

  it("9. a rubric change re-scores every candidate on the new version without GitHub or Gemini calls", async () => {
    const before = { ...net.calls };
    const missingNotes = await count("select count(*)::int n from public.processing_jobs where notes_state = 'unavailable'");
    const rubric = presetRubric("placement"); rubric.required = ["Python", "SQL"]; rubric.preferred = ["Docker", "REST APIs"];
    await as(U.recruiter).rpc("create_rubric_version", { p_vacancy: vac, p_rubric: rubric });
    const n = await requeueVacancy(as(U.recruiter), org, vac);
    expect(n).toBeGreaterThan(3);
    await runQueue(as(U.recruiter), U.recruiter.id, org, { vacancyId: vac });
    expect(net.calls.github).toBe(before.github);
    // Only notes that were missing because the provider was down are written; existing notes are not regenerated.
    expect(net.calls.gemini - before.gemini).toBe(missingNotes);
    const cur = (await db.query<{ current_rubric_version_id: string }>("select current_rubric_version_id from public.vacancies where id = $1", [vac])).rows[0].current_rubric_version_id;
    const a = await jobFor(ids[0]);
    expect((await latestEval(a.application_id!)).rubric_version_id).toBe(cur);
  });

  it("10. a reviewer's own score refreshes the evaluation and its coverage immediately", async () => {
    const a = await jobFor(ids[0]);
    const before = (await latestEval(a.application_id!)).result;
    const human = before.criteria.find((c) => c.assess === "human")!;
    const rv = (await db.query<{ current_rubric_version_id: string }>("select current_rubric_version_id from public.vacancies where id = $1", [vac])).rows[0].current_rubric_version_id;
    const ins = await as(U.reviewer).from("criterion_assessments").insert({ organization_id: org, vacancy_id: vac, application_id: a.application_id, rubric_version_id: rv, criterion_id: human.id, points: human.max / 2, note: "Solid task" });
    expect(ins.error).toBeNull();
    await evaluateApplication(as(U.reviewer), U.reviewer.id, a.application_id!);
    const after = (await latestEval(a.application_id!)).result;
    expect(after.coverage).toBe(before.coverage + human.max);
    expect(after.criteria.find((c) => c.id === human.id)).toMatchObject({ status: "scored", points: human.max / 2 });
  });

  it("only upload-capable roles can create or advance jobs", async () => {
    const [d] = await upload({ noor: resume("Noor Ali") });
    const r = await as(U.reviewer).from("processing_jobs").insert({ organization_id: org, vacancy_id: vac, document_id: d });
    expect(r.error).not.toBeNull();
    expect((await as(U.reviewer).from("processing_jobs").select("id")).data.length).toBeGreaterThan(0); // members can watch progress
  });
});

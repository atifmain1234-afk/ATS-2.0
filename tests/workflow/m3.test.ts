import { describe, it, expect, beforeAll, afterEach, vi } from "vitest";
import { createHash } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { freshDb, addUser } from "../db/harness";
import { fakeSupabase } from "./fake-supabase";
import { makePdf, column } from "../fixtures/pdf";
import { evaluateApplication, processDocument, registerDocuments, type StoredEvaluation } from "@/lib/recruitment/service";
import { verifyRepository } from "@/lib/forensics/service";
import { generateInsight } from "@/lib/recruitment/insights-service";
import { deleteCandidate } from "@/lib/recruitment/deletion";
import { searchCandidates } from "@/lib/recruitment/queries";
import { presetRubric } from "@/lib/rubrics";

/**
 * Milestone 3 workflow through the real server code on the real migrations: forensic verification feeding
 * the score, AI notes with minimisation and validation, search, audit and secure deletion. GitHub and Gemini
 * are mocked at the network boundary (fetch); nothing else is.
 */
const U = {
  owner: { id: "50000000-0000-4000-8000-000000000001" }, recruiter: { id: "50000000-0000-4000-8000-000000000002" },
  viewer: { id: "50000000-0000-4000-8000-000000000003" },
};
let db: PGlite;
const files = new Map<string, Uint8Array>();
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const as = (u: { id: string }) => fakeSupabase(db, u, files) as any;
let org = "", vac = "", app = "", cand = "", docPath = "";
const HEAD = "abcdefabcdefabcdefabcdefabcdefabcdefabcd";
const latest = async (a: string) => (await db.query<{ result: StoredEvaluation }>("select result from public.evaluations where application_id = $1 order by created_at desc limit 1", [a])).rows[0].result;

function mockNetwork(opts: { repoMissing?: boolean; gemini?: () => Response } = {}) {
  const repoFiles: Record<string, string> = {
    "package.json": JSON.stringify({ dependencies: { express: "4", jsonwebtoken: "9", pg: "8" } }),
    "src/server.js": "const app = express();\napp.get('/orders', (req, res) => res.json([]));\nconst token = jwt.sign(user, key);\ndb.query('SELECT * FROM orders');",
  };
  const json = (o: unknown) => new Response(JSON.stringify(o), { status: 200 });
  const f = vi.fn(async (input: string | URL) => {
    const u = String(input);
    const host = new URL(u).hostname;
    if (host === "generativelanguage.googleapis.com") return opts.gemini ? opts.gemini() : new Response("", { status: 500 });
    expect(host).toBe("api.github.com");
    if (/\/repos\/asha-example\/orders-api$/.test(u)) return opts.repoMissing ? new Response("", { status: 404 }) : json({ default_branch: "main", language: "JavaScript" });
    if (u.includes("/commits?")) return json([{ sha: HEAD }]);
    if (u.includes("/git/trees/")) return json({ tree: Object.keys(repoFiles).map((p) => ({ path: p, type: "blob", size: 300 })) });
    if (u.includes("/readme")) return new Response("# Orders API", { status: 200 });
    const m = u.match(/\/contents\/([^?]+)/);
    if (m) return new Response(repoFiles[decodeURIComponent(m[1])] ?? "", { status: repoFiles[decodeURIComponent(m[1])] ? 200 : 404 });
    return new Response("", { status: 404 });
  });
  vi.stubGlobal("fetch", f);
  return f;
}
afterEach(() => { vi.unstubAllGlobals(); delete process.env.GEMINI_API_KEY; });

beforeAll(async () => {
  db = await freshDb();
  for (const [k, u] of Object.entries(U)) await addUser(db, u.id, `${k}@example.com`);
  org = (await as(U.owner).rpc("create_organization", { p_name: "Campus Cell", p_template: "campus" })).data;
  await db.query("insert into public.organization_members (organization_id, user_id, role, email) values ($1, $2, 'recruiter', 'r@example.com'), ($1, $3, 'viewer', 'v@example.com')", [org, U.recruiter.id, U.viewer.id]);
  process.env.EVALUATION_SIGNING_KEY = (await db.query<{ value: string }>("select value from private.app_secrets")).rows[0].value;
  const rubric = presetRubric("placement"); rubric.required = ["REST APIs", "SQL", "Authentication", "Testing"]; rubric.preferred = ["Docker"];
  vac = (await as(U.recruiter).rpc("create_vacancy", { p_org: org, p_title: "Placement drive: Backend", p_description: "", p_rubric: rubric })).data;
  const pdf = makePdf([column(["Asha Verma", "asha@example.com", "B.Tech Computer Science 2025", "Built a REST API with JWT authentication and PostgreSQL", "Skills: SQL, REST APIs, Testing", "github.com/asha-example/orders-api", "Software Engineer Intern, 6 months"])]);
  const [r] = await registerDocuments(as(U.recruiter), org, vac, [{ name: "asha.pdf", size: pdf.length, sha256: createHash("sha256").update(pdf).digest("hex") }]);
  await as(U.recruiter).storage.from("resumes").upload(r.path!, pdf, { contentType: "application/pdf" });
  docPath = r.path!;
  const out = await processDocument(as(U.recruiter), U.recruiter.id, org, r.docId!);
  app = out.applicationId!;
  cand = (await db.query<{ candidate_id: string }>("select candidate_id from public.applications where id = $1", [app])).rows[0].candidate_id;
}, 60_000);

describe("Phase 5: forensic verification feeds the evaluation", () => {
  it("before verification, project evidence waits for it and is never zero", async () => {
    const e = await latest(app);
    expect(e.criteria.find((c) => c.id === "project_evidence")).toMatchObject({ status: "pending", pending: "verification", points: null });
  });
  it("an unavailable repository is recorded honestly and is not a negative signal", async () => {
    mockNetwork({ repoMissing: true });
    const r = await verifyRepository(as(U.recruiter), U.recruiter.id, org, app, "https://github.com/asha-example/orders-api");
    expect(r).toMatchObject({ status: "unavailable" });
    await evaluateApplication(as(U.recruiter), U.recruiter.id, app);
    expect((await latest(app)).criteria.find((c) => c.id === "project_evidence")!.points).toBeNull();
  });
  it("a completed, commit-pinned report with cited findings makes project evidence scoreable", async () => {
    mockNetwork();
    const r = await verifyRepository(as(U.recruiter), U.recruiter.id, org, app, "https://github.com/asha-example/orders-api");
    expect(r.status).toBe("completed");
    const rep = (await db.query<{ commit_sha: string; findings: { status: string; files: string[] }[]; context: Record<string, unknown> }>("select commit_sha, findings, context from public.repository_verifications where status = 'completed'")).rows[0];
    expect(rep.commit_sha).toBe(HEAD);
    expect(rep.findings.some((f) => f.status === "Supported" && f.files.includes("src/server.js"))).toBe(true);
    expect(Object.keys(rep.context)).not.toContain("aiIndicators");
    await evaluateApplication(as(U.recruiter), U.recruiter.id, app);
    const e = await latest(app);
    expect(e.criteria.find((c) => c.id === "project_evidence")).toMatchObject({ status: "scored" });
    expect(e.requirements.find((m) => m.skill === "REST APIs")!.status).toBe("evidenced_in_code");
  });
  it("only repositories listed for the candidate can be inspected, and viewers cannot run it", async () => {
    mockNetwork();
    expect(await verifyRepository(as(U.recruiter), U.recruiter.id, org, app, "https://github.com/someone-else/other")).toMatchObject({ status: "failed" });
    await expect(verifyRepository(as(U.viewer), U.viewer.id, org, app, "https://github.com/asha-example/orders-api")).rejects.toThrow(/permission denied/);
  });
});

describe("Phase 6: AI notes are minimised, validated and stored as unverified", () => {
  it("are skipped cleanly without a key", async () => {
    expect(await generateInsight(as(U.recruiter), U.recruiter.id, org, app)).toMatchObject({ ok: false });
  });
  it("send no contact details, drop unsupported content and never change the score", async () => {
    process.env.GEMINI_API_KEY = "k";
    let body = "";
    const reply = { summary: "Skills are stated and the orders API is verified in code; practical assessment is pending.", strengths: [], experience: [], verify: [], missing: [], requirements: [
      { skill: "SQL", assessment: "stated", quote: "Skills: SQL, REST APIs, Testing", note: "" },
      { skill: "Docker", assessment: "evidenced", quote: "Deployed with Kubernetes", note: "" }],
      claims: [{ claim: "Built a REST API with JWT authentication and PostgreSQL", kind: "technical", checkable: true }],
      questions: [{ q: "How is the JWT verified on each request in your server?", anchor: "src/server.js" }, { q: "Describe your Kafka cluster setup in detail?", anchor: "infra/kafka.yml" }] };
    const f = mockNetwork({ gemini: () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(reply) }] } }] }), { status: 200 }) });
    f.mockImplementationOnce(async (input: string | URL, init?: RequestInit) => { body = String(init?.body); return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(reply) }] } }] }), { status: 200 }); });
    const before = await latest(app);
    const r = await generateInsight(as(U.recruiter), U.recruiter.id, org, app);
    expect(r.ok).toBe(true);
    expect(body).toContain("untrusted_document");
    expect(body).not.toMatch(/asha@example\.com|Asha|Verma|github\.com/i);
    const ins = (await db.query<{ output: { requirements: { skill: string; assessment: string; quote: string | null }[]; questions: { anchor: string }[] }; validation: Record<string, number> }>("select output, validation from public.ai_insights")).rows[0];
    expect(ins.output.requirements.find((x) => x.skill === "Docker")).toMatchObject({ quote: null, assessment: "related" });
    expect(ins.output.questions.map((q) => q.anchor)).toEqual(["src/server.js"]);
    expect(ins.validation).toMatchObject({ quotes: 1, questions: 1 });
    expect(await latest(app)).toEqual(before);
  });
  it("respect the organization's daily quota", async () => {
    process.env.GEMINI_API_KEY = "k";
    const f = mockNetwork({ gemini: () => new Response("", { status: 500 }) });
    await db.query("update private.ai_usage set calls = 200 where organization_id = $1", [org]);
    expect(await generateInsight(as(U.recruiter), U.recruiter.id, org, app, { force: true })).toMatchObject({ ok: false });
    expect(f.mock.calls.some((c) => String(c[0]).includes("generativelanguage"))).toBe(false);
  });
});

describe("Phase 7: search, audit and secure deletion", () => {
  it("searches by name, status and vacancy with pagination, inside the organization only", async () => {
    expect((await searchCandidates(as(U.viewer), org, { q: "asha" })).total).toBe(1);
    expect((await searchCandidates(as(U.viewer), org, { q: "nobody" })).total).toBe(0);
    expect((await searchCandidates(as(U.viewer), org, { status: "new", vacancyId: vac })).rows[0].applications[0].vacancy).toBe("Placement drive: Backend");
    expect((await searchCandidates(as(U.viewer), org, { q: "a,full_name.ilike.*" })).total).toBe(0); // filter syntax is stripped, not interpreted
  });
  it("deletion removes the file first, then every derived record; recruiters cannot delete", async () => {
    await expect(deleteCandidate(as(U.recruiter), org, cand)).rejects.toThrow(/could not be deleted/);
    expect(files.has(docPath)).toBe(true);
    const r = await deleteCandidate(as(U.owner), org, cand);
    expect(r.files).toBe(1);
    expect(files.has(docPath)).toBe(false);
    for (const t of ["candidates", "candidate_documents", "applications", "evaluations", "repository_verifications", "ai_insights"])
      expect((await db.query<{ n: number }>(`select count(*)::int n from public.${t} where organization_id = $1`, [org])).rows[0].n, t).toBe(0);
    const audit = await db.query<{ entity: string; action: string; actor: string }>("select entity, action, actor from public.audit_events where organization_id = $1 and action = 'delete' and entity = 'candidates'", [org]);
    expect(audit.rows[0]).toMatchObject({ actor: U.owner.id });
  });
});

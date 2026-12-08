import { describe, it, expect, beforeAll } from "vitest";
import { createHash } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { freshDb, addUser } from "../db/harness";
import { fakeSupabase } from "./fake-supabase";
import { makePdf, column } from "../fixtures/pdf";
import { applyCorrection, evaluateApplication, processDocument, registerDocuments } from "@/lib/recruitment/service";
import { loadRanking } from "@/lib/recruitment/queries";
import { parseJD, presetRubric } from "@/lib/rubrics";
import type { StoredEvaluation } from "@/lib/recruitment/service";

/**
 * Milestone 2 acceptance workflow, end to end through the real server code (service + queries) and the
 * real database rules (migrations on PGlite, every statement as the signed-in user under RLS).
 * Not covered here: the browser UI and Supabase's own HTTP services (see docs/PROJECT_STATE.md).
 */
const U = {
  owner: { id: "10000000-0000-4000-8000-000000000001" },
  recruiter: { id: "10000000-0000-4000-8000-000000000002" },
  reviewer: { id: "10000000-0000-4000-8000-000000000003" },
  viewer: { id: "10000000-0000-4000-8000-000000000004" },
  ownerB: { id: "20000000-0000-4000-8000-000000000001" },
};
let db: PGlite;
const files = new Map<string, Uint8Array>();
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const as = (u: { id: string }) => fakeSupabase(db, u, files) as any;
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
let org = "", orgB = "", vac = "", rv1 = "";
const docs: Record<string, { id: string; path: string; bytes: Uint8Array }> = {};

const PDF = {
  asha: makePdf([
    column(["Asha Verma", "asha@example.com  +91 98765 43210", "B.Tech Computer Science, Example Institute of Technology, 2022"]),
    column(["Experience", "Software Engineer, 2 years building React and Node.js services", "Skills: SQL, REST APIs, Testing, Docker", "github.com/asha-example/orders-api"]),
  ]),
  ravi: makePdf([column(["Ravi Kumar", "ravi.k@example.com", "Skills: React, SQL", "Diploma in Computer Applications"]), []]),
  scanned: makePdf([[], []]),
  ashaAgain: makePdf([column(["Asha Verma", "ASHA@example.com", "Updated resume: React, Node.js, SQL, Testing, REST APIs"])]),
  corrupt: new TextEncoder().encode("%PDF-1.4\nthis is not really a pdf"),
  locked: makePdf([column(["Locked Person", "locked@example.com"])], { encrypted: true }),
};

async function upload(who: { id: string }, key: keyof typeof PDF, opts: { skipUpload?: boolean; bytes?: Uint8Array } = {}) {
  const bytes = PDF[key];
  const [r] = await registerDocuments(as(who), org, vac, [{ name: `${key}.pdf`, size: bytes.length, sha256: sha(bytes) }]);
  if (!opts.skipUpload) {
    const up = await as(who).storage.from("resumes").upload(r.path!, opts.bytes ?? bytes, { contentType: "application/pdf", upsert: false });
    expect(up.error).toBeNull();
  }
  docs[key] = { id: r.docId!, path: r.path!, bytes };
  return r;
}
const latestEval = async (appId: string): Promise<StoredEvaluation> =>
  (await db.query<{ result: StoredEvaluation }>("select result from public.evaluations where application_id = $1 order by created_at desc limit 1", [appId])).rows[0].result;
const appOf = async (docId: string) => (await db.query<{ id: string }>("select id from public.applications where document_id = $1", [docId])).rows[0]?.id;

beforeAll(async () => {
  db = await freshDb();
  for (const [k, u] of Object.entries(U)) await addUser(db, u.id, `${k}@example.com`);
  org = (await as(U.owner).rpc("create_organization", { p_name: "Acme Hiring", p_template: "corporate" })).data;
  orgB = (await as(U.ownerB).rpc("create_organization", { p_name: "Other Co", p_template: "campus" })).data;
  for (const [u, r] of [[U.recruiter, "recruiter"], [U.reviewer, "reviewer"], [U.viewer, "viewer"]] as const)
    await db.query("insert into public.organization_members (organization_id, user_id, role, email) values ($1, $2, $3, $4)", [org, u.id, r, `${r}@example.com`]);
  // The server's signing key is the one generated inside the database by the migration.
  process.env.EVALUATION_SIGNING_KEY = (await db.query<{ value: string }>("select value from private.app_secrets where name = 'evaluation_signing_key'")).rows[0].value;
}, 60_000);

describe("Milestone 2 workflow", () => {
  it("3-4. a recruiter creates a vacancy with a valid 100-point rubric derived from the description", async () => {
    const description = "Backend Engineer\nRequirements: React, Node.js, SQL, REST APIs\nNice to have: Docker";
    const rubric = { ...parseJD(description, presetRubric("software")), title: "Backend Engineer" };
    const r = await as(U.recruiter).rpc("create_vacancy", { p_org: org, p_title: "Backend Engineer", p_description: description, p_rubric: rubric });
    expect(r.error).toBeNull();
    vac = r.data;
    rv1 = (await db.query<{ v: string }>("select current_rubric_version_id v from public.vacancies where id = $1", [vac])).rows[0].v;
    const stored = (await db.query<{ rubric: { required: string[]; preferred: string[] } }>("select rubric from public.rubric_versions where id = $1", [rv1])).rows[0].rubric;
    expect(stored.required).toEqual(expect.arrayContaining(["React", "Node.js", "SQL", "REST APIs"]));
    expect(stored.preferred).toContain("Docker");
  });

  it("5-6. bulk upload: each file is validated, stored privately, extracted, deduplicated and given a status", async () => {
    for (const k of Object.keys(PDF) as (keyof typeof PDF)[]) await upload(U.recruiter, k);
    const out: Record<string, Awaited<ReturnType<typeof processDocument>>> = {};
    for (const k of Object.keys(PDF)) out[k] = await processDocument(as(U.recruiter), U.recruiter.id, org, docs[k].id);
    expect(out.asha.status).toBe("parsed");
    expect(out.ravi.status).toBe("needs_review"); // page 2 has no text
    expect(out.scanned.status).toBe("needs_review"); // nothing readable: flagged, not failed, not penalised
    expect(out.ashaAgain).toMatchObject({ status: "duplicate" }); // same email, same vacancy
    expect(out.corrupt).toMatchObject({ status: "failed" });
    expect(out.locked.status).toBe("failed");
    expect(out.locked.message).toMatch(/password-protected/);
    // the same file again is recognised, not stored twice
    const [again] = await registerDocuments(as(U.recruiter), org, vac, [{ name: "copy.pdf", size: PDF.asha.length, sha256: sha(PDF.asha) }]);
    expect(again).toMatchObject({ existing: true, docId: docs.asha.id, status: "parsed" });
    // one candidate for Asha in this organization, with page-referenced extraction
    const c = await db.query<{ n: number }>("select count(*)::int n from public.candidates where organization_id = $1 and email_norm = 'asha@example.com'", [org]);
    expect(c.rows[0].n).toBe(1);
    const prof = (await db.query<{ profile: { email: { page: number }; skills: { name: string; page: number }[] } }>("select profile from public.candidates where email_norm = 'asha@example.com'")).rows[0].profile;
    expect(prof.email.page).toBe(1);
    expect(prof.skills.find((s) => s.name === "SQL")!.page).toBe(2);
    const diag = (await db.query<{ diagnostics: { code: string; page?: number }[] }>("select diagnostics from public.candidate_documents where id = $1", [docs.ravi.id])).rows[0].diagnostics;
    expect(diag).toContainEqual(expect.objectContaining({ code: "no_text", page: 2 }));
  });

  it("an upload that never arrived reopens its path; a file that differs from the registered one is refused", async () => {
    const r = await registerDocuments(as(U.recruiter), org, vac, [{ name: "late.pdf", size: 10, sha256: sha(new Uint8Array([1])) }]);
    expect((await processDocument(as(U.recruiter), U.recruiter.id, org, r[0].docId!)).status).toBe("awaiting_upload");
    const fake = makePdf([column(["Somebody Else", "else@example.com"])]);
    const up = await as(U.recruiter).storage.from("resumes").upload(r[0].path!, fake, { contentType: "application/pdf" });
    expect(up.error).toBeNull(); // path is open again
    const out = await processDocument(as(U.recruiter), U.recruiter.id, org, r[0].docId!);
    expect(out.status).toBe("failed");
    expect(out.message).toMatch(/does not match/);
  });

  it("processing the same document twice at once creates one application", async () => {
    const bytes = makePdf([column(["Meera Iyer", "meera@example.com", "Skills: React, SQL, Testing", "M.Tech Data Science"])]);
    const [r] = await registerDocuments(as(U.recruiter), org, vac, [{ name: "meera.pdf", size: bytes.length, sha256: sha(bytes) }]);
    await as(U.recruiter).storage.from("resumes").upload(r.path!, bytes, { contentType: "application/pdf" });
    const [a, b] = await Promise.all([processDocument(as(U.recruiter), U.recruiter.id, org, r.docId!), processDocument(as(U.recruiter), U.recruiter.id, org, r.docId!)]);
    expect([a.status, b.status].sort()).toEqual(["parsed", "processing"].sort());
    expect((await db.query<{ n: number }>("select count(*)::int n from public.applications where document_id = $1", [r.docId])).rows[0].n).toBe(1);
  });

  it("7-8. evaluations are explainable: page evidence, pending integrations, pending human criteria, no zeros for missing data", async () => {
    const e = await latestEval(await appOf(docs.asha.id));
    expect(e.rubricVersion).toBe(1);
    const crit = Object.fromEntries(e.criteria.map((c) => [c.id, c]));
    expect(crit.technical_skills.status).toBe("scored");
    expect(crit.technical_skills.evidence.some((x) => x.page === 2)).toBe(true);
    // A bare link without saying how the candidate was involved is not credited as their project (ATS-011): not assessable, never zero.
    expect(crit.project_evidence).toMatchObject({ status: "not_available", points: null });
    expect(crit.project_evidence.missing).toMatch(/relationship to the candidate/);
    expect(e.provisional).toBe(true);
    expect(e.missingCriteria).toContain(crit.practical.label);
    expect(crit.practical).toMatchObject({ status: "pending", pending: "human" });
    expect(e.coverage).toBe(50); // skills 25 + experience 15 + education 10
    expect(e.normalised).toBeGreaterThan(50);
    const scanned = await latestEval(await appOf(docs.scanned.id));
    expect(scanned).toMatchObject({ assessable: 0, normalised: null, awarded: 0 });
    expect(scanned.criteria.every((c) => c.points === null)).toBe(true);
  });

  it("9. the ranking compares only evaluations on the current rubric version and never ranks missing data as zero", async () => {
    const rows = await loadRanking(as(U.viewer), vac, rv1);
    const ranked = rows.filter((r) => r.current?.normalised !== null && r.current);
    expect(ranked.map((r) => r.name)).toContain("Asha Verma");
    const scanned = rows.find((r) => r.current?.assessable === 0)!;
    expect(rows.indexOf(scanned)).toBeGreaterThanOrEqual(ranked.length); // listed after every ranked candidate
  });

  it("human assessment: a reviewer scores a pending criterion; evaluation history grows only when inputs change", async () => {
    const app = await appOf(docs.asha.id);
    const ins = await as(U.reviewer).from("criterion_assessments").insert({ organization_id: org, vacancy_id: vac, application_id: app, rubric_version_id: rv1, criterion_id: "practical", points: 12, note: "Completed the take-home task with tests" });
    expect(ins.error).toBeNull();
    // The reviewer's own score refreshes the signed, database-validated assessment straight away.
    expect(await evaluateApplication(as(U.reviewer), U.reviewer.id, app)).toMatchObject({ created: true });
    const e = await latestEval(app);
    expect(e.criteria.find((c) => c.id === "practical")).toMatchObject({ status: "scored", points: 12 });
    expect(e.coverage).toBe(65);
    expect(await evaluateApplication(as(U.recruiter), U.recruiter.id, app)).toMatchObject({ created: false });
    expect((await db.query<{ n: number }>("select count(*)::int n from public.evaluations where application_id = $1", [app])).rows[0].n).toBe(2);
  });

  it("6. manual correction of a scanned resume makes it assessable, labelled as manual evidence", async () => {
    const app = await appOf(docs.scanned.id);
    const cand = (await db.query<{ candidate_id: string }>("select candidate_id from public.applications where id = $1", [app])).rows[0].candidate_id;
    const r = await applyCorrection(as(U.recruiter), U.recruiter.id, cand, { full_name: "Sana Sheikh", email: "sana@example.com", phone: "", skills: ["React", "SQL"], education: ["B.Sc Computer Science"], experience: ["Developer, 1 year"] });
    expect(r.error).toBeUndefined();
    const e = await latestEval(app);
    expect(e.normalised).not.toBeNull();
    expect(e.criteria.find((c) => c.id === "education")!.evidence[0]).toMatchObject({ source: "manual" });
    expect(e.requirements.find((m) => m.skill === "React")!.status).toBe("manual");
    // corrections are attributed; viewers cannot correct
    expect((await db.query<{ corrected_by: string }>("select corrected_by from public.candidates where id = $1", [cand])).rows[0].corrected_by).toBe(U.recruiter.id);
    expect(await applyCorrection(as(U.viewer), U.viewer.id, cand, { full_name: "X", email: "", phone: "", skills: [], education: [], experience: [] })).toEqual({ error: "You don't have permission to do that." });
    expect((await db.query<{ full_name: string }>("select full_name from public.candidates where id = $1", [cand])).rows[0].full_name).toBe("Sana Sheikh");
  });

  it("a new rubric version separates rankings until candidates are re-evaluated; old evaluations stay in history", async () => {
    const r2 = presetRubric("software"); r2.items = r2.items.map((i) => ({ ...i, max: i.id === "technical_skills" ? 35 : i.id === "experience" ? 5 : i.max }));
    r2.required = ["React", "SQL"];
    const rv2 = (await as(U.recruiter).rpc("create_rubric_version", { p_vacancy: vac, p_rubric: r2 })).data;
    const before = await loadRanking(as(U.recruiter), vac, rv2);
    expect(before.every((r) => r.current === null && r.olderVersionOnly)).toBe(true);
    const apps = (await db.query<{ id: string }>("select id from public.applications where vacancy_id = $1", [vac])).rows;
    for (const a of apps) await evaluateApplication(as(U.recruiter), U.recruiter.id, a.id);
    const after = await loadRanking(as(U.recruiter), vac, rv2);
    expect(after.filter((r) => r.current).length).toBe(apps.length);
    expect((await latestEval(await appOf(docs.asha.id))).rubricVersion).toBe(2);
    expect((await db.query<{ n: number }>("select count(distinct rubric_version_id)::int n from public.evaluations where vacancy_id = $1", [vac])).rows[0].n).toBe(2);
  });

  it("10. a person records the hiring decision with a reason; the previous status is kept", async () => {
    const app = await appOf(docs.asha.id);
    expect((await as(U.recruiter).from("hiring_decisions").insert({ organization_id: org, application_id: app, decision: "shortlisted", reason: "Strong skills evidence and task score" })).error).toBeNull();
    expect((await as(U.viewer).from("hiring_decisions").insert({ organization_id: org, application_id: app, decision: "rejected", reason: "viewer attempt" })).error?.message).toMatch(/row-level security|permission/);
    const d = await db.query<{ previous_status: string; decision: string; decided_by: string }>("select previous_status, decision, decided_by from public.hiring_decisions where application_id = $1", [app]);
    expect(d.rows).toEqual([{ previous_status: "new", decision: "shortlisted", decided_by: U.recruiter.id }]);
    expect((await db.query<{ status: string }>("select status from public.applications where id = $1", [app])).rows[0].status).toBe("shortlisted");
  });

  it("11-12. data persists for the same user on a new client (another device or a new session)", async () => {
    const first = await loadRanking(as(U.recruiter), vac, null);
    const second = await loadRanking(fakeSupabase(db, U.recruiter, new Map()) as never, vac, null);
    expect(second.map((r) => [r.applicationId, r.status])).toEqual(first.map((r) => [r.applicationId, r.status]));
  });

  it("unrelated organizations and unauthorized roles cannot reach the vacancy, its files or its processing", async () => {
    const other = as(U.ownerB);
    expect(await loadRanking(other, vac, rv1)).toEqual([]);
    expect((await other.storage.from("resumes").download(docs.asha.path)).error).not.toBeNull();
    expect((await other.storage.from("resumes").createSignedUrl(docs.asha.path, 60)).error).not.toBeNull();
    expect(await processDocument(other, U.ownerB.id, org, docs.asha.id)).toMatchObject({ status: "failed", message: "Document not found." });
    await expect(registerDocuments(other, org, vac, [{ name: "x.pdf", size: 10, sha256: "a".repeat(64) }])).rejects.toBeTruthy();
    expect((await other.from("candidates").select("id").eq("organization_id", org)).data).toEqual([]);
    expect(orgB).not.toBe(org);
    // a viewer of the same organization may read files but not add them
    expect((await as(U.viewer).storage.from("resumes").download(docs.asha.path)).error).toBeNull();
    await expect(registerDocuments(as(U.viewer), org, vac, [{ name: "x.pdf", size: 10, sha256: "b".repeat(64) }])).rejects.toBeTruthy();
    expect((await as(U.viewer).storage.from("resumes").upload(`${org}/${vac}/00000000-0000-4000-8000-000000000000.pdf`, PDF.asha, { contentType: "application/pdf" })).error).not.toBeNull();
  });
});

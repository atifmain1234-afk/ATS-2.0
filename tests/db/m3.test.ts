import { describe, it, expect, beforeAll } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { freshDb, addUser, as, denied } from "./harness";
import { signedEval, signedRecord } from "./signing";
import { presetRubric } from "@/lib/rubrics";
import { ROLES, can, type Role } from "@/lib/auth/permissions";

/** Milestone 3 schema: forensic reports, AI insights and quota, audit history, deletion, export logging. */
const U = {
  owner: { id: "30000000-0000-4000-8000-000000000001" }, admin: { id: "30000000-0000-4000-8000-000000000002" },
  recruiter: { id: "30000000-0000-4000-8000-000000000003" }, reviewer: { id: "30000000-0000-4000-8000-000000000004" },
  viewer: { id: "30000000-0000-4000-8000-000000000005" }, ownerB: { id: "40000000-0000-4000-8000-000000000001" },
};
const DENY = /row-level security|permission denied/i;
let db: PGlite;
let org = "", orgB = "", vac = "", cand = "", app = "", candB = "";
const SHA = "0123456789abcdef0123456789abcdef01234567";
const q = <T = Record<string, unknown>>(sql: string, p: unknown[] = []) => db.query<T>(sql, p);
const verification = (who: { id: string }, body: Record<string, unknown> = {}, o = {}) => signedRecord(db, who, "record_verification", "verification", {
  candidate_id: cand, repo_url: "https://github.com/asha-example/orders-api", status: "completed", commit_sha: SHA, engine_version: "t",
  findings: [{ claim: "Built a REST API", status: "Supported", files: ["src/routes.ts"], excerpts: [] }], evidenced_skills: ["REST APIs"], context: { commits: 12 }, ...body }, o);

beforeAll(async () => {
  db = await freshDb();
  for (const [k, u] of Object.entries(U)) await addUser(db, u.id, `${k}@example.com`);
  org = (await as<{ id: string }>(db, U.owner, "select public.create_organization('M3 Org', 'campus') as id")).rows[0].id;
  orgB = (await as<{ id: string }>(db, U.ownerB, "select public.create_organization('M3 Other', 'corporate') as id")).rows[0].id;
  for (const [u, r] of [[U.admin, "admin"], [U.recruiter, "recruiter"], [U.reviewer, "reviewer"], [U.viewer, "viewer"]] as const)
    await q("insert into public.organization_members (organization_id, user_id, role) values ($1, $2, $3)", [org, u.id, r]);
  vac = (await as<{ id: string }>(db, U.recruiter, "select public.create_vacancy($1, 'Drive', '', $2::jsonb) as id", [org, JSON.stringify(presetRubric("placement"))])).rows[0].id;
  cand = (await as<{ id: string }>(db, U.recruiter, "insert into public.candidates (organization_id, full_name, email) values ($1, 'Asha', 'asha@example.com') returning id", [org])).rows[0].id;
  app = (await as<{ id: string }>(db, U.recruiter, "insert into public.applications (organization_id, vacancy_id, candidate_id) values ($1, $2, $3) returning id", [org, vac, cand])).rows[0].id;
  candB = (await as<{ id: string }>(db, U.ownerB, "insert into public.candidates (organization_id, full_name) values ($1, 'Bela') returning id", [orgB])).rows[0].id;
}, 60_000);

describe("forensic reports", () => {
  it("are written only through the signed function, by uploader roles, and need commit-pinned, cited findings", async () => {
    expect(await denied(as(db, U.owner, "insert into public.repository_verifications (organization_id, candidate_id, repo_url, status, engine_version, nonce) values ($1, $2, 'https://github.com/a/b', 'completed', 't', gen_random_uuid())", [org, cand]))).toMatch(DENY);
    expect(await denied(verification(U.recruiter, {}, { key: "y".repeat(64) }))).toMatch(/signature is invalid/);
    expect(await denied(verification(U.reviewer))).toMatch(/permission denied/);
    expect(await denied(verification(U.ownerB))).toMatch(/permission denied/);
    expect(await denied(verification(U.recruiter, { commit_sha: null }))).toMatch(/check constraint/);
    expect(await denied(verification(U.recruiter, { repo_url: "https://evil.example/a/b" }))).toMatch(/check constraint/);
    expect(await denied(verification(U.recruiter, { findings: [{ claim: "Built X", status: "Supported", files: [] }] }))).toMatch(/not valid/);
    expect(await denied(verification(U.recruiter, { findings: [{ claim: "Built X", status: "Proven" }] }))).toMatch(/not valid/);
    expect(await denied(verification(U.recruiter, { status: "unavailable", commit_sha: null, findings: [], error: "Repository not found or private." }))).toBeNull();
    const r = await q<{ created_by: string; signed_rows: number }>("select created_by, count(*) over ()::int signed_rows from public.repository_verifications where candidate_id = $1", [cand]);
    expect(r.rows[0].created_by).toBe(U.recruiter.id);
  });
  it("project evidence can be scored only after a completed report exists", async () => {
    const scoreProject = (r: Record<string, unknown>) => {
      const c = (r.criteria as Record<string, unknown>[]).find((x) => x.id === "project_evidence")!;
      c.status = "scored"; c.points = 20; r.awarded = 20; r.assessable = 30; r.coverage = 30; r.normalised = 66.7;
    };
    expect(await denied(signedEval(db, U.recruiter, app, { mutate: scoreProject }))).toMatch(/not supported by stored evidence/);
    expect(await denied(verification(U.recruiter))).toBeNull();
    expect(await denied(signedEval(db, U.recruiter, app, { mutate: scoreProject }))).toBeNull();
  });
  it("are visible to members only", async () => {
    expect((await as(db, U.viewer, "select 1 from public.repository_verifications")).rows.length).toBeGreaterThan(0);
    expect((await as(db, U.ownerB, "select 1 from public.repository_verifications")).rows.length).toBe(0);
  });
});

describe("AI insights and quota", () => {
  it("insights are signed, attributed and readable only inside the organization", async () => {
    const body = { application_id: app, insight_kind: "assessment", model: "gemini-test", output: { summary: "x" }, validation: { dropped: 0 } };
    expect(await denied(as(db, U.recruiter, "insert into public.ai_insights (organization_id, application_id, kind, model, output, nonce) values ($1, $2, 'assessment', 'm', '{}', gen_random_uuid())", [org, app]))).toMatch(DENY);
    expect(await denied(signedRecord(db, U.viewer, "record_ai_insight", "ai_insight", body))).toMatch(/permission denied/);
    expect(await denied(signedRecord(db, U.recruiter, "record_ai_insight", "verification", body))).toMatch(/Unsupported payload/);
    expect(await denied(signedRecord(db, U.recruiter, "record_ai_insight", "ai_insight", body))).toBeNull();
    expect((await as(db, U.ownerB, "select 1 from public.ai_insights")).rows.length).toBe(0);
  });
  it("the daily quota is per organization, shared, and capped", async () => {
    const take = (who: { id: string }, o = org) => as<{ ok: boolean }>(db, who, "select public.take_ai_quota($1) as ok", [o]);
    expect((await take(U.recruiter)).rows[0].ok).toBe(true);
    expect(await denied(take(U.viewer))).toMatch(/permission denied/);
    expect(await denied(take(U.recruiter, orgB))).toMatch(/permission denied/);
    await q("update private.ai_usage set calls = 200 where organization_id = $1", [org]);
    const g = async () => (await q<{ calls: number }>("select calls from private.ai_usage_global where day = current_date")).rows[0].calls;
    const before = await g();
    expect((await take(U.recruiter)).rows[0].ok).toBe(false);
    expect(await g()).toBe(before); // a refused organization call does not consume the global allowance
    expect((await take(U.ownerB, orgB)).rows[0].ok).toBe(true);
    expect(await g()).toBe(before + 1);
    await q("update private.ai_usage_global set calls = 500 where day = current_date");
    expect((await take(U.ownerB, orgB)).rows[0].ok).toBe(false); // global cap applies to every organization
    await q("update private.ai_usage_global set calls = 2 where day = current_date");
  });
});

describe("audit history", () => {
  it("records actions with the actor, without candidate personal data, visible to owners and admins only", async () => {
    await as(db, U.reviewer, "insert into public.hiring_decisions (organization_id, application_id, decision, reason) values ($1, $2, 'shortlisted', 'Strong evidence')", [org, app]);
    const ev = await as<{ actor: string; entity: string; action: string; detail: Record<string, unknown> }>(db, U.admin, "select actor, entity, action, detail from public.audit_events where organization_id = $1 order by id", [org]);
    const entities = ev.rows.map((r) => r.entity);
    for (const e of ["vacancies", "rubric_versions", "candidates", "applications", "repository_verifications", "hiring_decisions", "evaluations", "ai_insights"]) expect(entities, e).toContain(e);
    const dec = ev.rows.find((r) => r.entity === "hiring_decisions")!;
    expect(dec).toMatchObject({ actor: U.reviewer.id, action: "insert", detail: { from: "new", to: "shortlisted" } });
    expect(JSON.stringify(ev.rows)).not.toMatch(/asha@example\.com|Strong evidence/);
    for (const u of [U.recruiter, U.reviewer, U.viewer, U.ownerB]) expect((await as(db, u, "select 1 from public.audit_events where organization_id = $1", [org])).rows.length, u.id).toBe(0);
    expect(await denied(as(db, U.owner, "delete from public.audit_events"))).toMatch(DENY);
    expect(await denied(as(db, U.owner, "insert into public.audit_events (organization_id, action, entity) values ($1, 'x', 'y')", [org]))).toMatch(DENY);
  });
  it("exports are logged and need export rights for a vacancy of the organization", async () => {
    expect(await denied(as(db, U.recruiter, "select public.log_export($1, $2, 'csv')", [org, vac]))).toBeNull();
    expect(await denied(as(db, U.reviewer, "select public.log_export($1, $2, 'csv')", [org, vac]))).toMatch(/permission denied/);
    expect(await denied(as(db, U.ownerB, "select public.log_export($1, $2, 'csv')", [orgB, vac]))).toMatch(/Unknown export/);
    expect((await q<{ n: number }>("select count(*)::int n from public.audit_events where action = 'export' and organization_id = $1", [org])).rows[0].n).toBe(1);
  });
});

describe("secure deletion", () => {
  it("only owners and admins delete candidates; everything derived from them goes too; other organizations are untouched", async () => {
    for (const u of [U.recruiter, U.reviewer, U.viewer, U.ownerB]) expect((await as(db, u, "delete from public.candidates where id = $1", [cand])).affectedRows, u.id).toBe(0);
    expect((await as(db, U.admin, "delete from public.candidates where id = $1", [cand])).affectedRows).toBe(1);
    for (const t of ["applications", "evaluations", "hiring_decisions", "repository_verifications", "ai_insights", "criterion_assessments"])
      expect((await q<{ n: number }>(`select count(*)::int n from public.${t} where organization_id = $1`, [org])).rows[0].n, t).toBe(0);
    expect((await q<{ n: number }>("select count(*)::int n from public.candidates where id = $1", [candB])).rows[0].n).toBe(1);
    const del = await q<{ actor: string }>("select actor from public.audit_events where entity = 'candidates' and action = 'delete'");
    expect(del.rows[0].actor).toBe(U.admin.id);
  });
  it("matrix parity for candidates.delete and audit.view", async () => {
    const actor = { id: "30000000-0000-4000-8000-0000000000aa" };
    await addUser(db, actor.id, "actor@example.com");
    const mismatches: string[] = [];
    for (const role of ROLES as readonly Role[]) {
      await q("delete from public.organization_members where user_id = $1", [actor.id]);
      await q("insert into public.organization_members (organization_id, user_id, role) values ($1, $2, $3)", [org, actor.id, role]);
      const c = (await as<{ id: string }>(db, U.owner, "insert into public.candidates (organization_id, full_name) values ($1, 'Temp') returning id", [org])).rows[0].id;
      const del = (await as(db, actor, "delete from public.candidates where id = $1", [c], false)).affectedRows === 1;
      if (del !== can(role, "candidates.delete")) mismatches.push(`${role} delete=${del}`);
      const audit = (await as(db, actor, "select 1 from public.audit_events where organization_id = $1 limit 1", [org])).rows.length === 1;
      if (audit !== can(role, "audit.view")) mismatches.push(`${role} audit=${audit}`);
    }
    expect(mismatches).toEqual([]);
  });
  it("deleting an organization removes its audit history too, without errors", async () => {
    await as(db, U.ownerB, "delete from public.organizations where id = $1", [orgB]);
    expect((await q<{ n: number }>("select count(*)::int n from public.audit_events where organization_id = $1", [orgB])).rows[0].n).toBe(0);
    expect((await q<{ n: number }>("select count(*)::int n from public.audit_events where organization_id = $1", [org])).rows[0].n).toBeGreaterThan(0);
  });
});

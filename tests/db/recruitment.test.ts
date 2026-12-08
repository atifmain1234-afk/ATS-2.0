import { describe, it, expect, beforeAll } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { freshDb, addUser, as, denied } from "./harness";
import { signedEval } from "./signing";
import { presetRubric } from "@/lib/rubrics";
import { ROLES, can, type Action, type Role } from "@/lib/auth/permissions";

/** Milestone 2 schema: recruitment data, private storage, history tables and tenant isolation. */
const U = {
  ownerA: { id: "e0000000-0000-4000-8000-000000000001" },
  adminA: { id: "e0000000-0000-4000-8000-000000000002" },
  recruiterA: { id: "e0000000-0000-4000-8000-000000000003" },
  reviewerA: { id: "e0000000-0000-4000-8000-000000000004" },
  viewerA: { id: "e0000000-0000-4000-8000-000000000005" },
  ownerB: { id: "f0000000-0000-4000-8000-000000000001" },
  outsider: { id: "f0000000-0000-4000-8000-000000000009" },
};
const RUBRIC = JSON.stringify(presetRubric("software"));
const DENY = /row-level security|permission denied/i;

let db: PGlite;
let orgA = "", orgB = "", vacA = "", vacB = "", rvA = "", rvB = "", candA = "", candB = "", appA = "", appB = "";

const q = <T = Record<string, unknown>>(sql: string, p: unknown[] = []) => db.query<T>(sql, p);
const one = async (who: { id: string }, sql: string, p: unknown[] = []) => (await as<{ id: string }>(db, who, sql, p)).rows[0]?.id;
const rows = async (who: { id: string } | "anon", sql: string, p: unknown[] = []) => (await as(db, who, sql, p)).rows.length;
const docPath = (org: string, vac: string, id: string) => `${org}/${vac}/${id}.pdf`;
const H = (c: string) => c.repeat(64);

async function registerDoc(who: { id: string }, org: string, vac: string, sha: string) {
  const id = crypto.randomUUID();
  await as(db, who, "insert into public.candidate_documents (id, organization_id, vacancy_id, storage_path, file_name, size_bytes, sha256) values ($1, $2, $3, $4, 'cv.pdf', 1000, $5)", [id, org, vac, docPath(org, vac, id), sha]);
  return id;
}
/** Direct writes are revoked; computed results go through the signed function. */
const evaluation = (who: { id: string }, app: string, opts: Parameters<typeof signedEval>[3] = {}) => signedEval(db, who, app, opts);
const directInsert = (who: { id: string }, app: string, vac: string, rv: string, org = orgA) =>
  as(db, who, "insert into public.evaluations (organization_id, vacancy_id, application_id, rubric_version_id, engine_version, result, awarded, assessable, normalised, coverage) values ($1, $2, $3, $4, 'forged', '{}', 60, 60, 100, 60)", [org, vac, app, rv]);

beforeAll(async () => {
  db = await freshDb();
  for (const [k, u] of Object.entries(U)) await addUser(db, u.id, `${k.toLowerCase()}@example.com`);
  orgA = (await one(U.ownerA, "select public.create_organization('Org A', 'corporate') as id"))!;
  orgB = (await one(U.ownerB, "select public.create_organization('Org B', 'campus') as id"))!;
  for (const [u, r] of [[U.adminA, "admin"], [U.recruiterA, "recruiter"], [U.reviewerA, "reviewer"], [U.viewerA, "viewer"]] as const)
    await q("insert into public.organization_members (organization_id, user_id, role) values ($1, $2, $3)", [orgA, u.id, r]);
  vacA = (await one(U.recruiterA, "select public.create_vacancy($1, 'Backend Engineer', 'JD', $2::jsonb) as id", [orgA, RUBRIC]))!;
  vacB = (await one(U.ownerB, "select public.create_vacancy($1, 'Placement Drive', '', $2::jsonb) as id", [orgB, RUBRIC]))!;
  rvA = (await q<{ v: string }>("select current_rubric_version_id v from public.vacancies where id = $1", [vacA])).rows[0].v;
  rvB = (await q<{ v: string }>("select current_rubric_version_id v from public.vacancies where id = $1", [vacB])).rows[0].v;
  candA = (await one(U.recruiterA, "insert into public.candidates (organization_id, full_name, email) values ($1, 'Asha', 'Asha@Example.com') returning id", [orgA]))!;
  candB = (await one(U.ownerB, "insert into public.candidates (organization_id, full_name, email) values ($1, 'Bela', 'bela@example.com') returning id", [orgB]))!;
  appA = (await one(U.recruiterA, "insert into public.applications (organization_id, vacancy_id, candidate_id) values ($1, $2, $3) returning id", [orgA, vacA, candA]))!;
  appB = (await one(U.ownerB, "insert into public.applications (organization_id, vacancy_id, candidate_id) values ($1, $2, $3) returning id", [orgB, vacB, candB]))!;
}, 60_000);

describe("vacancies and immutable rubric versions", () => {
  it("create_vacancy stores version 1 as the current rubric", async () => {
    const r = await q<{ version: number; rubric: { items: unknown[] } }>("select version, rubric from public.rubric_versions where id = $1", [rvA]);
    expect(r.rows[0].version).toBe(1);
    expect(r.rows[0].rubric.items).toHaveLength(6);
  });
  it("a new version increments and becomes current; old versions are kept", async () => {
    const r2 = presetRubric("software"); r2.items[0].max = 30; r2.items[2].max = 10;
    const id = await one(U.recruiterA, "select public.create_rubric_version($1, $2::jsonb) as id", [vacA, JSON.stringify(r2)]);
    const v = await q<{ version: number }>("select version from public.rubric_versions where vacancy_id = $1 order by version", [vacA]);
    expect(v.rows.map((x) => x.version)).toEqual([1, 2]);
    expect((await q<{ c: string }>("select current_rubric_version_id c from public.vacancies where id = $1", [vacA])).rows[0].c).toBe(id);
  });
  it("the database refuses invalid rubrics (weights not 100, unknown automatic criterion)", async () => {
    const bad = presetRubric("software"); bad.items[0].max = 99;
    expect(await denied(as(db, U.recruiterA, "select public.create_rubric_version($1, $2::jsonb)", [vacA, JSON.stringify(bad)]))).toMatch(/not valid/);
    const fake = presetRubric("software"); fake.items[4] = { id: "vibes", label: "Vibes", max: 15, assess: "auto" };
    expect(await denied(as(db, U.recruiterA, "select public.create_rubric_version($1, $2::jsonb)", [vacA, JSON.stringify(fake)]))).toMatch(/not valid/);
  });
  it("rubric versions cannot be edited or deleted by anyone", async () => {
    expect(await denied(as(db, U.ownerA, "update public.rubric_versions set version = 9 where id = $1", [rvA]))).toMatch(DENY);
    expect(await denied(as(db, U.ownerA, "delete from public.rubric_versions where id = $1", [rvA]))).toMatch(DENY);
  });
  it("reviewers, viewers and outsiders cannot create or change vacancies", async () => {
    for (const u of [U.reviewerA, U.viewerA, U.outsider])
      expect(await denied(as(db, u, "select public.create_vacancy($1, 'X role', '', $2::jsonb)", [orgA, RUBRIC]))).toMatch(DENY);
    expect((await as(db, U.viewerA, "update public.vacancies set title = 'Hacked' where id = $1", [vacA])).affectedRows).toBe(0);
    expect(await denied(as(db, U.reviewerA, "select public.create_rubric_version($1, $2::jsonb)", [vacA, RUBRIC]))).toMatch(/not found|row-level|permission/i);
  });
  it("the current-rubric pointer cannot point at another vacancy's version", async () => {
    expect(await denied(as(db, U.recruiterA, "update public.vacancies set current_rubric_version_id = $1 where id = $2", [rvB, vacA]))).toMatch(/foreign key/);
  });
});

describe("tenant isolation for every recruitment table", () => {
  const TABLES = ["vacancies", "rubric_versions", "candidates", "candidate_documents", "applications", "evaluations", "criterion_assessments", "hiring_decisions"];
  it("members of Org A see none of Org B's rows, outsiders and anon see nothing", async () => {
    await registerDoc(U.ownerB, orgB, vacB, H("b"));
    await evaluation(U.ownerB, appB);
    for (const t of TABLES) {
      for (const u of [U.ownerA, U.recruiterA, U.viewerA]) expect(await rows(u, `select 1 from public.${t} where organization_id = $1`, [orgB]), `${t}`).toBe(0);
      expect(await rows(U.outsider, `select 1 from public.${t}`), t).toBe(0);
      expect(await denied(as(db, "anon", `select 1 from public.${t}`)), t).toMatch(DENY);
    }
  });
  it("Org A staff cannot write into Org B", async () => {
    expect(await denied(as(db, U.ownerA, "select public.create_vacancy($1, 'Inject', '', $2::jsonb)", [orgB, RUBRIC]))).toMatch(DENY);
    expect(await denied(as(db, U.ownerA, "insert into public.candidates (organization_id, full_name) values ($1, 'X')", [orgB]))).toMatch(DENY);
    expect(await denied(as(db, U.ownerA, "insert into public.hiring_decisions (organization_id, application_id, decision, reason) values ($1, $2, 'rejected', 'cross org')", [orgB, appB]))).toMatch(DENY);
    expect((await as(db, U.ownerA, "update public.candidates set full_name = 'X' where id = $1", [candB])).affectedRows).toBe(0);
  });
  it("composite keys stop linking Org A rows to Org B parents, even for an owner of both sides' ids", async () => {
    // A's recruiter tries to file B's candidate under A's vacancy, and to evaluate against B's rubric.
    expect(await denied(as(db, U.recruiterA, "insert into public.applications (organization_id, vacancy_id, candidate_id) values ($1, $2, $3)", [orgA, vacA, candB]))).toMatch(/foreign key/);
    expect(await denied(evaluation(U.recruiterA, appA, { rubricVersionId: rvB }))).toMatch(/does not belong to this vacancy/);
    expect(await denied(evaluation(U.recruiterA, appB))).toMatch(/permission denied/);
  });
});

describe("candidates and documents", () => {
  it("one candidate per email within an organization (case-insensitive); other organizations are separate", async () => {
    expect(await denied(as(db, U.recruiterA, "insert into public.candidates (organization_id, full_name, email) values ($1, 'Dup', 'asha@example.COM')", [orgA]))).toMatch(/duplicate key/);
    expect(await denied(as(db, U.ownerB, "insert into public.candidates (organization_id, full_name, email) values ($1, 'Asha in B', 'asha@example.com')", [orgB]))).toBeNull();
  });
  it("a candidate applies to a vacancy once", async () => {
    expect(await denied(as(db, U.recruiterA, "insert into public.applications (organization_id, vacancy_id, candidate_id) values ($1, $2, $3)", [orgA, vacA, candA]))).toMatch(/duplicate key/);
  });
  it("the storage path is fixed to <org>/<vacancy>/<document>.pdf and a file is stored once per vacancy", async () => {
    const id = crypto.randomUUID();
    expect(await denied(as(db, U.recruiterA, "insert into public.candidate_documents (id, organization_id, vacancy_id, storage_path, file_name, size_bytes, sha256) values ($1, $2, $3, $4, 'cv.pdf', 10, $5)", [id, orgA, vacA, `${orgB}/${vacA}/${id}.pdf`, H("c")]))).toMatch(/check constraint/);
    await registerDoc(U.recruiterA, orgA, vacA, H("d"));
    expect(await denied(registerDoc(U.recruiterA, orgA, vacA, H("d")))).toMatch(/duplicate key/);
    expect(await denied(as(db, U.recruiterA, "insert into public.candidate_documents (id, organization_id, vacancy_id, storage_path, file_name, size_bytes, sha256) values ($1, $2, $3, $4, 'big.pdf', 6000000, $5)", [id, orgA, vacA, docPath(orgA, vacA, id), H("e")]))).toMatch(/check constraint/);
  });
  it("viewers and reviewers cannot upload or correct candidates", async () => {
    for (const u of [U.viewerA, U.reviewerA]) {
      expect(await denied(registerDoc(u, orgA, vacA, H("f")))).toMatch(DENY);
      expect((await as(db, u, "update public.candidates set full_name = 'Changed' where id = $1", [candA])).affectedRows).toBe(0);
    }
  });
  it("corrections are attributed to the person who made them", async () => {
    expect(await denied(as(db, U.recruiterA, "update public.candidates set full_name = 'Asha V', corrected_by = $1, corrected_at = now() where id = $2", [U.ownerA.id, candA]))).toMatch(DENY);
    expect((await as(db, U.recruiterA, "update public.candidates set full_name = 'Asha V', corrected_by = $1, corrected_at = now() where id = $2", [U.recruiterA.id, candA])).affectedRows).toBe(1);
  });
});

describe("private resume storage", () => {
  it("the bucket is private with size and type limits", async () => {
    const b = await q<{ public: boolean; file_size_limit: number; allowed_mime_types: string[] }>("select public, file_size_limit, allowed_mime_types from storage.buckets where id = 'resumes'");
    expect(b.rows[0]).toMatchObject({ public: false, file_size_limit: 5242880, allowed_mime_types: ["application/pdf"] });
  });
  it("uploads are accepted only at the exact path of a registered document awaiting its file", async () => {
    const id = await registerDoc(U.recruiterA, orgA, vacA, H("1"));
    const put = (who: { id: string } | "anon", name: string) => as(db, who, "insert into storage.objects (bucket_id, name) values ('resumes', $1)", [name]);
    expect(await denied(put(U.recruiterA, `${orgA}/${vacA}/${crypto.randomUUID()}.pdf`))).toMatch(DENY); // unregistered path
    expect(await denied(put(U.viewerA, docPath(orgA, vacA, id)))).toMatch(DENY);
    expect(await denied(put(U.ownerB, docPath(orgA, vacA, id)))).toMatch(DENY);
    expect(await denied(put("anon", docPath(orgA, vacA, id)))).toMatch(DENY);
    expect(await denied(put(U.recruiterA, docPath(orgA, vacA, id)))).toBeNull();
    // once processing starts, the path is closed
    await as(db, U.recruiterA, "update public.candidate_documents set status = 'processing' where id = $1", [id]);
    await q("delete from storage.objects where name = $1", [docPath(orgA, vacA, id)]);
    expect(await denied(put(U.recruiterA, docPath(orgA, vacA, id)))).toMatch(DENY);
  });
  it("only members of the owning organization can read a file", async () => {
    const id = await registerDoc(U.recruiterA, orgA, vacA, H("2"));
    await as(db, U.recruiterA, "insert into storage.objects (bucket_id, name) values ('resumes', $1)", [docPath(orgA, vacA, id)]);
    const read = (who: { id: string } | "anon") => rows(who, "select 1 from storage.objects where name = $1", [docPath(orgA, vacA, id)]);
    expect(await read(U.viewerA)).toBe(1);
    expect(await read(U.ownerB)).toBe(0);
    expect(await read(U.outsider)).toBe(0);
    expect(await denied(read("anon"))).toBeNull();
    expect(await read("anon")).toBe(0);
    expect((await as(db, U.recruiterA, "update storage.objects set name = name || 'x' where name = $1", [docPath(orgA, vacA, id)])).affectedRows).toBe(0);
    // Deletion (Milestone 3): recruiters and other organizations cannot remove files; owners and admins can.
    expect((await as(db, U.recruiterA, "delete from storage.objects where name = $1", [docPath(orgA, vacA, id)])).affectedRows).toBe(0);
    expect((await as(db, U.ownerB, "delete from storage.objects where name = $1", [docPath(orgA, vacA, id)])).affectedRows).toBe(0);
    expect((await as(db, U.adminA, "delete from storage.objects where name = $1", [docPath(orgA, vacA, id)])).affectedRows).toBe(1);
  });
});

describe("evaluations, human assessments and decisions", () => {
  it("computed results cannot be written directly by any role, only through the signed function", async () => {
    for (const u of [U.ownerA, U.adminA, U.recruiterA, U.reviewerA, U.viewerA]) expect(await denied(directInsert(u, appA, vacA, rvA)), u.id).toMatch(DENY);
    expect(await denied(evaluation(U.recruiterA, appA))).toBeNull();
    const row = await q<{ signed: boolean; created_by: string; nonce: string | null }>("select signed, created_by, nonce from public.evaluations where application_id = $1 order by created_at desc limit 1", [appA]);
    expect(row.rows[0]).toMatchObject({ signed: true, created_by: U.recruiterA.id });
    expect(row.rows[0].nonce).not.toBeNull();
    expect(await denied(as(db, U.ownerA, "update public.evaluations set awarded = 1 where application_id = $1", [appA]))).toMatch(DENY);
    expect(await denied(as(db, U.ownerA, "delete from public.evaluations where application_id = $1", [appA]))).toMatch(DENY);
  });
  it("forged, tampered, replayed, expired, misattributed or stale payloads are rejected", async () => {
    expect(await denied(evaluation(U.recruiterA, appA, { key: "x".repeat(64) }))).toMatch(/signature is invalid/);
    expect(await denied(evaluation(U.recruiterA, appA, { tamperPayload: (p) => p.replace('"engine_version":"test"', '"engine_version":"evil"') }))).toMatch(/signature is invalid/);
    expect(await denied(evaluation(U.recruiterA, appA, { actor: U.ownerA.id }))).toMatch(/signed for another user/);
    expect(await denied(evaluation(U.recruiterA, appA, { issuedAt: Date.now() - 11 * 60_000 }))).toMatch(/expired/);
    const nonce = crypto.randomUUID();
    expect(await denied(evaluation(U.recruiterA, appA, { nonce }))).toBeNull();
    expect(await denied(evaluation(U.recruiterA, appA, { nonce }))).toMatch(/duplicate key/);
    expect(await denied(evaluation(U.viewerA, appA))).toMatch(/permission denied/);
    expect(await denied(evaluation(U.recruiterA, appA, { rubricVersionId: rvA }))).toMatch(/current rubric version/); // vacA is on v2 now
  });
  it("even a validly signed result must match the rubric, the reviewer scores and its own totals", async () => {
    type R = Record<string, unknown> & { criteria: Record<string, unknown>[] };
    const bad = async (m: (r: R) => void) => denied(evaluation(U.recruiterA, appA, { mutate: (r) => m(r as R) }));
    expect(await bad((r) => { r.awarded = 50; })).toMatch(/totals are inconsistent/);
    expect(await bad((r) => { r.criteria[0] = { ...r.criteria[0], status: "scored", points: 999 }; r.awarded = 999; })).toMatch(/out of range/);
    expect(await bad((r) => { r.criteria.pop(); })).toMatch(/does not match the rubric/);
    expect(await bad((r) => { r.criteria[0] = { ...r.criteria[0], id: "other" }; })).toMatch(/does not match the rubric/);
    expect(await bad((r) => { const c = r.criteria.find((x) => x.id === "practical")!; c.status = "scored"; c.points = 10; r.awarded = 10; r.assessable = 15; r.coverage = 15; r.normalised = 66.7; })).toMatch(/no reviewer score/);
    expect(await bad((r) => { const c = r.criteria.find((x) => x.id === "project_evidence")!; c.status = "scored"; c.points = 20; r.awarded = 20; r.assessable = 25; r.coverage = 25; r.normalised = 80; })).toMatch(/not supported by stored evidence/);
    expect(await bad((r) => { r.criteria[0] = { ...r.criteria[0], points: 3 }; })).toMatch(/carries points/);
  });
  it("human scores only for human-assessed criteria, within the maximum, attributed to the assessor", async () => {
    const ins = (who: { id: string }, crit: string, pts: number) => as(db, who, "insert into public.criterion_assessments (organization_id, vacancy_id, application_id, rubric_version_id, criterion_id, points, note) values ($1, $2, $3, $4, $5, $6, 'observed in task')", [orgA, vacA, appA, rvA, crit, pts]);
    expect(await denied(ins(U.reviewerA, "practical", 12))).toBeNull();
    expect(await denied(ins(U.reviewerA, "practical", 16))).toMatch(/cannot exceed/);
    expect(await denied(ins(U.reviewerA, "technical_skills", 10))).toMatch(/scored from evidence/);
    expect(await denied(ins(U.reviewerA, "nope", 1))).toMatch(/not part of this rubric/);
    expect(await denied(ins(U.viewerA, "practical", 5))).toMatch(DENY);
    const by = await q<{ assessed_by: string }>("select assessed_by from public.criterion_assessments where application_id = $1", [appA]);
    expect(by.rows.every((r) => r.assessed_by === U.reviewerA.id)).toBe(true);
  });
  it("a decision needs a reason, records the previous status, moves the application, and is attributed to the caller", async () => {
    expect(await denied(as(db, U.reviewerA, "insert into public.hiring_decisions (organization_id, application_id, decision, reason) values ($1, $2, 'shortlisted', '')", [orgA, appA]))).toMatch(/check constraint/);
    await as(db, U.reviewerA, "insert into public.hiring_decisions (organization_id, application_id, decision, reason) values ($1, $2, 'shortlisted', 'Strong evidence in task')", [orgA, appA]);
    await as(db, U.recruiterA, "insert into public.hiring_decisions (organization_id, application_id, decision, reason) values ($1, $2, 'interview', 'Panel next week')", [orgA, appA]);
    const d = await q<{ decision: string; previous_status: string; decided_by: string; decided_by_email: string | null }>("select decision, previous_status, decided_by, decided_by_email from public.hiring_decisions where application_id = $1 order by decided_at, previous_status nulls first", [appA]);
    expect(d.rows.map((r) => [r.previous_status, r.decision])).toEqual([["new", "shortlisted"], ["shortlisted", "interview"]]);
    expect(d.rows[1].decided_by).toBe(U.recruiterA.id);
    expect((await q<{ status: string }>("select status from public.applications where id = $1", [appA])).rows[0].status).toBe("interview");
  });
  it("nobody can set an application's status directly or rewrite a decision", async () => {
    expect(await denied(as(db, U.ownerA, "update public.applications set status = 'selected' where id = $1", [appA]))).toMatch(DENY);
    expect(await denied(as(db, U.ownerA, "update public.hiring_decisions set decision = 'selected' where application_id = $1", [appA]))).toMatch(DENY);
    expect(await denied(as(db, U.ownerA, "delete from public.hiring_decisions where application_id = $1", [appA]))).toMatch(DENY);
  });
  it("viewers cannot decide; an outsider's decision attempt changes nothing", async () => {
    expect(await denied(as(db, U.viewerA, "insert into public.hiring_decisions (organization_id, application_id, decision, reason) values ($1, $2, 'rejected', 'no reason given')", [orgA, appA]))).toMatch(DENY);
    expect(await denied(as(db, U.outsider, "insert into public.hiring_decisions (organization_id, application_id, decision, reason) values ($1, $2, 'rejected', 'no reason given')", [orgA, appA]))).toMatch(DENY);
    expect((await q<{ status: string }>("select status from public.applications where id = $1", [appA])).rows[0].status).toBe("interview");
  });
});

describe("app permission matrix matches the recruitment policies", () => {
  it("every role x recruitment action agrees", async () => {
    const actor = { id: "e0000000-0000-4000-8000-0000000000aa" };
    await addUser(db, actor.id, "actor@example.com");
    const mismatches: string[] = [];
    const tries: [Action, () => Promise<unknown>][] = [
      ["vacancies.manage", () => as(db, actor, "select public.create_vacancy($1, 'Parity role', '', $2::jsonb)", [orgA, RUBRIC], false)],
      ["candidates.upload", () => as(db, actor, "insert into public.candidates (organization_id, full_name) values ($1, 'Parity')", [orgA], false)],
      ["evaluations.refresh", () => evaluation(actor, appA)],
      ["assessments.write", () => as(db, actor, "insert into public.criterion_assessments (organization_id, vacancy_id, application_id, rubric_version_id, criterion_id, points, note) values ($1, $2, $3, $4, 'practical', 1, 'parity check')", [orgA, vacA, appA, rvA], false)],
      ["decisions.write", () => as(db, actor, "insert into public.hiring_decisions (organization_id, application_id, decision, reason) values ($1, $2, 'on_hold', 'parity check')", [orgA, appA], false)],
    ];
    for (const role of ROLES as readonly Role[]) {
      await q("delete from public.organization_members where user_id = $1", [actor.id]);
      await q("insert into public.organization_members (organization_id, user_id, role) values ($1, $2, $3)", [orgA, actor.id, role]);
      for (const [action, run] of tries) {
        const ok = (await denied(run())) === null;
        if (ok !== can(role, action)) mismatches.push(`${role} ${action} db=${ok}`);
      }
    }
    await q("delete from public.organization_members where user_id = $1", [actor.id]);
    expect(mismatches).toEqual([]);
  });
});

describe("deleting an organization", () => {
  it("removes all of its recruitment data and nothing of another organization", async () => {
    const before = await q<{ n: number }>("select count(*)::int n from public.vacancies where organization_id = $1", [orgA]);
    expect(before.rows[0].n).toBeGreaterThan(0);
    await as(db, U.ownerB, "delete from public.organizations where id = $1", [orgB]);
    for (const t of ["vacancies", "rubric_versions", "candidates", "candidate_documents", "applications", "evaluations"]) {
      expect((await q<{ n: number }>(`select count(*)::int n from public.${t} where organization_id = $1`, [orgB])).rows[0].n, t).toBe(0);
    }
    expect((await q<{ n: number }>("select count(*)::int n from public.vacancies where organization_id = $1", [orgA])).rows[0].n).toBe(before.rows[0].n);
  });
});

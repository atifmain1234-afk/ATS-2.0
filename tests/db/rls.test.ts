import { describe, it, expect, beforeAll } from "vitest";
import { createHash, randomBytes } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { freshDb, addUser, as, denied } from "./harness";

const U = {
  ownerA: { id: "a0000000-0000-4000-8000-000000000001" },
  adminA: { id: "a0000000-0000-4000-8000-000000000002" },
  recruiterA: { id: "a0000000-0000-4000-8000-000000000003" },
  reviewerA: { id: "a0000000-0000-4000-8000-000000000004" },
  viewerA: { id: "a0000000-0000-4000-8000-000000000005" },
  ownerB: { id: "b0000000-0000-4000-8000-000000000001" },
  recruiterB: { id: "b0000000-0000-4000-8000-000000000003" },
  outsider: { id: "c0000000-0000-4000-8000-000000000001" },
  invitee: { id: "c0000000-0000-4000-8000-000000000002" },
};
const token = () => randomBytes(32).toString("base64url");
const hash = (t: string) => createHash("sha256").update(t, "utf8").digest("hex");
const PERM = /permission denied/i;
const RLS = /row-level security/i;

let db: PGlite;
let orgA = "";
let orgB = "";
let inviteB = ""; // an invite that lives in org B

async function seedMember(org: string, user: { id: string }, role: string) {
  await db.query("insert into public.organization_members (organization_id, user_id, role) values ($1, $2, $3)", [org, user.id, role]);
}
const count = async (who: { id: string } | "anon", sql: string, p: unknown[] = []) => (await as(db, who, sql, p)).rows.length;
const orgName = async (id: string) => (await db.query<{ name: string }>("select name from public.organizations where id = $1", [id])).rows[0]?.name;
const roleOf = async (org: string, user: { id: string }) => (await db.query<{ role: string }>("select role from public.organization_members where organization_id = $1 and user_id = $2", [org, user.id])).rows[0]?.role;

beforeAll(async () => {
  db = await freshDb();
  for (const [k, u] of Object.entries(U)) await addUser(db, u.id, `${k.toLowerCase()}@example.com`);
  orgA = (await as<{ id: string }>(db, U.ownerA, "select public.create_organization('Org A', 'corporate') as id")).rows[0].id;
  orgB = (await as<{ id: string }>(db, U.ownerB, "select public.create_organization('Org B', 'campus') as id")).rows[0].id;
  await seedMember(orgA, U.adminA, "admin");
  await seedMember(orgA, U.recruiterA, "recruiter");
  await seedMember(orgA, U.reviewerA, "reviewer");
  await seedMember(orgA, U.viewerA, "viewer");
  await seedMember(orgB, U.recruiterB, "recruiter");
  inviteB = (await as<{ id: string }>(db, U.ownerB,
    "insert into public.organization_invites (organization_id, role, token_hash, expires_at, created_by) values ($1, 'viewer', $2, now() + interval '7 days', $3) returning id",
    [orgB, hash(token()), U.ownerB.id])).rows[0].id;
}, 60_000);

describe("RLS is genuinely enforced (not bypassed by the test harness)", () => {
  it("a signed-in user with no membership sees nothing", async () => {
    expect(await count(U.outsider, "select id from public.organizations")).toBe(0);
    expect(await count(U.outsider, "select user_id from public.organization_members")).toBe(0);
    expect(await count(U.outsider, "select id from public.organization_invites")).toBe(0);
  });
  it("RLS is enabled on every public table", async () => {
    const r = await db.query<{ relname: string; relrowsecurity: boolean }>(
      "select c.relname, c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r'");
    expect(r.rows.length).toBeGreaterThanOrEqual(3);
    for (const t of r.rows) expect(t.relrowsecurity, t.relname).toBe(true);
  });
});

describe("Cross-organization isolation: Org A users vs Org B data", () => {
  const usersA = ["ownerA", "adminA", "recruiterA", "reviewerA", "viewerA"] as const;

  it.each(usersA)("%s sees only Org A, never Org B", async (k) => {
    const rows = (await as<{ id: string }>(db, U[k], "select id from public.organizations")).rows.map((r) => r.id);
    expect(rows).toEqual([orgA]);
    expect(await count(U[k], "select 1 from public.organization_members where organization_id = $1", [orgB])).toBe(0);
    expect(await count(U[k], "select 1 from public.organization_invites where organization_id = $1", [orgB])).toBe(0);
  });

  it("Org B owner sees only Org B", async () => {
    expect((await as<{ id: string }>(db, U.ownerB, "select id from public.organizations")).rows.map((r) => r.id)).toEqual([orgB]);
    expect(await count(U.ownerB, "select 1 from public.organization_members where organization_id = $1", [orgA])).toBe(0);
  });

  it("Org A owner cannot UPDATE Org B", async () => {
    const r = await as(db, U.ownerA, "update public.organizations set name = 'pwned' where id = $1", [orgB]);
    expect(r.affectedRows).toBe(0);
    expect(await orgName(orgB)).toBe("Org B");
  });

  it("Org A owner cannot DELETE Org B", async () => {
    const r = await as(db, U.ownerA, "delete from public.organizations where id = $1", [orgB]);
    expect(r.affectedRows).toBe(0);
    expect(await orgName(orgB)).toBe("Org B");
  });

  it("Org A owner cannot INSERT an invite into Org B", async () => {
    const err = await denied(as(db, U.ownerA,
      "insert into public.organization_invites (organization_id, role, token_hash, expires_at, created_by) values ($1, 'viewer', $2, now() + interval '1 day', $3)",
      [orgB, hash(token()), U.ownerA.id]));
    expect(err).toMatch(RLS);
  });

  it("Org A owner cannot DELETE an Org B invite", async () => {
    expect((await as(db, U.ownerA, "delete from public.organization_invites where id = $1", [inviteB])).affectedRows).toBe(0);
    expect((await db.query("select 1 from public.organization_invites where id = $1", [inviteB])).rows).toHaveLength(1);
  });

  it("Org A owner cannot change roles or remove members in Org B", async () => {
    expect((await as(db, U.ownerA, "update public.organization_members set role = 'viewer' where organization_id = $1", [orgB])).affectedRows).toBe(0);
    expect((await as(db, U.ownerA, "delete from public.organization_members where organization_id = $1", [orgB])).affectedRows).toBe(0);
    expect(await roleOf(orgB, U.recruiterB)).toBe("recruiter");
    expect(await roleOf(orgB, U.ownerB)).toBe("owner");
  });

  it("nobody can join an organization by inserting a membership row directly", async () => {
    expect(await denied(as(db, U.ownerA, "insert into public.organization_members (organization_id, user_id, role) values ($1, $2, 'owner')", [orgB, U.ownerA.id]))).toMatch(PERM);
    expect(await denied(as(db, U.outsider, "insert into public.organization_members (organization_id, user_id, role) values ($1, $2, 'owner')", [orgA, U.outsider.id]))).toMatch(PERM);
  });

  it("member emails are visible only inside the member's own organization and cannot be edited", async () => {
    const seen = (await as<{ email: string }>(db, U.viewerA, "select email from public.organization_members where email is not null")).rows.map((r) => r.email);
    expect(seen).toContain("ownera@example.com");
    expect(seen).not.toContain("ownerb@example.com");
    expect(await denied(as(db, U.ownerA, "update public.organization_members set email = 'x@evil.test' where organization_id = $1", [orgA]))).toMatch(PERM);
  });

  it("a membership row cannot be moved to another organization or user", async () => {
    expect(await denied(as(db, U.ownerA, "update public.organization_members set organization_id = $1 where user_id = $2", [orgB, U.recruiterA.id]))).toMatch(PERM);
    expect(await denied(as(db, U.ownerA, "update public.organization_members set user_id = $1 where user_id = $2", [U.outsider.id, U.recruiterA.id]))).toMatch(PERM);
  });

  it("organizations cannot be created by direct INSERT", async () => {
    expect(await denied(as(db, U.outsider, "insert into public.organizations (name) values ('Sneaky')"))).toMatch(PERM);
  });
});

describe("Anonymous (signed-out) access", () => {
  it.each(["organizations", "organization_members", "organization_invites"])("anon cannot read %s", async (t) => {
    expect(await denied(as(db, "anon", `select * from public.${t}`))).toMatch(PERM);
  });
  it("anon cannot call the RPCs or the private helpers", async () => {
    expect(await denied(as(db, "anon", "select public.create_organization('x y')"))).toMatch(PERM);
    expect(await denied(as(db, "anon", "select public.accept_invite('x')"))).toMatch(PERM);
    expect(await denied(as(db, "anon", "select * from public.invite_preview('x')"))).toMatch(PERM);
    expect(await denied(as(db, "anon", "select private.has_role($1, array['owner'])", [orgA]))).toMatch(PERM);
  });
  it("an authenticated role with no user id cannot create an organization", async () => {
    expect(await denied(as(db, { id: "" }, "select public.create_organization('No User')"))).toMatch(/not authenticated|invalid input/i);
  });
});

describe("Role permissions inside Org A", () => {
  it.each(["recruiterA", "reviewerA", "viewerA"] as const)("%s cannot rename the organization", async (k) => {
    expect((await as(db, U[k], "update public.organizations set name = 'x renamed' where id = $1", [orgA])).affectedRows).toBe(0);
    expect(await orgName(orgA)).toBe("Org A");
  });
  it("admin can rename; nobody can change created_by", async () => {
    expect((await as(db, U.adminA, "update public.organizations set name = 'Org A Ltd' where id = $1", [orgA])).affectedRows).toBe(1);
    expect(await orgName(orgA)).toBe("Org A Ltd");
    expect(await denied(as(db, U.ownerA, "update public.organizations set created_by = $1 where id = $2", [U.outsider.id, orgA]))).toMatch(PERM);
  });
  it("only the owner can delete the organization", async () => {
    expect((await as(db, U.adminA, "delete from public.organizations where id = $1", [orgA])).affectedRows).toBe(0);
    expect(await orgName(orgA)).toBeTruthy();
  });
  it.each(["recruiterA", "reviewerA", "viewerA"] as const)("%s cannot see or create invites", async (k) => {
    expect(await count(U[k], "select id from public.organization_invites")).toBe(0);
    const err = await denied(as(db, U[k],
      "insert into public.organization_invites (organization_id, role, token_hash, expires_at, created_by) values ($1, 'viewer', $2, now() + interval '1 day', $3)",
      [orgA, hash(token()), U[k].id]));
    expect(err).toMatch(RLS);
  });
  it("admin can invite a recruiter but not an admin; owner can invite an admin; nobody can invite an owner", async () => {
    const ins = (who: { id: string }, role: string) => as(db, who,
      "insert into public.organization_invites (organization_id, role, token_hash, expires_at, created_by) values ($1, $2, $3, now() + interval '1 day', $4)",
      [orgA, role, hash(token()), who.id]);
    expect(await denied(ins(U.adminA, "recruiter"))).toBeNull();
    expect(await denied(ins(U.adminA, "admin"))).toMatch(RLS);
    expect(await denied(ins(U.ownerA, "admin"))).toBeNull();
    expect(await denied(ins(U.ownerA, "owner"))).toMatch(/check constraint/i);
  });
  it("an invite cannot be created in someone else's name", async () => {
    const err = await denied(as(db, U.adminA,
      "insert into public.organization_invites (organization_id, role, token_hash, expires_at, created_by) values ($1, 'viewer', $2, now() + interval '1 day', $3)",
      [orgA, hash(token()), U.ownerA.id]));
    expect(err).toMatch(RLS);
  });
  it("invite token hashes are never readable, even by the owner", async () => {
    expect(await denied(as(db, U.ownerA, "select token_hash from public.organization_invites"))).toMatch(PERM);
    expect(await count(U.ownerA, "select id, role from public.organization_invites")).toBeGreaterThan(0);
  });
  it("invites cannot be edited (for example, re-opened after use)", async () => {
    expect(await denied(as(db, U.ownerA, "update public.organization_invites set used_at = null"))).toMatch(PERM);
  });
  it("viewer, reviewer and recruiter cannot change anyone's role", async () => {
    for (const k of ["recruiterA", "reviewerA", "viewerA"] as const) {
      expect((await as(db, U[k], "update public.organization_members set role = 'admin' where organization_id = $1", [orgA])).affectedRows).toBe(0);
    }
    expect(await roleOf(orgA, U.viewerA)).toBe("viewer");
  });
  it("admin manages recruiter/reviewer/viewer but cannot grant admin or touch owners", async () => {
    expect((await as(db, U.adminA, "update public.organization_members set role = 'reviewer' where organization_id = $1 and user_id = $2", [orgA, U.viewerA.id])).affectedRows).toBe(1);
    expect(await denied(as(db, U.adminA, "update public.organization_members set role = 'admin' where organization_id = $1 and user_id = $2", [orgA, U.viewerA.id]))).toMatch(RLS);
    expect((await as(db, U.adminA, "update public.organization_members set role = 'viewer' where organization_id = $1 and user_id = $2", [orgA, U.ownerA.id])).affectedRows).toBe(0);
    expect((await as(db, U.adminA, "update public.organization_members set role = 'owner' where organization_id = $1 and user_id = $2", [orgA, U.adminA.id])).affectedRows).toBe(0);
    expect(await roleOf(orgA, U.ownerA)).toBe("owner");
    expect(await roleOf(orgA, U.adminA)).toBe("admin");
    await db.query("update public.organization_members set role = 'viewer' where organization_id = $1 and user_id = $2", [orgA, U.viewerA.id]); // restore
  });
  it("admin cannot remove the owner; admin can remove a reviewer", async () => {
    expect((await as(db, U.adminA, "delete from public.organization_members where organization_id = $1 and user_id = $2", [orgA, U.ownerA.id])).affectedRows).toBe(0);
    expect((await as(db, U.adminA, "delete from public.organization_members where organization_id = $1 and user_id = $2", [orgA, U.reviewerA.id])).affectedRows).toBe(1);
    await seedMember(orgA, U.reviewerA, "reviewer"); // restore
  });
  it("a viewer can leave but cannot remove anyone else", async () => {
    expect((await as(db, U.viewerA, "delete from public.organization_members where organization_id = $1 and user_id = $2", [orgA, U.recruiterA.id])).affectedRows).toBe(0);
    expect((await as(db, U.viewerA, "delete from public.organization_members where organization_id = $1 and user_id = $2", [orgA, U.viewerA.id])).affectedRows).toBe(1);
    await seedMember(orgA, U.viewerA, "viewer"); // restore
  });
  it("the last owner cannot leave or be demoted; with a second owner they can", async () => {
    expect(await denied(as(db, U.ownerA, "delete from public.organization_members where organization_id = $1 and user_id = $2", [orgA, U.ownerA.id]))).toMatch(/at least one owner/);
    expect(await denied(as(db, U.ownerA, "update public.organization_members set role = 'admin' where organization_id = $1 and user_id = $2", [orgA, U.ownerA.id]))).toMatch(/at least one owner/);
    expect((await as(db, U.ownerA, "update public.organization_members set role = 'owner' where organization_id = $1 and user_id = $2", [orgA, U.adminA.id])).affectedRows).toBe(1);
    expect((await as(db, U.ownerA, "update public.organization_members set role = 'admin' where organization_id = $1 and user_id = $2", [orgA, U.ownerA.id])).affectedRows).toBe(1);
    // restore original roles
    await db.query("update public.organization_members set role = 'owner' where organization_id = $1 and user_id = $2", [orgA, U.ownerA.id]);
    await db.query("update public.organization_members set role = 'admin' where organization_id = $1 and user_id = $2", [orgA, U.adminA.id]);
  });
});

describe("Invitation onboarding", () => {
  async function invite(role: string, opts: { email?: string; expired?: boolean } = {}) {
    const t = token();
    if (opts.expired) {
      await db.query("insert into public.organization_invites (organization_id, role, token_hash, created_at, expires_at, created_by) values ($1, $2, $3, now() - interval '3 days', now() - interval '1 day', $4)", [orgA, role, hash(t), U.ownerA.id]);
    } else {
      await as(db, U.ownerA, "insert into public.organization_invites (organization_id, role, email, token_hash, expires_at, created_by) values ($1, $2, $3, $4, now() + interval '7 days', $5)", [orgA, role, opts.email ?? null, hash(t), U.ownerA.id]);
    }
    return t;
  }

  it("preview shows the organization only to a signed-in holder of a valid token", async () => {
    const t = await invite("recruiter");
    const r = await as<{ organization_name: string; role: string }>(db, U.invitee, "select * from public.invite_preview($1)", [t]);
    expect(r.rows[0]).toMatchObject({ organization_name: "Org A Ltd", role: "recruiter" });
    expect(await count(U.invitee, "select * from public.invite_preview($1)", [token()])).toBe(0);
  });
  it("accepting a valid invite creates exactly the invited membership, once", async () => {
    const t = await invite("reviewer");
    const r = await as<{ id: string }>(db, U.invitee, "select public.accept_invite($1) as id", [t]);
    expect(r.rows[0].id).toBe(orgA);
    expect(await roleOf(orgA, U.invitee)).toBe("reviewer");
    expect(await denied(as(db, U.outsider, "select public.accept_invite($1)", [t]))).toMatch(/invalid, expired or already used/);
    expect(await roleOf(orgA, U.outsider)).toBeUndefined();
    // the new member now sees Org A and still nothing of Org B
    expect((await as<{ id: string }>(db, U.invitee, "select id from public.organizations")).rows.map((x) => x.id)).toEqual([orgA]);
  });
  it("an existing member cannot use an invite to change their own role", async () => {
    const t = await invite("admin");
    await as(db, U.viewerA, "select public.accept_invite($1)", [t]);
    expect(await roleOf(orgA, U.viewerA)).toBe("viewer");
  });
  it("expired and unknown tokens are rejected", async () => {
    expect(await denied(as(db, U.outsider, "select public.accept_invite($1)", [await invite("viewer", { expired: true })]))).toMatch(/invalid, expired/);
    expect(await denied(as(db, U.outsider, "select public.accept_invite($1)", [token()]))).toMatch(/invalid, expired/);
    expect(await roleOf(orgA, U.outsider)).toBeUndefined();
  });
  it("an email-bound invite only works for that email address", async () => {
    const t = await invite("viewer", { email: "OUTSIDER@example.com" });
    expect(await denied(as(db, U.recruiterB, "select public.accept_invite($1)", [t]))).toMatch(/different email/);
    expect(await denied(as(db, U.outsider, "select public.accept_invite($1)", [t]))).toBeNull();
    expect(await roleOf(orgA, U.outsider)).toBe("viewer");
  });
  const isUsed = async (t: string) => (await db.query<{ used: boolean }>("select used_at is not null as used from public.organization_invites where token_hash = $1", [hash(t)])).rows[0]?.used;
  const freshUser = async (verification: "verified" | "autoconfirmed" | "unconfirmed", email: string) => {
    const id = crypto.randomUUID();
    await addUser(db, id, email, verification);
    return { id };
  };

  it("an existing member opening an invite neither changes their role nor consumes the invite", async () => {
    const t = await invite("recruiter");
    expect((await as<{ id: string }>(db, U.ownerA, "select public.accept_invite($1) as id", [t])).rows[0].id).toBe(orgA);
    expect(await roleOf(orgA, U.ownerA)).toBe("owner");
    expect(await isUsed(t)).toBe(false);
    const newcomer = await freshUser("verified", "newcomer@example.com");
    await as(db, newcomer, "select public.accept_invite($1)", [t]);
    expect(await roleOf(orgA, newcomer)).toBe("recruiter");
    expect(await isUsed(t)).toBe(true);
  });
  it("accepting the same invite twice (double click) succeeds without error the second time", async () => {
    const t = await invite("viewer");
    const u = await freshUser("verified", "doubleclick@example.com");
    await as(db, u, "select public.accept_invite($1)", [t]);
    expect(await denied(as(db, u, "select public.accept_invite($1)", [t]))).toBeNull();
    expect(await roleOf(orgA, u)).toBe("viewer");
  });
  it("an email-restricted invite cannot be claimed by an auto-confirmed account (sign-up without mailbox proof)", async () => {
    const t = await invite("reviewer", { email: "victim@example.com" });
    const impostor = await freshUser("autoconfirmed", "victim@example.com");
    expect(await denied(as(db, impostor, "select public.accept_invite($1)", [t]))).toMatch(/verified email address/);
    expect(await roleOf(orgA, impostor)).toBeUndefined();
    expect(await isUsed(t)).toBe(false);
    const unconfirmed = await freshUser("unconfirmed", "victim2@example.com");
    const t2 = await invite("reviewer", { email: "victim2@example.com" });
    expect(await denied(as(db, unconfirmed, "select public.accept_invite($1)", [t2]))).toMatch(/verified email address/);
  });
  it("an unrestricted invite works for an auto-confirmed account (bearer link)", async () => {
    const t = await invite("viewer");
    const u = await freshUser("autoconfirmed", "demo-judge@example.com");
    await as(db, u, "select public.accept_invite($1)", [t]);
    expect(await roleOf(orgA, u)).toBe("viewer");
  });
  describe("unrestricted (bearer) links stay single-use, expiring and revocable", () => {
    it("is single-use: the second person is refused and gets nothing", async () => {
      const t = await invite("viewer");
      const first = await freshUser("autoconfirmed", "first@example.com");
      const second = await freshUser("verified", "second@example.com");
      await as(db, first, "select public.accept_invite($1)", [t]);
      expect(await denied(as(db, second, "select public.accept_invite($1)", [t]))).toMatch(/invalid, expired or already used/);
      expect(await roleOf(orgA, second)).toBeUndefined();
      expect(await isUsed(t)).toBe(true);
      expect(await count(second, "select 1 from public.invite_preview($1)", [t])).toBe(0);
    });
    it("is revocable: after an admin deletes it, preview and accept both fail; a viewer cannot revoke", async () => {
      const t = await invite("reviewer");
      const id = (await db.query<{ id: string }>("select id from public.organization_invites where token_hash = $1", [hash(t)])).rows[0].id;
      expect((await as(db, U.viewerA, "delete from public.organization_invites where id = $1", [id])).affectedRows).toBe(0);
      expect((await as(db, U.adminA, "delete from public.organization_invites where id = $1", [id])).affectedRows).toBe(1);
      const u = await freshUser("verified", "late@example.com");
      expect(await count(u, "select 1 from public.invite_preview($1)", [t])).toBe(0);
      expect(await denied(as(db, u, "select public.accept_invite($1)", [t]))).toMatch(/invalid, expired or already used/);
      expect(await roleOf(orgA, u)).toBeUndefined();
    });
    it("expires exactly at expires_at, and the lifetime is capped at 30 days by the database", async () => {
      const t = token();
      await db.query("insert into public.organization_invites (organization_id, role, token_hash, created_at, expires_at, created_by) values ($1, 'viewer', $2, now() - interval '1 hour', now() - interval '1 second', $3)", [orgA, hash(t), U.ownerA.id]);
      const u = await freshUser("verified", "expiry@example.com");
      expect(await count(u, "select 1 from public.invite_preview($1)", [t])).toBe(0);
      expect(await denied(as(db, u, "select public.accept_invite($1)", [t]))).toMatch(/invalid, expired/);
      expect(await denied(db.query("insert into public.organization_invites (organization_id, role, token_hash, expires_at, created_by) values ($1, 'viewer', $2, now() + interval '31 days', $3)", [orgA, hash(token()), U.ownerA.id]))).toMatch(/expiry_window/);
    });
    it("grants only the invited role (never owner) and the token itself is stored nowhere", async () => {
      const t = await invite("recruiter");
      expect(await denied(db.query("insert into public.organization_invites (organization_id, role, token_hash, expires_at, created_by) values ($1, 'owner', $2, now() + interval '1 day', $3)", [orgA, hash(token()), U.ownerA.id]))).toMatch(/check/);
      const dump = await db.query<{ r: string }>("select i::text as r from public.organization_invites i");
      for (const row of dump.rows) expect(row.r).not.toContain(t);
      const u = await freshUser("autoconfirmed", "role@example.com");
      await as(db, u, "select public.accept_invite($1)", [t]);
      expect(await roleOf(orgA, u)).toBe("recruiter");
    });
    it("rejects malformed tokens without touching the table (short, huge, empty)", async () => {
      const u = await freshUser("verified", "mal@example.com");
      for (const bad of ["", "a", "x".repeat(31), "x".repeat(129)]) expect(await denied(as(db, u, "select public.accept_invite($1)", [bad]))).toMatch(/invalid, expired/);
    });
  });
  it("preview explains membership and email status, and discloses the org id only to members", async () => {
    type P = { organization_id: string | null; already_member: boolean; email_restricted: boolean; email_matches: boolean; email_verified: boolean };
    const t = await invite("viewer", { email: "preview@example.com" });
    const member = (await as<P>(db, U.recruiterA, "select * from public.invite_preview($1)", [t])).rows[0];
    expect(member).toMatchObject({ organization_id: orgA, already_member: true, email_restricted: true, email_matches: false });
    const auto = await freshUser("autoconfirmed", "preview@example.com");
    expect((await as<P>(db, auto, "select * from public.invite_preview($1)", [t])).rows[0]).toMatchObject({ organization_id: null, already_member: false, email_matches: true, email_verified: false });
    const stranger = await freshUser("verified", "stranger@example.com");
    expect((await as<P>(db, stranger, "select * from public.invite_preview($1)", [t])).rows[0]).toMatchObject({ organization_id: null, already_member: false, email_matches: false, email_verified: true });
  });
  it("invites in Org A never grant access to Org B", async () => {
    expect(await count(U.outsider, "select 1 from public.organizations where id = $1", [orgB])).toBe(0);
  });
});

describe("Database hardening", () => {
  it("every SECURITY DEFINER function pins an empty search_path", async () => {
    const r = await db.query<{ proname: string; proconfig: string[] | null }>(
      "select p.proname, p.proconfig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public','private') and p.prosecdef");
    expect(r.rows.length).toBeGreaterThanOrEqual(5);
    for (const f of r.rows) expect(f.proconfig ?? [], f.proname).toContain('search_path=""');
  });
  it("deleting an organization (by its owner) removes it and its memberships; other orgs are untouched", async () => {
    const id = (await as<{ id: string }>(db, U.outsider, "select public.create_organization('Temp Org') as id")).rows[0].id;
    expect((await as(db, U.outsider, "delete from public.organizations where id = $1", [id])).affectedRows).toBe(1);
    expect((await db.query("select 1 from public.organization_members where organization_id = $1", [id])).rows).toHaveLength(0);
    expect(await orgName(orgB)).toBe("Org B");
  });
  it("organization names are validated", async () => {
    expect(await denied(as(db, U.outsider, "select public.create_organization(' ')"))).toMatch(/check constraint/);
  });
});

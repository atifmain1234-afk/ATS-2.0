import { describe, it, expect, vi, beforeEach } from "vitest";
import { hashInviteToken } from "@/lib/auth/invite-token";

/** Fake Supabase client: records every write and answers membership lookups from a role table. */
type Write = { table: string; op: string; values?: Record<string, unknown> };
const state: { uid: string | null; roles: Record<string, string>; writes: Write[]; writeReturnsRows: boolean; rows: Record<string, Record<string, unknown>[]> } = { uid: null, roles: {}, writes: [], writeReturnsRows: true, rows: {} };

function query(table: string) {
  const filters: Record<string, unknown> = {};
  let op = "select";
  const q: Record<string, unknown> = {
    select: () => q, order: () => q, limit: () => q,
    eq: (k: string, v: unknown) => { filters[k] = v; return q; },
    is: (k: string, v: unknown) => { filters[k] = v; return q; },
    gt: () => q,
    update: (v: Record<string, unknown>) => { op = "update"; state.writes.push({ table, op, values: v }); return q; },
    delete: () => { op = "delete"; state.writes.push({ table, op }); return q; },
    insert: async (v: Record<string, unknown>) => { state.writes.push({ table, op: "insert", values: v }); return { error: null }; },
    maybeSingle: async () => {
      const r = table === "organization_members" ? state.roles[String(filters.user_id)] : undefined;
      return { data: r ? { role: r } : null, error: null };
    },
    single: async () => ({ data: { name: "Org A" }, error: null }),
    // Plain selects answer from state.rows, filtered by every eq/is filter the row has a column for.
    then: (res: (x: unknown) => unknown) => res({
      data: op === "select"
        ? (state.rows[table] ?? []).filter((r) => Object.entries(filters).every(([k, v]) => !(k in r) || r[k] === v))
        : state.writeReturnsRows ? [{ id: "x" }] : [],
      error: null,
    }),
  };
  return q;
}
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getClaims: async () => ({ data: state.uid ? { claims: { sub: state.uid, email: "me@example.com" } } : null, error: null }) },
    from: (t: string) => query(t),
    rpc: async () => ({ data: null, error: null }),
  }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ redirect: (u: string) => { throw new Error(`REDIRECT:${u}`); } }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ host: "ats.example.com", "x-forwarded-proto": "https" }) }));

import { changeMemberRole, createInvite, removeMember, renameOrganization, revokeInvite } from "@/app/orgs/actions";

const ORG = "a0000000-0000-4000-8000-0000000000aa";
const ME = "a0000000-0000-4000-8000-000000000001";
const OTHER = "a0000000-0000-4000-8000-000000000002";
const fd = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_x");
  state.uid = ME; state.roles = {}; state.writes = []; state.writeReturnsRows = true; state.rows = {}; });

describe("server actions enforce authorization before any write", () => {
  it("with Supabase unconfigured, everyone is treated as signed out", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    state.roles = { [ME]: "owner" };
    expect((await renameOrganization(ORG, null, fd({ name: "New name" })))?.error).toMatch(/sign in/i);
    expect(state.writes).toEqual([]);
  });
  it("signed-out requests are refused", async () => {
    state.uid = null;
    expect((await renameOrganization(ORG, null, fd({ name: "New name" })))?.error).toMatch(/sign in/i);
    expect(state.writes).toEqual([]);
  });
  it("a user from another organization (non-member) cannot rename, invite, change roles or remove", async () => {
    state.roles = { [OTHER]: "viewer" }; // I am not a member of ORG
    expect((await renameOrganization(ORG, null, fd({ name: "Hijacked" })))?.error).toMatch(/not a member/);
    expect((await createInvite(ORG, null, fd({ role: "viewer", email: "", days: "7" })))?.error).toMatch(/not a member/);
    expect((await changeMemberRole(ORG, OTHER, null, fd({ role: "admin" })))?.error).toMatch(/not a member/);
    expect((await removeMember(ORG, OTHER))?.error).toMatch(/not a member/);
    expect(state.writes).toEqual([]);
  });
  it("malformed organization ids are treated as non-membership", async () => {
    expect((await renameOrganization("../../etc", null, fd({ name: "x y" })))?.error).toMatch(/not a member/);
    expect(state.writes).toEqual([]);
  });
  it("a viewer cannot invite, rename or manage members", async () => {
    state.roles = { [ME]: "viewer", [OTHER]: "recruiter" };
    expect((await createInvite(ORG, null, fd({ role: "viewer", email: "", days: "7" })))?.error).toMatch(/role does not allow/);
    expect((await renameOrganization(ORG, null, fd({ name: "New name" })))?.error).toMatch(/role does not allow/);
    expect((await changeMemberRole(ORG, OTHER, null, fd({ role: "viewer" })))?.error).toMatch(/role does not allow/);
    expect((await removeMember(ORG, OTHER))?.error).toMatch(/cannot remove/);
    expect(state.writes).toEqual([]);
  });
  it("an admin cannot invite admins, promote to admin, or touch an owner", async () => {
    state.roles = { [ME]: "admin", [OTHER]: "owner" };
    expect((await createInvite(ORG, null, fd({ role: "admin", email: "", days: "7" })))?.error).toMatch(/cannot invite/);
    expect((await changeMemberRole(ORG, OTHER, null, fd({ role: "viewer" })))?.error).toMatch(/Admins can only move members between Recruiter, Reviewer and Viewer/);
    expect((await removeMember(ORG, OTHER))?.error).toMatch(/cannot remove/);
    state.roles[OTHER] = "viewer";
    expect((await changeMemberRole(ORG, OTHER, null, fd({ role: "admin" })))?.error).toMatch(/Admins can only move/);
    expect(state.writes).toEqual([]);
  });
  it("invalid input is rejected before authorization or writes", async () => {
    state.roles = { [ME]: "owner" };
    expect((await createInvite(ORG, null, fd({ role: "viewer", email: "not-an-email", days: "7" })))?.error).toMatch(/valid email/);
    expect((await createInvite(ORG, null, fd({ role: "viewer", email: "", days: "90" })))?.error).toBeTruthy();
    expect((await changeMemberRole(ORG, "not-a-uuid", null, fd({ role: "viewer" })))?.error).toMatch(/Invalid/);
    expect((await revokeInvite(ORG, "1 or 1=1"))?.error).toMatch(/Unknown/);
    expect(state.writes).toEqual([]);
  });
  it("an owner's invite stores only the token hash and returns the raw token once", async () => {
    state.roles = { [ME]: "owner" };
    const r = await createInvite(ORG, null, fd({ role: "admin", email: "New@Example.com", days: "3" }));
    expect(r?.link).toMatch(/^https:\/\/ats\.example\.com\/invite\/[A-Za-z0-9_-]{43}$/);
    const token = r!.link!.split("/").pop()!;
    const w = state.writes.find((x) => x.table === "organization_invites")!;
    expect(w.values!.token_hash).toBe(hashInviteToken(token));
    expect(JSON.stringify(w.values)).not.toContain(token);
    expect(w.values).toMatchObject({ organization_id: ORG, role: "admin", email: "new@example.com", created_by: ME });
  });
  it("saving a member's current role is a clear no-op, not a permission error (the reported owner bug)", async () => {
    state.roles = { [ME]: "owner" };
    const r = await changeMemberRole(ORG, ME, null, fd({ role: "owner" }));
    expect(r?.error).toBeUndefined();
    expect(r?.message).toMatch(/No change/);
    expect(state.writes).toEqual([]);
  });
  it("the only owner cannot demote or remove themselves, with an explanation", async () => {
    state.roles = { [ME]: "owner" };
    state.rows.organization_members = [{ user_id: ME, role: "owner", email: "me@example.com" }];
    expect((await changeMemberRole(ORG, ME, null, fd({ role: "admin" })))?.error).toMatch(/at least one owner/);
    expect((await removeMember(ORG, ME))?.error).toMatch(/at least one owner/);
    expect(state.writes).toEqual([]);
  });
  it("with a second owner, an owner may step down", async () => {
    state.roles = { [ME]: "owner", [OTHER]: "owner" };
    state.rows.organization_members = [{ user_id: ME, role: "owner" }, { user_id: OTHER, role: "owner" }];
    expect((await changeMemberRole(ORG, ME, null, fd({ role: "admin" })))?.message).toMatch(/Role updated/);
    expect(state.writes).toEqual([{ table: "organization_members", op: "update", values: { role: "admin" } }]);
  });
  it("invites are refused for your own email, an existing member, or an email with an open invite", async () => {
    state.roles = { [ME]: "owner" };
    state.rows.organization_members = [{ organization_id: ORG, email: "member@example.com" }];
    state.rows.organization_invites = [{ id: "i1", organization_id: ORG, email: "pending@example.com", used_at: null }];
    expect((await createInvite(ORG, null, fd({ role: "viewer", email: "ME@example.com", days: "7" })))?.error).toMatch(/your own email/);
    expect((await createInvite(ORG, null, fd({ role: "viewer", email: "Member@Example.com", days: "7" })))?.error).toMatch(/already a member/);
    expect((await createInvite(ORG, null, fd({ role: "viewer", email: "pending@example.com", days: "7" })))?.error).toMatch(/open invitation/);
    expect(state.writes).toEqual([]);
    expect((await createInvite(ORG, null, fd({ role: "viewer", email: "fresh@example.com", days: "7" })))?.message).toMatch(/after confirming that address/);
    expect((await createInvite(ORG, null, fd({ role: "viewer", email: "", days: "7" })))?.message).toMatch(/share it privately/);
  });
  it("if the database refuses (0 rows, as RLS would), the action reports failure instead of success", async () => {
    state.roles = { [ME]: "owner", [OTHER]: "viewer" };
    state.writeReturnsRows = false;
    expect((await renameOrganization(ORG, null, fd({ name: "New name" })))?.error).toMatch(/permission/);
    expect((await changeMemberRole(ORG, OTHER, null, fd({ role: "recruiter" })))?.error).toMatch(/permission/);
  });
});

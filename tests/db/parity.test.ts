import { describe, it, expect, beforeAll } from "vitest";
import { createHash, randomBytes } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { freshDb, addUser, as } from "./harness";
import { ROLES, canChangeRole, canRemove, invitableRoles, type Role } from "@/lib/auth/permissions";

/**
 * Proves the server-side permission rules (lib/auth/permissions.ts) and the database policies agree for
 * EVERY combination. If someone loosens one layer, this test fails.
 */
const ACTOR = { id: "d0000000-0000-4000-8000-000000000001" };
const TARGET = { id: "d0000000-0000-4000-8000-000000000002" };
const ANCHOR = { id: "d0000000-0000-4000-8000-000000000003" }; // keeps an extra owner so the last-owner rule never interferes
let db: PGlite;
let org = "";

async function setRoles(actor: Role, target: Role) {
  await db.query("delete from public.organization_members where organization_id = $1 and user_id <> $2", [org, ANCHOR.id]);
  await db.query("insert into public.organization_members (organization_id, user_id, role) values ($1, $2, $3), ($1, $4, $5)", [org, ACTOR.id, actor, TARGET.id, target]);
}
async function attempt(sql: string, params: unknown[]): Promise<boolean> {
  try {
    return (await as(db, ACTOR, sql, params, false)).affectedRows === 1; // rolled back: state stays as set
  } catch {
    return false;
  }
}

beforeAll(async () => {
  db = await freshDb();
  for (const u of [ACTOR, TARGET, ANCHOR]) await addUser(db, u.id, `${u.id.slice(-2)}@example.com`);
  org = (await as<{ id: string }>(db, ANCHOR, "select public.create_organization('Parity Org') as id")).rows[0].id;
});

describe("app permission rules match database policies", () => {
  it("role changes: all 5 x 5 x 4 combinations agree", async () => {
    const mismatches: string[] = [];
    for (const actor of ROLES) for (const from of ROLES) for (const to of ROLES) {
      if (from === to) continue;
      await setRoles(actor, from);
      const dbAllows = await attempt("update public.organization_members set role = $1 where organization_id = $2 and user_id = $3", [to, org, TARGET.id]);
      if (dbAllows !== canChangeRole(actor, from, to)) mismatches.push(`${actor}: ${from}->${to} db=${dbAllows}`);
    }
    expect(mismatches).toEqual([]);
  });

  it("removals (others and self): all combinations agree", async () => {
    const mismatches: string[] = [];
    for (const actor of ROLES) for (const target of ROLES) {
      await setRoles(actor, target);
      const other = await attempt("delete from public.organization_members where organization_id = $1 and user_id = $2", [org, TARGET.id]);
      if (other !== canRemove(actor, target, false)) mismatches.push(`${actor} removes ${target} db=${other}`);
      const self = await attempt("delete from public.organization_members where organization_id = $1 and user_id = $2", [org, ACTOR.id]);
      if (self !== canRemove(actor, actor, true)) mismatches.push(`${actor} leaves db=${self}`);
    }
    expect(mismatches).toEqual([]);
  });

  it("invitations: every actor role x invited role agrees", async () => {
    const mismatches: string[] = [];
    for (const actor of ROLES) for (const invited of ROLES) {
      await setRoles(actor, "viewer");
      const h = createHash("sha256").update(randomBytes(32)).digest("hex");
      const dbAllows = await attempt(
        "insert into public.organization_invites (organization_id, role, token_hash, expires_at, created_by) values ($1, $2, $3, now() + interval '1 day', $4)",
        [org, invited, h, ACTOR.id]);
      if (dbAllows !== invitableRoles(actor).includes(invited)) mismatches.push(`${actor} invites ${invited} db=${dbAllows}`);
    }
    expect(mismatches).toEqual([]);
  });
});

import "server-only";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { authConfigured } from "@/lib/supabase/env";
import { can, isRole, type Action, type Role } from "./permissions";

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface SessionUser { id: string; email: string | null }

/** Verified identity from the JWT (signature checked by getClaims). Null when signed out. */
export async function currentUser(): Promise<SessionUser | null> {
  if (!authConfigured()) return null; // demo-only deployment: nobody is signed in
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getClaims();
  if (error || !data?.claims?.sub) return null;
  return { id: data.claims.sub, email: (data.claims.email as string | undefined) ?? null };
}

export async function requireUser(next = "/orgs"): Promise<SessionUser> {
  const user = await currentUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(next)}`);
  return user;
}

export class AuthzError extends Error {
  constructor(public code: "unauthenticated" | "not_member" | "forbidden", message: string) {
    super(message);
    this.name = "AuthzError";
  }
}

/** The caller's role in an organization, read through RLS (a non-member simply gets null). */
export async function membershipRole(orgId: string): Promise<Role | null> {
  if (!UUID_RE.test(orgId)) return null;
  const user = await currentUser();
  if (!user) return null;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("organization_members")
    .select("role")
    .eq("organization_id", orgId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (error) throw new Error(`Membership lookup failed: ${error.message}`);
  return isRole(data?.role) ? data.role : null;
}

/** Server-side authorization gate used by every mutation. RLS enforces the same rule again in the database. */
export async function authorize(orgId: string, action: Action) {
  const user = await currentUser();
  if (!user) throw new AuthzError("unauthenticated", "Please sign in again.");
  const role = await membershipRole(orgId);
  if (!role) throw new AuthzError("not_member", "You are not a member of this organization.");
  if (!can(role, action)) throw new AuthzError("forbidden", "Your role does not allow this action.");
  return { supabase: await createClient(), user, role };
}

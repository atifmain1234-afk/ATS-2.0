"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { authorize, currentUser, UUID_RE } from "@/lib/auth/session";
import { canChangeRole, canRemove, invitableRoles, isRole, type Role } from "@/lib/auth/permissions";
import { isWellFormedToken, newInviteToken } from "@/lib/auth/invite-token";
import { toUserError, type ActionResult } from "@/lib/auth/action-result";

const OrgName = z.string().trim().min(2, "Use at least 2 characters.").max(80, "Use at most 80 characters.");
const Template = z.enum(["corporate", "campus"]);

async function origin() {
  const { headers } = await import("next/headers");
  const fixed = process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "");
  if (fixed) return fixed;
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  return `${h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https")}://${host}`;
}

export async function createOrganization(_: ActionResult, form: FormData): Promise<ActionResult> {
  const name = OrgName.safeParse(form.get("name"));
  const template = Template.safeParse(form.get("template"));
  if (!name.success) return { error: name.error.issues[0].message };
  if (!template.success) return { error: "Choose a workspace template." };
  if (!(await currentUser())) return { error: "Please sign in again." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("create_organization", { p_name: name.data, p_template: template.data });
  if (error) return { error: toUserError(error, "createOrganization") };
  redirect(`/orgs/${data}`);
}

export async function renameOrganization(orgId: string, _: ActionResult, form: FormData): Promise<ActionResult> {
  const name = OrgName.safeParse(form.get("name"));
  if (!name.success) return { error: name.error.issues[0].message };
  try {
    const { supabase } = await authorize(orgId, "org.rename");
    const { data, error } = await supabase.from("organizations").update({ name: name.data }).eq("id", orgId).select("id");
    if (error) throw error;
    if (!data?.length) return { error: "You don't have permission to do that." };
  } catch (e) {
    return { error: toUserError(e, "renameOrganization") };
  }
  revalidatePath(`/orgs/${orgId}`);
  return { message: "Organization renamed." };
}

export async function deleteOrganization(orgId: string, _: ActionResult, form: FormData): Promise<ActionResult> {
  try {
    const { supabase } = await authorize(orgId, "org.delete");
    const { data: org } = await supabase.from("organizations").select("name").eq("id", orgId).single();
    if (!org || form.get("confirm") !== org.name) return { error: "Type the organization name exactly to confirm." };
    const { data, error } = await supabase.from("organizations").delete().eq("id", orgId).select("id");
    if (error) throw error;
    if (!data?.length) return { error: "You don't have permission to do that." };
  } catch (e) {
    return { error: toUserError(e, "deleteOrganization") };
  }
  redirect("/orgs?deleted=1");
}

const InviteInput = z.object({
  role: z.string(),
  email: z.union([z.literal(""), z.string().trim().toLowerCase().email("Enter a valid email or leave it empty.").max(254)]),
  days: z.coerce.number().int().min(1).max(30),
});

export async function createInvite(orgId: string, _: ActionResult, form: FormData): Promise<ActionResult> {
  const parsed = InviteInput.safeParse({ role: form.get("role"), email: form.get("email") ?? "", days: form.get("days") ?? 7 });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  try {
    const { supabase, user, role } = await authorize(orgId, "members.invite");
    const wanted = parsed.data.role;
    if (!isRole(wanted) || !invitableRoles(role).includes(wanted)) return { error: "Your role cannot invite people with that role." };
    const { token, hash } = newInviteToken();
    const { error } = await supabase.from("organization_invites").insert({
      organization_id: orgId, role: wanted, email: parsed.data.email || null, token_hash: hash,
      expires_at: new Date(Date.now() + parsed.data.days * 86_400_000).toISOString(), created_by: user.id,
    });
    if (error) throw error;
    revalidatePath(`/orgs/${orgId}`);
    // The raw token is returned once to the inviter and never stored.
    return { message: "Invitation created. Copy this link now; it will not be shown again.", link: `${await origin()}/invite/${token}` };
  } catch (e) {
    return { error: toUserError(e, "createInvite") };
  }
}

export async function revokeInvite(orgId: string, inviteId: string, _?: ActionResult): Promise<ActionResult> {
  if (!UUID_RE.test(inviteId)) return { error: "Unknown invitation." };
  try {
    const { supabase } = await authorize(orgId, "members.invite");
    const { data, error } = await supabase.from("organization_invites").delete().eq("id", inviteId).eq("organization_id", orgId).select("id");
    if (error) throw error;
    if (!data?.length) return { error: "Invitation not found." };
  } catch (e) {
    return { error: toUserError(e, "revokeInvite") };
  }
  revalidatePath(`/orgs/${orgId}`);
  return { message: "Invitation revoked." };
}

async function targetRole(supabase: Awaited<ReturnType<typeof createClient>>, orgId: string, userId: string): Promise<Role | null> {
  const { data } = await supabase.from("organization_members").select("role").eq("organization_id", orgId).eq("user_id", userId).maybeSingle();
  return isRole(data?.role) ? data.role : null;
}

export async function changeMemberRole(orgId: string, userId: string, _: ActionResult, form: FormData): Promise<ActionResult> {
  const to = form.get("role");
  if (!UUID_RE.test(userId) || !isRole(to)) return { error: "Invalid request." };
  try {
    const { supabase, role } = await authorize(orgId, "members.manage");
    const from = await targetRole(supabase, orgId, userId);
    if (!from) return { error: "Member not found." };
    if (!canChangeRole(role, from, to)) return { error: "Your role cannot make that change." };
    const { data, error } = await supabase.from("organization_members").update({ role: to }).eq("organization_id", orgId).eq("user_id", userId).select("user_id");
    if (error) throw error;
    if (!data?.length) return { error: "You don't have permission to do that." };
  } catch (e) {
    return { error: toUserError(e, "changeMemberRole") };
  }
  revalidatePath(`/orgs/${orgId}`);
  return { message: "Role updated." };
}

export async function removeMember(orgId: string, userId: string, _?: ActionResult): Promise<ActionResult> {
  if (!UUID_RE.test(userId)) return { error: "Invalid request." };
  let self = false;
  try {
    const { supabase, user, role } = await authorize(orgId, "org.view");
    self = user.id === userId;
    const target = await targetRole(supabase, orgId, userId);
    if (!target) return { error: "Member not found." };
    if (!canRemove(role, target, self)) return { error: "Your role cannot remove this member." };
    const { data, error } = await supabase.from("organization_members").delete().eq("organization_id", orgId).eq("user_id", userId).select("user_id");
    if (error) throw error;
    if (!data?.length) return { error: "You don't have permission to do that." };
  } catch (e) {
    return { error: toUserError(e, "removeMember") };
  }
  if (self) redirect("/orgs?left=1");
  revalidatePath(`/orgs/${orgId}`);
  return { message: "Member removed." };
}

export async function acceptInvite(token: string, _?: ActionResult): Promise<ActionResult> {
  if (!isWellFormedToken(token)) return { error: "This invitation link is not valid." };
  if (!(await currentUser())) return { error: "Please sign in again." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("accept_invite", { p_token: token });
  if (error) return { error: toUserError(error, "acceptInvite") };
  redirect(`/orgs/${data}`);
}

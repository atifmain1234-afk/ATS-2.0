"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { authorize, currentUser, UUID_RE } from "@/lib/auth/session";
import { ROLE_LABEL, SOLE_OWNER_MESSAGE, canRemove, invitableRoles, isRole, roleChangeDenial, type Role } from "@/lib/auth/permissions";
import { isWellFormedToken, newInviteToken } from "@/lib/auth/invite-token";
import { toUserError, type ActionResult } from "@/lib/auth/action-result";
import { removeFiles } from "@/lib/recruitment/deletion";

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
  revalidatePath(`/orgs/${orgId}`, "layout");
  return { message: "Organization renamed." };
}

export async function deleteOrganization(orgId: string, _: ActionResult, form: FormData): Promise<ActionResult> {
  try {
    const { supabase } = await authorize(orgId, "org.delete");
    const { data: org } = await supabase.from("organizations").select("name").eq("id", orgId).single();
    if (!org || form.get("confirm") !== org.name) return { error: "Type the organization name exactly to confirm." };
    // Private resume files are not covered by database cascades: remove them first.
    const docs = await supabase.from("candidate_documents").select("storage_path, status").eq("organization_id", orgId);
    if (docs.error) throw docs.error;
    await removeFiles(supabase, (docs.data ?? []).filter((d) => d.status !== "awaiting_upload").map((d) => d.storage_path));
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
    const email = parsed.data.email || null;
    if (email) {
      if (user.email?.toLowerCase() === email) return { error: "That is your own email address. You are already a member." };
      const { data: members, error: mErr } = await supabase.from("organization_members").select("email").eq("organization_id", orgId);
      if (mErr) throw mErr;
      if ((members ?? []).some((m: { email: string | null }) => m.email?.toLowerCase() === email)) {
        return { error: "That person is already a member of this organization." };
      }
      const { data: open, error: iErr } = await supabase.from("organization_invites").select("id")
        .eq("organization_id", orgId).eq("email", email).is("used_at", null).gt("expires_at", new Date().toISOString());
      if (iErr) throw iErr;
      if (open?.length) return { error: "An open invitation for this email already exists. Revoke it before creating a new one." };
    }
    const { token, hash } = newInviteToken();
    const { error } = await supabase.from("organization_invites").insert({
      organization_id: orgId, role: wanted, email, token_hash: hash,
      expires_at: new Date(Date.now() + parsed.data.days * 86_400_000).toISOString(), created_by: user.id,
    });
    if (error) throw error;
    revalidatePath(`/orgs/${orgId}`, "layout");
    // The raw token is returned once to the inviter and never stored.
    const note = email ? ` Only ${email} can use it, after confirming that address.` : " Anyone holding it can join, so share it privately.";
    return { message: `Invitation created. Copy this link now; it will not be shown again.${note}`, link: `${await origin()}/invite/${token}` };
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
  revalidatePath(`/orgs/${orgId}`, "layout");
  return { message: "Invitation revoked." };
}

async function ownerCount(supabase: Awaited<ReturnType<typeof createClient>>, orgId: string): Promise<number> {
  const { data, error } = await supabase.from("organization_members").select("user_id").eq("organization_id", orgId).eq("role", "owner");
  if (error) throw error;
  return data?.length ?? 0;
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
    if (from === to) return { message: `No change: this member's role is already ${ROLE_LABEL[to]}.` };
    const denial = roleChangeDenial(role, from, to);
    if (denial) return { error: denial };
    if (from === "owner" && (await ownerCount(supabase, orgId)) <= 1) return { error: SOLE_OWNER_MESSAGE };
    const { data, error } = await supabase.from("organization_members").update({ role: to }).eq("organization_id", orgId).eq("user_id", userId).select("user_id");
    if (error) throw error;
    if (!data?.length) return { error: "You don't have permission to do that." };
  } catch (e) {
    return { error: toUserError(e, "changeMemberRole") };
  }
  revalidatePath(`/orgs/${orgId}`, "layout");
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
    if (target === "owner" && (await ownerCount(supabase, orgId)) <= 1) return { error: SOLE_OWNER_MESSAGE };
    const { data, error } = await supabase.from("organization_members").delete().eq("organization_id", orgId).eq("user_id", userId).select("user_id");
    if (error) throw error;
    if (!data?.length) return { error: "You don't have permission to do that." };
  } catch (e) {
    return { error: toUserError(e, "removeMember") };
  }
  if (self) redirect("/orgs?left=1");
  revalidatePath(`/orgs/${orgId}`, "layout");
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

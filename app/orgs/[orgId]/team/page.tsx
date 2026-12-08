import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { membershipRole, requireUser, UUID_RE } from "@/lib/auth/session";
import { ROLE_LABEL, can, invitableRoles, isRole, memberControls, type Role } from "@/lib/auth/permissions";
import { changeMemberRole, createInvite, deleteOrganization, removeMember, renameOrganization, revokeInvite } from "../../actions";
import ActionForm, { Submit } from "@/components/auth/ActionForm";
import { Field } from "@/components/auth/Field";
import { PageHeader } from "@/components/ui";

// Auth state and configuration are per request; never prerender.
export const dynamic = "force-dynamic";


export const metadata = { title: "Team and settings" };

type Member = { user_id: string; role: string; email: string | null; created_at: string };
type Invite = { id: string; role: string; email: string | null; created_at: string; expires_at: string; used_at: string | null; status: "open" | "used" | "expired" };

async function loadInvites(supabase: Awaited<ReturnType<typeof createClient>>, orgId: string): Promise<Invite[]> {
  const { data, error } = await supabase.from("organization_invites")
    .select("id, role, email, created_at, expires_at, used_at").eq("organization_id", orgId).order("created_at", { ascending: false }).limit(50);
  if (error) throw new Error(`Could not load invitations: ${error.message}`);
  const now = Date.now();
  return ((data ?? []) as Omit<Invite, "status">[]).map((i) => ({ ...i, status: i.used_at ? "used" : new Date(i.expires_at).getTime() <= now ? "expired" : "open" }));
}

export default async function TeamPage({ params }: { params: Promise<{ orgId: string }> }) {
  const { orgId } = await params;
  if (!UUID_RE.test(orgId)) notFound();
  const user = await requireUser(`/orgs/${orgId}`);
  const role = await membershipRole(orgId);
  if (!role) notFound(); // non-members learn nothing, not even that the organization exists

  const supabase = await createClient();
  const [{ data: org, error: e1 }, { data: members, error: e2 }] = await Promise.all([
    supabase.from("organizations").select("id, name, template, created_at").eq("id", orgId).single(),
    supabase.from("organization_members").select("user_id, role, email, created_at").eq("organization_id", orgId).order("created_at"),
  ]);
  if (e1 || e2 || !org) throw new Error(`Could not load organization: ${(e1 ?? e2)?.message ?? "not found"}`);
  const invites = can(role, "members.invite") ? await loadInvites(supabase, orgId) : [];
  const invitable = invitableRoles(role);
  const ownerCount = ((members ?? []) as Member[]).filter((m) => m.role === "owner").length;

  return (
    <div className="space-y-6">
      <PageHeader title="Team and settings" description="Members, roles, invitations and organization settings." />
      <section className="panel p-5" aria-labelledby="members">
        <h2 id="members" className="text-[15px] font-semibold text-fg">Members ({members?.length ?? 0})</h2>
        <ul className="mt-3 divide-y divide-line">
          {((members ?? []) as Member[]).map((m) => {
            const mRole = isRole(m.role) ? m.role : ("viewer" as Role);
            const self = m.user_id === user.id;
            const controls = memberControls(role, mRole, self, ownerCount);
            return (
              <li key={m.user_id} className="flex flex-wrap items-center gap-3 py-3 text-sm">
                <span className="min-w-0 flex-1 truncate text-fg">{m.email ?? "Unknown email"}{self && <span className="ml-2 text-sm text-muted">(you)</span>}</span>
                {controls.roleOptions.length > 0 ? (
                  <ActionForm action={changeMemberRole.bind(null, orgId, m.user_id)} inline className="flex items-center gap-2">
                    <select name="role" defaultValue={mRole} aria-label={`Role for ${m.email ?? "member"}`} className="rounded-lg border border-line-strong bg-surface px-2 py-1.5 text-sm text-fg">
                      {[mRole, ...controls.roleOptions].map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}{r === mRole ? " (current)" : ""}</option>)}
                    </select>
                    <Submit>Change role</Submit>
                  </ActionForm>
                ) : <span className="rounded-md border border-line-strong px-2 py-0.5 text-xs text-fg-2">{ROLE_LABEL[mRole]}</span>}
                {controls.note && <span className="basis-full text-sm text-muted">{controls.note}</span>}
                {controls.removable && (
                  <ActionForm action={removeMember.bind(null, orgId, m.user_id)} inline>
                    <Submit variant="danger">{self ? "Leave" : "Remove"}</Submit>
                  </ActionForm>
                )}
              </li>
            );
          })}
        </ul>
      </section>

      {invitable.length > 0 && (
        <section className="panel p-5" aria-labelledby="invite">
          <h2 id="invite" className="text-[15px] font-semibold text-fg">Invite a colleague</h2>
          <p className="mt-1 text-sm text-muted">Creates a single-use link. Share it privately. Only a hash of the token is stored, so the link is shown once.</p>
          <div className="mt-4">
            <ActionForm action={createInvite.bind(null, orgId)}>
              <div className="grid gap-3 sm:grid-cols-3">
                <label className="grid gap-1 text-xs text-muted">Role
                  <select name="role" defaultValue={invitable.includes("recruiter") ? "recruiter" : invitable[0]} className="rounded-lg border border-line-strong bg-surface px-3 py-2 text-sm text-fg">
                    {invitable.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
                  </select>
                </label>
                <Field label="Restrict to email (optional)" name="email" type="email" placeholder="name@company.com" hint="The invitee must confirm this address before accepting. Leave empty for a single-use link anyone holding it can use." />
                <Field label="Valid for (days)" name="days" type="number" min={1} max={30} defaultValue={7} />
              </div>
              <Submit variant="primary">Create invitation link</Submit>
            </ActionForm>
          </div>
          {invites.length > 0 && (
            <ul className="mt-5 divide-y divide-line text-sm">
              {invites.map((i) => {
                const status = i.status;
                return (
                  <li key={i.id} className="flex flex-wrap items-center gap-3 py-2.5">
                    <span className="flex-1 text-fg-2">{ROLE_LABEL[isRole(i.role) ? i.role : "viewer"]}{i.email ? ` · ${i.email}` : " · anyone with the link"}</span>
                    <span className={`text-xs ${status === "open" ? "text-ok" : "text-subtle"}`}>{status === "open" ? `expires ${new Date(i.expires_at).toLocaleDateString()}` : status}</span>
                    {status === "open" && <ActionForm action={revokeInvite.bind(null, orgId, i.id)} inline><Submit variant="danger">Revoke</Submit></ActionForm>}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      {can(role, "org.rename") && (
        <section className="panel p-5" aria-labelledby="settings">
          <h2 id="settings" className="text-[15px] font-semibold text-fg">Settings</h2>
          <div className="mt-3 max-w-md">
            <ActionForm action={renameOrganization.bind(null, orgId)}>
              <Field label="Organization name" name="name" defaultValue={org.name} required minLength={2} maxLength={80} />
              <Submit>Rename</Submit>
            </ActionForm>
          </div>
        </section>
      )}

      {can(role, "org.delete") && (
        <section className="panel border-bad/40 p-5" aria-labelledby="danger">
          <h2 id="danger" className="text-[15px] font-semibold text-bad">Delete organization</h2>
          <p className="mt-1 text-xs text-muted">Removes the organization and every membership and invitation in it. This cannot be undone.</p>
          <div className="mt-3 max-w-md">
            <ActionForm action={deleteOrganization.bind(null, orgId)}>
              <Field label={`Type "${org.name}" to confirm`} name="confirm" required autoComplete="off" />
              <Submit variant="danger">Delete permanently</Submit>
            </ActionForm>
          </div>
        </section>
      )}
    </div>
  );
}

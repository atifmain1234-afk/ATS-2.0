import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { membershipRole, requireUser, UUID_RE } from "@/lib/auth/session";
import { ROLE_HELP, ROLE_LABEL, can, invitableRoles, isRole, memberControls, type Role } from "@/lib/auth/permissions";
import { changeMemberRole, createInvite, deleteOrganization, removeMember, renameOrganization, revokeInvite } from "../actions";
import ActionForm, { Submit } from "@/components/auth/ActionForm";
import { Field } from "@/components/auth/Field";

// Auth state and configuration are per request; never prerender.
export const dynamic = "force-dynamic";


export const metadata = { title: "Organization · ATS 2.0" };

type Member = { user_id: string; role: string; email: string | null; created_at: string };
type Invite = { id: string; role: string; email: string | null; created_at: string; expires_at: string; used_at: string | null; status: "open" | "used" | "expired" };

async function loadInvites(supabase: Awaited<ReturnType<typeof createClient>>, orgId: string): Promise<Invite[]> {
  const { data, error } = await supabase.from("organization_invites")
    .select("id, role, email, created_at, expires_at, used_at").eq("organization_id", orgId).order("created_at", { ascending: false }).limit(50);
  if (error) throw new Error(`Could not load invitations: ${error.message}`);
  const now = Date.now();
  return ((data ?? []) as Omit<Invite, "status">[]).map((i) => ({ ...i, status: i.used_at ? "used" : new Date(i.expires_at).getTime() <= now ? "expired" : "open" }));
}

export default async function OrgPage({ params }: { params: Promise<{ orgId: string }> }) {
  const { orgId } = await params;
  if (!UUID_RE.test(orgId)) notFound();
  const user = await requireUser(`/orgs/${orgId}`);
  const role = await membershipRole(orgId);
  if (!role) notFound(); // non-members learn nothing, not even that the organization exists

  const supabase = await createClient();
  const [{ data: org, error: e1 }, { data: members, error: e2 }, { data: myOrgs }] = await Promise.all([
    supabase.from("organizations").select("id, name, template, created_at").eq("id", orgId).single(),
    supabase.from("organization_members").select("user_id, role, email, created_at").eq("organization_id", orgId).order("created_at"),
    supabase.from("organization_members").select("organizations ( id, name )").eq("user_id", user.id),
  ]);
  if (e1 || e2 || !org) throw new Error(`Could not load organization: ${(e1 ?? e2)?.message ?? "not found"}`);
  const invites = can(role, "members.invite") ? await loadInvites(supabase, orgId) : [];
  const others = ((myOrgs ?? []) as unknown as { organizations: { id: string; name: string } | null }[]).map((x) => x.organizations).filter((o): o is { id: string; name: string } => !!o && o.id !== orgId);
  const invitable = invitableRoles(role);
  const ownerCount = ((members ?? []) as Member[]).filter((m) => m.role === "owner").length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="label">{org.template === "campus" ? "Campus" : "Corporate"} workspace</p>
          <h1 className="mt-1 text-2xl font-semibold text-white">{org.name}</h1>
          <p className="mt-1 text-sm text-neutral-400">Your role: <span className="text-white">{ROLE_LABEL[role]}</span> · {ROLE_HELP[role]}</p>
        </div>
        {others.length > 0 && (
          <nav aria-label="Switch organization" className="text-sm">
            <p className="label mb-1">Switch organization</p>
            <ul className="flex flex-wrap gap-2">{others.map((o) => <li key={o.id}><Link className="btn" href={`/orgs/${o.id}`}>{o.name}</Link></li>)}</ul>
          </nav>
        )}
      </div>

      <p className="rounded-lg border border-ink-700 bg-ink-900 px-4 py-3 text-sm text-neutral-400">
        Vacancies, candidates and evaluations move into organization workspaces in Phase 2. Until then they run in the <Link className="text-white underline" href="/">public demo</Link>, which keeps data in your browser only.
      </p>

      <section className="panel p-5" aria-labelledby="members">
        <h2 id="members" className="text-sm font-semibold text-white">Members ({members?.length ?? 0})</h2>
        <ul className="mt-3 divide-y divide-ink-800">
          {((members ?? []) as Member[]).map((m) => {
            const mRole = isRole(m.role) ? m.role : ("viewer" as Role);
            const self = m.user_id === user.id;
            const controls = memberControls(role, mRole, self, ownerCount);
            return (
              <li key={m.user_id} className="flex flex-wrap items-center gap-3 py-3 text-sm">
                <span className="min-w-0 flex-1 truncate text-neutral-100">{m.email ?? "Unknown email"}{self && <span className="ml-2 text-xs text-neutral-500">(you)</span>}</span>
                {controls.roleOptions.length > 0 ? (
                  <ActionForm action={changeMemberRole.bind(null, orgId, m.user_id)} inline className="flex items-center gap-2">
                    <select name="role" defaultValue={mRole} aria-label={`Role for ${m.email ?? "member"}`} className="rounded-lg border border-ink-600 bg-ink-950 px-2 py-1.5 text-sm text-white">
                      {[mRole, ...controls.roleOptions].map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}{r === mRole ? " (current)" : ""}</option>)}
                    </select>
                    <Submit>Change role</Submit>
                  </ActionForm>
                ) : <span className="rounded-md border border-ink-600 px-2 py-0.5 text-xs text-neutral-300">{ROLE_LABEL[mRole]}</span>}
                {controls.note && <span className="basis-full text-xs text-neutral-500">{controls.note}</span>}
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
          <h2 id="invite" className="text-sm font-semibold text-white">Invite a colleague</h2>
          <p className="mt-1 text-xs text-neutral-500">Creates a single-use link. Share it privately. Only a hash of the token is stored, so the link is shown once.</p>
          <div className="mt-4">
            <ActionForm action={createInvite.bind(null, orgId)}>
              <div className="grid gap-3 sm:grid-cols-3">
                <label className="grid gap-1 text-xs text-neutral-400">Role
                  <select name="role" defaultValue={invitable.includes("recruiter") ? "recruiter" : invitable[0]} className="rounded-lg border border-ink-600 bg-ink-950 px-3 py-2 text-sm text-white">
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
            <ul className="mt-5 divide-y divide-ink-800 text-sm">
              {invites.map((i) => {
                const status = i.status;
                return (
                  <li key={i.id} className="flex flex-wrap items-center gap-3 py-2.5">
                    <span className="flex-1 text-neutral-300">{ROLE_LABEL[isRole(i.role) ? i.role : "viewer"]}{i.email ? ` · ${i.email}` : " · anyone with the link"}</span>
                    <span className={`text-xs ${status === "open" ? "text-ok" : "text-neutral-500"}`}>{status === "open" ? `expires ${new Date(i.expires_at).toLocaleDateString()}` : status}</span>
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
          <h2 id="settings" className="text-sm font-semibold text-white">Settings</h2>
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
          <h2 id="danger" className="text-sm font-semibold text-bad">Delete organization</h2>
          <p className="mt-1 text-xs text-neutral-400">Removes the organization and every membership and invitation in it. This cannot be undone.</p>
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

import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { membershipRole, requireUser, UUID_RE } from "@/lib/auth/session";
import { ROLE_HELP, ROLE_LABEL, can } from "@/lib/auth/permissions";

export const dynamic = "force-dynamic";

export default async function OrgLayout({ children, params }: { children: React.ReactNode; params: Promise<{ orgId: string }> }) {
  const { orgId } = await params;
  if (!UUID_RE.test(orgId)) notFound();
  const user = await requireUser(`/orgs/${orgId}`);
  const role = await membershipRole(orgId);
  if (!role) notFound(); // non-members learn nothing, not even that the organization exists
  const supabase = await createClient();
  const [{ data: org, error }, { data: myOrgs }] = await Promise.all([
    supabase.from("organizations").select("id, name, template").eq("id", orgId).single(),
    supabase.from("organization_members").select("organizations ( id, name )").eq("user_id", user.id),
  ]);
  if (error || !org) throw new Error(`Could not load organization: ${error?.message ?? "not found"}`);
  const others = ((myOrgs ?? []) as unknown as { organizations: { id: string; name: string } | null }[])
    .map((x) => x.organizations).filter((o): o is { id: string; name: string } => !!o && o.id !== orgId);
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="label">{org.template === "campus" ? "Campus" : "Corporate"} workspace</p>
          <h1 className="mt-1 text-2xl font-semibold text-white"><Link href={`/orgs/${orgId}`} className="hover:underline">{org.name}</Link></h1>
          <p className="mt-1 text-sm text-neutral-400">Your role: <span className="text-white">{ROLE_LABEL[role]}</span> · {ROLE_HELP[role]}</p>
        </div>
        {others.length > 0 && (
          <nav aria-label="Switch organization" className="text-sm">
            <p className="label mb-1">Switch organization</p>
            <ul className="flex flex-wrap gap-2">{others.map((o) => <li key={o.id}><Link className="btn" href={`/orgs/${o.id}`}>{o.name}</Link></li>)}</ul>
          </nav>
        )}
      </div>
      <nav aria-label="Workspace" className="flex flex-wrap gap-2 border-b border-ink-700 pb-3 text-sm">
        <Link href={`/orgs/${orgId}`} className="btn">{org.template === "campus" ? "Positions and drives" : "Vacancies"}</Link>
        <Link href={`/orgs/${orgId}/candidates`} className="btn">Candidates</Link>
        <Link href={`/orgs/${orgId}/insights`} className="btn">{org.template === "campus" ? "Placement readiness" : "Insights"}</Link>
        {can(role, "audit.view") && <Link href={`/orgs/${orgId}/audit`} className="btn">Audit history</Link>}
        <Link href={`/orgs/${orgId}/team`} className="btn">Team and settings</Link>
      </nav>
      {children}
    </div>
  );
}

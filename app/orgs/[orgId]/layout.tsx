import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { membershipRole, requireUser, UUID_RE } from "@/lib/auth/session";
import { ROLE_LABEL, can } from "@/lib/auth/permissions";
import { vocab } from "@/lib/recruitment/labels";
import { AppShell, type NavItem } from "@/components/shell/AppShell";

export const dynamic = "force-dynamic";
// Automated processing continues after a response for up to this long (see pipeline-actions.ts).
export const maxDuration = 300;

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
  const v = vocab(org.template);
  const base = `/orgs/${orgId}`;
  const primary: NavItem[] = [
    { key: "overview", href: base, label: "Overview" },
    { key: "vacancies", href: `${base}/vacancies`, label: v.vacancies },
    { key: "candidates", href: `${base}/candidates`, label: v.candidates },
    { key: "insights", href: `${base}/insights`, label: v.insights },
  ];
  const secondary: NavItem[] = [
    ...(can(role, "audit.view") ? [{ key: "audit" as const, href: `${base}/audit`, label: "Audit history" }] : []),
    { key: "team", href: `${base}/team`, label: "Team and settings" },
  ];
  return (
    <AppShell org={{ id: org.id, name: org.name, mode: v.mode }} others={others} user={{ email: user.email, role: ROLE_LABEL[role] }} primary={primary} secondary={secondary}>
      {children}
    </AppShell>
  );
}

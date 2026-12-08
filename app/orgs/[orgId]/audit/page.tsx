import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { membershipRole } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { describeEvent, type AuditRow } from "@/lib/recruitment/activity";
import { PageHeader } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Audit history" };

const LABEL: Record<string, string> = {
  vacancies: "Vacancy", rubric_versions: "Rubric version", candidates: "Candidate", candidate_documents: "Resume document", applications: "Application",
  evaluations: "Evaluation", criterion_assessments: "Reviewer score", hiring_decisions: "Hiring decision", repository_verifications: "Repository verification",
  ai_insights: "AI notes", organization_members: "Membership", organization_invites: "Invitation",
};

export default async function Audit({ params, searchParams }: { params: Promise<{ orgId: string }>; searchParams: Promise<{ before?: string }> }) {
  const { orgId } = await params;
  if (!can(await membershipRole(orgId), "audit.view")) notFound();
  const before = parseInt((await searchParams).before ?? "", 10);
  const supabase = await createClient();
  let q = supabase.from("audit_events").select("id, actor, action, entity, entity_id, detail, at").eq("organization_id", orgId).order("id", { ascending: false }).limit(50);
  if (Number.isFinite(before)) q = q.lt("id", before);
  const [ev, members] = await Promise.all([q, supabase.from("organization_members").select("user_id, email").eq("organization_id", orgId)]);
  if (ev.error || members.error) throw new Error(`Could not load audit history: ${(ev.error ?? members.error)!.message}`);
  const who = new Map((members.data ?? []).map((m) => [m.user_id, m.email as string | null]));
  const rows = ev.data ?? [];
  const label = (e: AuditRow) => describeEvent(e);
  return (
    <div className="space-y-6">
      <PageHeader title="Audit history" description="Recorded by the database for every change, including direct API calls. Entries hold identifiers and states, not candidate personal data. Visible to owners and admins." />
      <div className="panel overflow-x-auto">
        <table className="tbl">
          <thead><tr><th>When</th><th>What happened</th><th>Who</th><th>Details</th></tr></thead>
          <tbody>
            {rows.map((e) => (
              <tr key={e.id}>
                <td className="whitespace-nowrap text-fg-2">{new Date(e.at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}</td>
                <td className="text-fg">{label(e as AuditRow)}</td>
                <td className="text-fg-2">{e.actor ? who.get(e.actor) ?? "Former member" : "System"}</td>
                <td><details className="text-muted"><summary className="cursor-pointer">Show</summary><pre className="mt-1 max-w-md overflow-x-auto whitespace-pre-wrap font-mono text-xs">{JSON.stringify({ entity: LABEL[e.entity] ?? e.entity, id: e.entity_id, ...(e.detail as object) }, null, 1)}</pre></details></td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={4} className="py-6 text-center text-muted">No events{Number.isFinite(before) ? " before this point" : " yet"}.</td></tr>}
          </tbody>
        </table>
      </div>
      {rows.length === 50 && <Link className="btn" href={`?before=${rows[rows.length - 1].id}`}>Older events</Link>}
    </div>
  );
}

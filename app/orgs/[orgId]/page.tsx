import Link from "next/link";
import { Plus } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { membershipRole } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { vocab } from "@/lib/recruitment/labels";
import { describeEvent, type AuditRow } from "@/lib/recruitment/activity";
import { Badge, EmptyState, PageHeader, Section } from "@/components/ui";
import { ProcessingResumer } from "@/components/workspace/ProcessingResumer";

export const dynamic = "force-dynamic";
export const metadata = { title: "Overview" };

type Vac = { id: string; title: string; status: string; created_at: string };

export default async function Overview({ params }: { params: Promise<{ orgId: string }> }) {
  const { orgId } = await params;
  const role = await membershipRole(orgId); // the layout already enforced membership
  const supabase = await createClient();
  const [org, vacs, apps, evals, jobs, events] = await Promise.all([
    supabase.from("organizations").select("name, template").eq("id", orgId).single(),
    supabase.from("vacancies").select("id, title, status, created_at").eq("organization_id", orgId).order("created_at", { ascending: false }).limit(200),
    supabase.from("applications").select("id, vacancy_id, status").eq("organization_id", orgId).limit(5000),
    supabase.from("evaluations").select("application_id, created_at, provisional:result->provisional").eq("organization_id", orgId).eq("signed", true).order("created_at", { ascending: false }).limit(5000),
    supabase.from("processing_jobs").select("stage").eq("organization_id", orgId).in("stage", ["queued", "reading", "verifying", "scoring", "notes", "attention"]).limit(2000),
    can(role, "audit.view") ? supabase.from("audit_events").select("id, actor, action, entity, entity_id, detail, at").eq("organization_id", orgId).order("id", { ascending: false }).limit(8) : Promise.resolve({ data: [], error: null }),
  ]);
  for (const r of [org, vacs, apps, evals, jobs, events]) if (r.error) throw new Error(`Could not load the workspace: ${r.error.message}`);
  const v = vocab(org.data!.template);
  const vacancies = (vacs.data ?? []) as Vac[];
  const open = vacancies.filter((x) => x.status === "open");
  const applications = apps.data ?? [];
  const latest = new Map<string, boolean>();
  for (const e of (evals.data ?? []) as { application_id: string; provisional: boolean | null }[]) if (!latest.has(e.application_id)) latest.set(e.application_id, !!e.provisional);
  const underReview = applications.filter((a) => ["new", "shortlisted", "interview", "on_hold"].includes(a.status)).length;
  const pending = applications.filter((a) => latest.get(a.id) && !["rejected", "selected"].includes(a.status)).length;
  const shortlisted = applications.filter((a) => a.status === "shortlisted" || a.status === "interview").length;
  const processing = (jobs.data ?? []).filter((j) => j.stage !== "attention").length;
  const attention = (jobs.data ?? []).filter((j) => j.stage === "attention").length;
  const perVac = new Map<string, number>();
  for (const a of applications) perVac.set(a.vacancy_id, (perVac.get(a.vacancy_id) ?? 0) + 1);
  const manage = can(role, "vacancies.manage");

  const metrics = [
    { label: `Active ${v.vacancies.toLowerCase()}`, value: open.length },
    { label: "Under review", value: underReview },
    { label: "Assessments incomplete", value: pending },
    { label: "Shortlisted or interviewing", value: shortlisted },
  ];
  const next: { text: string; href: string }[] = [];
  if (attention) next.push({ text: `${attention} resume${attention > 1 ? "s need" : " needs"} attention`, href: `/orgs/${orgId}/vacancies` });
  if (processing) next.push({ text: `${processing} resume${processing > 1 ? "s are" : " is"} being processed`, href: `/orgs/${orgId}/vacancies` });
  if (pending) next.push({ text: `${pending} candidate${pending > 1 ? "s have" : " has"} criteria waiting for a reviewer`, href: `/orgs/${orgId}/candidates` });

  return (
    <div className="space-y-8">
      <ProcessingResumer orgId={orgId} />
      <PageHeader title="Overview" description={org.data!.name}
        actions={manage && <Link href={`/orgs/${orgId}/vacancies/new`} className="btn btn-primary"><Plus size={16} aria-hidden="true" />{v.newVacancy}</Link>} />

      {vacancies.length === 0 ? (
        <EmptyState title={`Set up your first ${v.vacancy}`} action={manage && <Link href={`/orgs/${orgId}/vacancies/new`} className="btn btn-primary">{v.newVacancy}</Link>}>
          <ol className="mt-3 grid gap-1 text-left sm:mx-auto sm:w-fit">
            <li>1. Create a {v.vacancy} from a ready-made set of assessment criteria.</li>
            <li>2. Upload resumes as PDFs. Each one is read, checked against linked code and assessed automatically.</li>
            <li>3. Review the ranked candidates, add reviewer scores and record decisions.</li>
          </ol>
        </EmptyState>
      ) : (
        <>
          <dl className="grid grid-cols-2 overflow-hidden rounded-lg border border-line bg-surface md:grid-cols-4">
            {metrics.map((m, i) => (
              <div key={m.label} className={`px-4 py-3.5 ${i % 2 ? "border-l border-line" : ""} ${i >= 2 ? "border-t border-line md:border-t-0" : ""} ${i === 2 ? "md:border-l" : ""}`}>
                <dt className="text-sm text-muted">{m.label}</dt>
                <dd className="num mt-0.5 text-2xl font-semibold text-fg">{m.value}</dd>
              </div>
            ))}
          </dl>

          {next.length > 0 && (
            <Section title="Needs your attention">
              <ul className="panel divide-y divide-line">
                {next.map((n) => <li key={n.text}><Link href={n.href} className="flex items-center justify-between px-4 py-3 text-sm text-fg hover:bg-sunken">{n.text}<span className="text-muted">Open</span></Link></li>)}
              </ul>
            </Section>
          )}

          <div className="grid gap-8 xl:grid-cols-[minmax(0,1fr)_340px]">
            <Section title={v.vacancies} actions={<Link href={`/orgs/${orgId}/vacancies`} className="link text-sm">View all</Link>}>
              <div className="panel overflow-x-auto">
                <table className="tbl">
                  <thead><tr><th>Title</th><th className="text-right">Candidates</th><th>Status</th></tr></thead>
                  <tbody>
                    {vacancies.slice(0, 8).map((x) => (
                      <tr key={x.id} className="hover:bg-sunken/50">
                        <td><Link href={`/orgs/${orgId}/vacancies/${x.id}`} className="font-medium text-fg hover:underline">{x.title}</Link></td>
                        <td className="num text-right text-fg-2">{perVac.get(x.id) ?? 0}</td>
                        <td>{x.status === "open" ? <Badge tone="ok">Open</Badge> : <Badge tone="dim">Archived</Badge>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Section>
            {can(role, "audit.view") && (
              <Section title="Recent activity" actions={<Link href={`/orgs/${orgId}/audit`} className="link text-sm">Audit history</Link>}>
                {(events.data ?? []).length === 0 ? <p className="text-sm text-muted">No activity yet.</p> : (
                  <ul className="panel divide-y divide-line">
                    {((events.data ?? []) as AuditRow[]).map((e) => (
                      <li key={e.id} className="px-4 py-2.5 text-sm"><p className="text-fg">{describeEvent(e)}</p><p className="text-xs text-muted">{new Date(e.at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}</p></li>
                    ))}
                  </ul>
                )}
              </Section>
            )}
          </div>
        </>
      )}
    </div>
  );
}

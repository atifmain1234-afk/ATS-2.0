import Link from "next/link";
import { notFound } from "next/navigation";
import { Upload } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { membershipRole, UUID_RE } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { loadVacancy } from "@/lib/recruitment/queries";
import { vocab } from "@/lib/recruitment/labels";
import { Badge, PageHeader } from "@/components/ui";
import { VacancyTabs } from "@/components/workspace/VacancyTabs";

export const dynamic = "force-dynamic";

export default async function VacancyLayout({ children, params }: { children: React.ReactNode; params: Promise<{ orgId: string; vacancyId: string }> }) {
  const { orgId, vacancyId } = await params;
  if (!UUID_RE.test(vacancyId)) notFound();
  const supabase = await createClient();
  const [vac, role] = await Promise.all([loadVacancy(supabase, orgId, vacancyId), membershipRole(orgId)]);
  const v = vocab(vac.template);
  const base = `/orgs/${orgId}/vacancies/${vacancyId}`;
  const open = vac.status === "open";
  return (
    <div className="space-y-6">
      <PageHeader
        meta={<><Link href={`/orgs/${orgId}/vacancies`} className="hover:text-fg">{v.vacancies}</Link><span aria-hidden="true">/</span>{open ? <Badge tone="ok">Open</Badge> : <Badge tone="dim">Archived</Badge>}</>}
        title={vac.title}
        description={vac.rubric ? `Assessed on criteria version ${vac.rubric.version}.` : "No assessment criteria yet."}
        actions={<>
          {can(role, "reports.export") && <a className="btn" href={`${base}/export?format=csv`}>Export CSV</a>}
          {can(role, "candidates.upload") && open && <a className="btn btn-primary" href={`${base}#upload`}><Upload size={15} aria-hidden="true" />Upload resumes</a>}
        </>}
      />
      <VacancyTabs base={base} />
      {children}
    </div>
  );
}

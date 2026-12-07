import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { UUID_RE } from "@/lib/auth/session";
import { loadVacancy } from "@/lib/recruitment/queries";
import { vocab } from "@/lib/recruitment/labels";

export const dynamic = "force-dynamic";

export default async function VacancyLayout({ children, params }: { children: React.ReactNode; params: Promise<{ orgId: string; vacancyId: string }> }) {
  const { orgId, vacancyId } = await params;
  if (!UUID_RE.test(vacancyId)) notFound();
  const vac = await loadVacancy(await createClient(), orgId, vacancyId);
  const v = vocab(vac.template);
  const base = `/orgs/${orgId}/vacancies/${vacancyId}`;
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="label"><Link href={`/orgs/${orgId}`} className="hover:underline">{v.vacancies}</Link> / {vac.status === "archived" ? "archived" : "open"}</p>
          <h2 className="mt-1 truncate text-xl font-semibold text-white">{vac.title}</h2>
          <p className="mt-1 text-xs text-neutral-500">{vac.rubric ? `Rubric version ${vac.rubric.version}` : "No rubric yet"}</p>
        </div>
        <nav aria-label={`${v.vacancy} sections`} className="flex gap-2 text-sm">
          <Link href={base} className="btn">Candidates</Link>
          <Link href={`${base}/rubric`} className="btn">Rubric and details</Link>
        </nav>
      </div>
      {children}
    </div>
  );
}

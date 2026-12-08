import Link from "next/link";
import { Plus } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { membershipRole } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { vocab } from "@/lib/recruitment/labels";
import { Badge, EmptyState, PageHeader } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Vacancies" };

export default async function Vacancies({ params, searchParams }: { params: Promise<{ orgId: string }>; searchParams: Promise<{ show?: string }> }) {
  const { orgId } = await params;
  const show = (await searchParams).show === "archived" ? "archived" : "open";
  const role = await membershipRole(orgId);
  const supabase = await createClient();
  const [org, vacs, apps, decs] = await Promise.all([
    supabase.from("organizations").select("template").eq("id", orgId).single(),
    supabase.from("vacancies").select("id, title, status, created_at").eq("organization_id", orgId).order("created_at", { ascending: false }).limit(500),
    supabase.from("applications").select("vacancy_id, status").eq("organization_id", orgId).limit(10000),
    supabase.from("processing_jobs").select("vacancy_id, stage").eq("organization_id", orgId).in("stage", ["queued", "reading", "verifying", "scoring", "notes", "attention"]).limit(5000),
  ]);
  for (const r of [org, vacs, apps, decs]) if (r.error) throw new Error(`Could not load ${r.error.message}`);
  const v = vocab(org.data!.template);
  const all = vacs.data ?? [];
  const list = all.filter((x) => x.status === show);
  const stats = new Map<string, { total: number; shortlisted: number; processing: number; attention: number }>();
  const get = (id: string) => stats.get(id) ?? stats.set(id, { total: 0, shortlisted: 0, processing: 0, attention: 0 }).get(id)!;
  for (const a of apps.data ?? []) { const s = get(a.vacancy_id); s.total++; if (a.status === "shortlisted" || a.status === "interview" || a.status === "selected") s.shortlisted++; }
  for (const j of decs.data ?? []) { const s = get(j.vacancy_id); if (j.stage === "attention") s.attention++; else s.processing++; }
  const manage = can(role, "vacancies.manage");
  const fmt = (d: string) => new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

  return (
    <div className="space-y-6">
      <PageHeader title={v.vacancies} actions={manage && <Link href={`/orgs/${orgId}/vacancies/new`} className="btn btn-primary"><Plus size={16} aria-hidden="true" />{v.newVacancy}</Link>} />
      <div role="tablist" aria-label="Filter" className="flex gap-1 text-sm">
        {(["open", "archived"] as const).map((k) => (
          <Link key={k} role="tab" aria-selected={show === k} href={k === "open" ? "?" : "?show=archived"}
            className={`rounded-md px-3 py-1.5 ${show === k ? "bg-surface font-medium text-fg shadow-card ring-1 ring-line" : "text-muted hover:text-fg"}`}>
            {k === "open" ? "Open" : "Archived"} <span className="num text-muted">{all.filter((x) => x.status === k).length}</span>
          </Link>
        ))}
      </div>
      {list.length === 0 ? (
        <EmptyState title={show === "open" ? `No open ${v.vacancies.toLowerCase()}` : "Nothing archived"} action={show === "open" && manage && <Link href={`/orgs/${orgId}/vacancies/new`} className="btn btn-primary">{v.newVacancy}</Link>} />
      ) : (
        <div className="panel overflow-x-auto">
          <table className="tbl">
            <thead><tr><th>Title</th><th className="text-right">Candidates</th><th className="text-right">Shortlisted</th><th>Processing</th><th>Created</th></tr></thead>
            <tbody>
              {list.map((x) => {
                const s = get(x.id);
                return (
                  <tr key={x.id} className="hover:bg-sunken/50">
                    <td><Link href={`/orgs/${orgId}/vacancies/${x.id}`} className="font-medium text-fg hover:underline">{x.title}</Link></td>
                    <td className="num text-right">{s.total}</td>
                    <td className="num text-right">{s.shortlisted}</td>
                    <td>{s.attention ? <Badge tone="warn">{s.attention} need attention</Badge> : s.processing ? <Badge tone="accent">{s.processing} in progress</Badge> : <span className="text-muted">Up to date</span>}</td>
                    <td className="whitespace-nowrap text-muted">{fmt(x.created_at)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

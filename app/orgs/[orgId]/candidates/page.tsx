import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { searchCandidates, PAGE_SIZE } from "@/lib/recruitment/queries";
import { STATUS_LABEL, vocab } from "@/lib/recruitment/labels";
import { Badge, EmptyState, PageHeader } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Candidates" };

export default async function Candidates({ params, searchParams }: { params: Promise<{ orgId: string }>; searchParams: Promise<{ q?: string; status?: string; vacancy?: string; page?: string }> }) {
  const { orgId } = await params;
  const sp = await searchParams;
  const supabase = await createClient();
  const status = sp.status && STATUS_LABEL[sp.status] ? sp.status : undefined;
  const [vacs, org] = await Promise.all([
    supabase.from("vacancies").select("id, title").eq("organization_id", orgId).order("created_at", { ascending: false }).limit(200),
    supabase.from("organizations").select("template").eq("id", orgId).single(),
  ]);
  const v = vocab(org.data?.template ?? "corporate");
  if (vacs.error) throw new Error(`Could not load vacancies: ${vacs.error.message}`);
  const vacancyId = vacs.data?.some((v) => v.id === sp.vacancy) ? sp.vacancy : undefined;
  const page = Math.max(0, parseInt(sp.page ?? "0", 10) || 0);
  const res = await searchCandidates(supabase, orgId, { q: sp.q, status, vacancyId, page });
  const pages = Math.max(1, Math.ceil(res.total / PAGE_SIZE));
  const link = (p: number) => `?${new URLSearchParams({ ...(sp.q ? { q: sp.q } : {}), ...(status ? { status } : {}), ...(vacancyId ? { vacancy: vacancyId } : {}), page: String(p) })}`;
  const input = "input font-normal";
  const vacTitle = new Map((vacs.data ?? []).map((x) => [x.id, x.title as string]));
  return (
    <div className="space-y-6">
      <PageHeader title={v.candidates} description={`Everyone in this organization, across all ${v.vacancies.toLowerCase()}.`} />
      <form method="get" className="flex flex-wrap items-end gap-3" role="search">
        <label className="grid gap-1.5 text-sm font-medium text-fg">Name or email<input name="q" defaultValue={sp.q ?? ""} maxLength={60} className={`${input} w-64`} /></label>
        <label className="grid gap-1.5 text-sm font-medium text-fg">Status<select name="status" defaultValue={status ?? ""} className={`${input} w-48`}><option value="">Any</option>{Object.entries(STATUS_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <label className="grid gap-1.5 text-sm font-medium text-fg">{v.Vacancy}<select name="vacancy" defaultValue={vacancyId ?? ""} className={`${input} w-64`}><option value="">Any</option>{(vacs.data ?? []).map((x) => <option key={x.id} value={x.id}>{x.title}</option>)}</select></label>
        <button className="btn" type="submit">Search</button>
      </form>
      {res.rows.length === 0 ? <EmptyState title={sp.q || status || vacancyId ? "No candidates match" : "No candidates yet"}>{sp.q || status || vacancyId ? "Try a different name, status or vacancy." : `Upload resumes to a ${v.vacancy} to add candidates.`}</EmptyState> : (
        <div className="panel overflow-x-auto">
          <table className="tbl">
            <thead><tr><th>Name</th><th>Email</th><th>Applications</th></tr></thead>
            <tbody>
              {res.rows.map((c) => (
                <tr key={c.id}>
                  <td className="font-medium text-fg">{c.full_name}{c.corrected_at && <span className="ml-2"><Badge tone="dim">Corrected</Badge></span>}</td>
                  <td className="text-fg-2">{c.email ?? <span className="text-muted">None</span>}</td>
                  <td><span className="flex flex-wrap gap-2">{c.applications.map((a) => (
                    <Link key={a.id} href={`/orgs/${orgId}/vacancies/${a.vacancyId}/candidates/${a.id}`} className="inline-flex items-center gap-1.5 rounded border border-line px-2 py-0.5 text-sm text-fg-2 hover:border-accent hover:text-fg">
                      {a.vacancy || vacTitle.get(a.vacancyId)}<span className="text-muted">{STATUS_LABEL[a.status] ?? a.status}</span>
                    </Link>
                  ))}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-sm text-muted">{res.total} candidate{res.total === 1 ? "" : "s"}</p>
      {pages > 1 && <nav aria-label="Pages" className="flex items-center gap-3 text-sm">
        {page > 0 && <Link className="btn" href={link(page - 1)}>Previous</Link>}<span className="text-muted">Page {page + 1} of {pages}</span>{page + 1 < pages && <Link className="btn" href={link(page + 1)}>Next</Link>}
      </nav>}
    </div>
  );
}

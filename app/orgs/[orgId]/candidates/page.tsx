import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { searchCandidates, PAGE_SIZE } from "@/lib/recruitment/queries";
import { STATUS_LABEL } from "@/lib/recruitment/labels";

export const dynamic = "force-dynamic";
export const metadata = { title: "Candidates · ATS 2.0" };

export default async function Candidates({ params, searchParams }: { params: Promise<{ orgId: string }>; searchParams: Promise<{ q?: string; status?: string; vacancy?: string; page?: string }> }) {
  const { orgId } = await params;
  const sp = await searchParams;
  const supabase = await createClient();
  const status = sp.status && STATUS_LABEL[sp.status] ? sp.status : undefined;
  const vacs = await supabase.from("vacancies").select("id, title").eq("organization_id", orgId).order("created_at", { ascending: false }).limit(200);
  if (vacs.error) throw new Error(`Could not load vacancies: ${vacs.error.message}`);
  const vacancyId = vacs.data?.some((v) => v.id === sp.vacancy) ? sp.vacancy : undefined;
  const page = Math.max(0, parseInt(sp.page ?? "0", 10) || 0);
  const res = await searchCandidates(supabase, orgId, { q: sp.q, status, vacancyId, page });
  const pages = Math.max(1, Math.ceil(res.total / PAGE_SIZE));
  const link = (p: number) => `?${new URLSearchParams({ ...(sp.q ? { q: sp.q } : {}), ...(status ? { status } : {}), ...(vacancyId ? { vacancy: vacancyId } : {}), page: String(p) })}`;
  const input = "rounded-lg border border-ink-600 bg-ink-950 px-3 py-2 text-sm text-white";
  return (
    <div className="space-y-5">
      <form method="get" className="panel flex flex-wrap items-end gap-3 p-4" role="search">
        <label className="grid gap-1 text-xs text-neutral-400">Name or email<input name="q" defaultValue={sp.q ?? ""} maxLength={60} className={input} /></label>
        <label className="grid gap-1 text-xs text-neutral-400">Status<select name="status" defaultValue={status ?? ""} className={input}><option value="">Any</option>{Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label className="grid gap-1 text-xs text-neutral-400">Vacancy<select name="vacancy" defaultValue={vacancyId ?? ""} className={input}><option value="">Any</option>{(vacs.data ?? []).map((v) => <option key={v.id} value={v.id}>{v.title}</option>)}</select></label>
        <button className="btn" type="submit">Search</button>
      </form>
      <section className="panel p-5" aria-labelledby="res">
        <h2 id="res" className="text-sm font-semibold text-white">{res.total} candidate(s)</h2>
        <ul className="mt-3 divide-y divide-ink-800 text-sm">
          {res.rows.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center gap-3 py-2.5">
              <span className="min-w-0 flex-1 truncate text-white">{c.full_name}<span className="ml-2 text-xs text-neutral-500">{c.email ?? "no email"}{c.corrected_at ? " · corrected" : ""}</span></span>
              <span className="flex flex-wrap gap-2">{c.applications.map((a) => <Link key={a.id} className="rounded-md border border-ink-600 px-2 py-0.5 text-xs text-neutral-300 hover:border-white" href={`/orgs/${orgId}/vacancies/${a.vacancyId}/candidates/${a.id}`}>{a.vacancy}: {STATUS_LABEL[a.status] ?? a.status}</Link>)}</span>
            </li>
          ))}
          {res.rows.length === 0 && <li className="py-3 text-neutral-500">No candidates match.</li>}
        </ul>
        {pages > 1 && <nav aria-label="Pages" className="mt-4 flex items-center gap-3 text-sm">
          {page > 0 && <Link className="btn" href={link(page - 1)}>Previous</Link>}<span className="text-neutral-400">Page {page + 1} of {pages}</span>{page + 1 < pages && <Link className="btn" href={link(page + 1)}>Next</Link>}
        </nav>}
      </section>
    </div>
  );
}

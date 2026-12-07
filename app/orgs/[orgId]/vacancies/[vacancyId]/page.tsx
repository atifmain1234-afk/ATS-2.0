import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { membershipRole } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { loadRanking, loadVacancy } from "@/lib/recruitment/queries";
import { DOC_STATUS_LABEL, DOC_STATUS_TONE, STATUS_LABEL } from "@/lib/recruitment/labels";
import { evaluateVacancy } from "../../recruitment-actions";
import ActionForm, { Submit } from "@/components/auth/ActionForm";
import Uploader from "@/components/workspace/Uploader";
import RetryButton from "@/components/workspace/RetryButton";
import { deleteDocumentAction } from "../../workflow-actions";
import { LevelBadge } from "@/components/ui";
import type { Diagnostic } from "@/lib/pdf/layout";
import { MIN_RANK_COVERAGE, isRankable, rankReason } from "@/lib/engine/compare";

export const dynamic = "force-dynamic";
export const metadata = { title: "Candidates · ATS 2.0" };

type Doc = { id: string; file_name: string; status: string; error: string | null; diagnostics: Diagnostic[]; created_at: string; candidate_id: string | null };

export default async function VacancyCandidates({ params, searchParams }: { params: Promise<{ orgId: string; vacancyId: string }>; searchParams: Promise<{ status?: string }> }) {
  const { orgId, vacancyId } = await params;
  const statusFilter = (await searchParams).status;
  const supabase = await createClient();
  const [role, vac] = await Promise.all([membershipRole(orgId), loadVacancy(supabase, orgId, vacancyId)]);
  const [rows, docsRes] = await Promise.all([
    loadRanking(supabase, vacancyId, vac.rubric?.id ?? null),
    supabase.from("candidate_documents").select("id, file_name, status, error, diagnostics, created_at, candidate_id").eq("vacancy_id", vacancyId).order("created_at", { ascending: false }).limit(200),
  ]);
  if (docsRes.error) throw new Error(`Could not load documents: ${docsRes.error.message}`);
  const docs = (docsRes.data ?? []) as Doc[];
  const counts = new Map<string, number>();
  for (const r of rows) counts.set(r.status, (counts.get(r.status) ?? 0) + 1);
  const shown = statusFilter && STATUS_LABEL[statusFilter] ? rows.filter((r) => r.status === statusFilter) : rows;
  const ranked = shown.filter((r) => isRankable(r.current));
  const unranked = shown.filter((r) => !isRankable(r.current));
  const base = `/orgs/${orgId}/vacancies/${vacancyId}`;
  const open = vac.status === "open";

  return (
    <div className="space-y-6">
      {can(role, "candidates.upload") && open && <Uploader orgId={orgId} vacancyId={vacancyId} />}
      {!open && <p className="rounded-lg border border-ink-700 bg-ink-900 px-4 py-3 text-sm text-neutral-400">This vacancy is archived. Reopen it under “Rubric and details” to add candidates.</p>}

      {rows.length > 0 && (
        <nav aria-label="Pipeline" className="flex flex-wrap items-center gap-2 text-sm">
          <span className="label mr-1">Pipeline</span>
          <a href={base} className={`btn !py-1 ${!statusFilter ? "!border-white" : ""}`}>All <span className="font-mono">{rows.length}</span></a>
          {Object.keys(STATUS_LABEL).map((k) => counts.get(k) ? <a key={k} href={`${base}?status=${k}`} className={`btn !py-1 ${statusFilter === k ? "!border-white" : ""}`}>{STATUS_LABEL[k]} <span className="font-mono">{counts.get(k)}</span></a> : null)}
          {can(role, "reports.export") && <span className="ml-auto flex gap-2"><a className="btn !py-1" href={`${base}/export?format=csv`}>Export CSV</a><a className="btn !py-1" href={`${base}/export?format=json`}>Export JSON</a></span>}
        </nav>
      )}

      <section className="panel p-5" aria-labelledby="rank">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 id="rank" className="text-sm font-semibold text-white">Ranking on rubric version {vac.rubric?.version ?? "—"}</h2>
            <p className="mt-1 text-xs text-neutral-500">Score = awarded ÷ assessable points × 100, always read with its coverage (the share of the rubric that could be assessed). Only candidates with at least {MIN_RANK_COVERAGE}% coverage on the current rubric version are ranked; the rest are listed with what is missing, never as zero.</p>
          </div>
          {can(role, "evaluations.run") && rows.length > 0 && (
            <ActionForm action={evaluateVacancy.bind(null, orgId, vacancyId)} inline><Submit>Evaluate all on current rubric</Submit></ActionForm>
          )}
        </div>
        {rows.length === 0 ? <p className="mt-3 text-sm text-neutral-500">No candidates yet.</p> : (
          <form action={`${base}/compare`} method="get" className="mt-4">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] text-sm">
                <thead><tr className="text-left text-xs text-neutral-500">
                  <th className="py-2 pr-2 font-normal">Compare</th><th className="py-2 font-normal">#</th><th className="py-2 font-normal">Candidate</th>
                  <th className="py-2 font-normal">Score</th><th className="py-2 font-normal">Points</th><th className="py-2 font-normal">Coverage</th>
                  <th className="py-2 font-normal">Readiness</th><th className="py-2 font-normal">Status</th>
                </tr></thead>
                <tbody className="divide-y divide-ink-800">
                  {ranked.map((r, i) => (
                    <tr key={r.applicationId}>
                      <td className="py-2.5 pr-2"><input type="checkbox" name="id" value={r.applicationId} aria-label={`Compare ${r.name}`} /></td>
                      <td className="py-2.5 font-mono text-neutral-400">{i + 1}</td>
                      <td className="py-2.5"><Link className="text-white hover:underline" href={`${base}/candidates/${r.applicationId}`}>{r.name}</Link>
                        {r.documentStatus === "needs_review" && <span className="ml-2 text-xs text-warn">needs review</span>}</td>
                      <td className="py-2.5"><span className="font-mono text-lg text-white">{r.current!.normalised}</span><span className="ml-2 text-xs text-neutral-400">on {r.current!.coverage}%</span></td>
                      <td className="py-2.5 font-mono text-neutral-300">{r.current!.awarded}/{r.current!.assessable}</td>
                      <td className="py-2.5"><div className="h-1.5 w-24 overflow-hidden rounded bg-ink-700" role="meter" aria-label="Coverage" aria-valuenow={r.current!.coverage} aria-valuemin={0} aria-valuemax={100}><div className={`h-full ${r.current!.coverage >= 75 ? "bg-ok" : "bg-warn"}`} style={{ width: `${r.current!.coverage}%` }} /></div><span className="font-mono text-xs text-neutral-400">{r.current!.coverage}%</span></td>
                      <td className="py-2.5"><LevelBadge l={r.current!.potential} /></td>
                      <td className="py-2.5 text-neutral-300">{STATUS_LABEL[r.status] ?? r.status}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {ranked.length > 1 && <button type="submit" className="btn mt-3">Compare selected</button>}
            {unranked.length > 0 && (
              <div className="mt-5">
                <h3 className="label mb-2">Not ranked</h3>
                <ul className="divide-y divide-ink-800 text-sm">
                  {unranked.map((r) => (
                    <li key={r.applicationId} className="flex flex-wrap gap-3 py-2">
                      <Link className="flex-1 text-white hover:underline" href={`${base}/candidates/${r.applicationId}`}>{r.name}</Link>
                      <span className="text-xs text-neutral-400">{!r.current && r.olderVersionOnly ? "Evaluated on an older rubric version only. Evaluate again to rank." : rankReason(r.current)}{r.current?.normalised != null && <span className="ml-1 font-mono text-neutral-300">(current: {r.current.normalised} on {r.current.coverage}%)</span>}</span>
                      <span className="text-xs text-neutral-400">{STATUS_LABEL[r.status] ?? r.status}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </form>
        )}
      </section>

      <section className="panel p-5" aria-labelledby="docs">
        <h2 id="docs" className="text-sm font-semibold text-white">Uploaded resumes ({docs.length})</h2>
        {docs.length === 0 ? <p className="mt-2 text-sm text-neutral-500">None yet.</p> : (
          <ul className="mt-3 divide-y divide-ink-800 text-sm">
            {docs.map((d) => (
              <li key={d.id} className="py-2.5">
                <div className="flex flex-wrap items-center gap-3">
                  <a className="min-w-0 flex-1 truncate text-neutral-200 hover:underline" href={`/orgs/${orgId}/documents/${d.id}`} target="_blank" rel="noreferrer">{d.file_name}</a>
                  <span className={`text-xs font-medium ${DOC_STATUS_TONE[d.status] ?? ""}`}>{DOC_STATUS_LABEL[d.status] ?? d.status}</span>
                  {d.status === "failed" && can(role, "candidates.upload") && <RetryButton orgId={orgId} docId={d.id} />}
                  {["failed", "awaiting_upload", "duplicate"].includes(d.status) && can(role, "candidates.delete") && <ActionForm action={deleteDocumentAction.bind(null, orgId, vacancyId, d.id)} inline><Submit variant="danger">Delete</Submit></ActionForm>}
                </div>
                {d.error && <p className="mt-1 text-xs text-bad">{d.error}</p>}
                {d.status === "awaiting_upload" && <p className="mt-1 text-xs text-neutral-500">The file did not finish uploading. Choose the same file again to complete it.</p>}
                {d.diagnostics?.length > 0 && (
                  <details className="mt-1 text-xs text-neutral-500"><summary className="cursor-pointer">{d.diagnostics.length} note(s)</summary>
                    <ul className="mt-1 list-disc pl-5">{d.diagnostics.map((x, i) => <li key={i}>{x.message}</li>)}</ul></details>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

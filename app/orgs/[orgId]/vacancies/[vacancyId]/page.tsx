import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { membershipRole } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { loadRanking, loadVacancy, type RankingRow } from "@/lib/recruitment/queries";
import { DOC_STATUS_LABEL, STATUS_LABEL, vocab } from "@/lib/recruitment/labels";
import { MIN_RANK_COVERAGE, isRankable, likeForLike, rankReason } from "@/lib/engine/compare";
import type { CriterionResult } from "@/lib/engine/evaluate";
import type { Diagnostic } from "@/lib/pdf/layout";
import Uploader from "@/components/workspace/Uploader";
import { ProcessingPanel } from "@/components/workspace/ProcessingPanel";
import { ProcessingResumer } from "@/components/workspace/ProcessingResumer";
import { PerformanceChart, type Bar } from "@/components/workspace/PerformanceChart";
import { Badge, EmptyState, LevelBadge, Section } from "@/components/ui";
import ActionForm, { Submit } from "@/components/auth/ActionForm";
import { deleteDocumentAction } from "../../workflow-actions";
import { processingStatus } from "../../pipeline-actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Candidates" };

type Doc = { id: string; file_name: string; status: string; error: string | null; diagnostics: Diagnostic[]; created_at: string };

/** Short evidence status from the project-evidence criterion (never shown as a failure when unavailable). */
function evidenceOf(c: CriterionResult[] | undefined): { label: string; tone: "ok" | "warn" | "dim" | "accent" } | null {
  const p = c?.find((x) => x.id === "project_evidence");
  if (!p) return null;
  if (p.status === "scored") return { label: `Code evidence ${p.points}/${p.max}`, tone: (p.points ?? 0) >= p.max / 2 ? "ok" : "warn" };
  if (p.status === "pending") return { label: "Checking repositories", tone: "accent" };
  return { label: "No credited repository", tone: "dim" };
}

const cell = (c: CriterionResult | undefined) => {
  if (!c) return <span className="text-subtle">-</span>;
  if (c.status === "scored") return <span className="num text-fg">{c.points}<span className="text-muted">/{c.max}</span></span>;
  if (c.status === "pending") return <span className="text-muted" title={c.explanation}>Pending</span>;
  return <span className="text-subtle" title={c.missing ?? c.explanation}>Not available</span>;
};

export default async function VacancyDashboard({ params, searchParams }: { params: Promise<{ orgId: string; vacancyId: string }>; searchParams: Promise<{ status?: string; cmp?: string }> }) {
  const { orgId, vacancyId } = await params;
  const sp = await searchParams;
  const supabase = await createClient();
  const [role, vac] = await Promise.all([membershipRole(orgId), loadVacancy(supabase, orgId, vacancyId)]);
  const [rows, docsRes, progress] = await Promise.all([
    loadRanking(supabase, vacancyId, vac.rubric?.id ?? null),
    supabase.from("candidate_documents").select("id, file_name, status, error, diagnostics, created_at").eq("vacancy_id", vacancyId).order("created_at", { ascending: false }).limit(200),
    processingStatus(orgId, vacancyId),
  ]);
  if (docsRes.error) throw new Error(`Could not load documents: ${docsRes.error.message}`);
  const docs = (docsRes.data ?? []) as Doc[];
  const v = vocab(vac.template);
  const base = `/orgs/${orgId}/vacancies/${vacancyId}`;
  const open = vac.status === "open";
  const canUpload = can(role, "candidates.upload");

  const counts = new Map<string, number>();
  for (const r of rows) counts.set(r.status, (counts.get(r.status) ?? 0) + 1);
  const filter = sp.status && STATUS_LABEL[sp.status] ? sp.status : null;
  const shown = filter ? rows.filter((r) => r.status === filter) : rows;
  const ranked = shown.filter((r) => isRankable(r.current));
  const unranked = shown.filter((r) => !isRankable(r.current));

  // Standard competition ranking: equal score and coverage share a rank (1, 2, 2, 4).
  const rankOf = (i: number) => {
    let k = i;
    while (k > 0 && ranked[k - 1].current!.normalised === ranked[i].current!.normalised && ranked[k - 1].current!.coverage === ranked[i].current!.coverage) k--;
    return k + 1;
  };
  const lfl = likeForLike(ranked.map((r) => r.current!.criteria));
  const likeOk = lfl.criteria.length >= 2 && lfl.assessable >= 30;
  const bars: Bar[] = ranked.map((r, i) => ({
    id: r.applicationId, name: r.name, href: `${base}/candidates/${r.applicationId}`, rank: rankOf(i),
    score: r.current!.normalised!, like: likeOk ? lfl.scores[i] : null, coverage: r.current!.coverage,
    awarded: r.current!.awarded, assessable: r.current!.assessable, provisional: r.current!.provisional, status: STATUS_LABEL[r.status] ?? r.status,
  }));

  const cmpAll = sp.cmp === "all";
  const cmpRows: RankingRow[] = [...ranked, ...unranked.filter((r) => r.current)];
  const cmpShown = cmpAll ? cmpRows : cmpRows.slice(0, 8);
  const items = vac.rubric?.rubric.items ?? [];
  const attentionDocs = docs.filter((d) => ["failed", "needs_review", "awaiting_upload"].includes(d.status));

  return (
    <div className="space-y-8">
      <ProcessingResumer orgId={orgId} vacancyId={vacancyId} />
      {canUpload && open && <Uploader orgId={orgId} vacancyId={vacancyId} prominent={rows.length === 0 && docs.length === 0} />}
      {!open && <p className="rounded-md border border-line bg-surface px-4 py-3 text-sm text-muted">This {v.vacancy} is archived. Reopen it under “Assessment criteria and details” to add candidates.</p>}
      <ProcessingPanel orgId={orgId} vacancyId={vacancyId} initial={progress} canProcess={canUpload} base={base} />

      {rows.length === 0 ? (
        !canUpload || !open ? <EmptyState title="No candidates yet" /> : null
      ) : (
        <>
          {bars.length > 0 && (
            <Section title="Candidate performance" description={`Ranked automatically from stored assessments on criteria version ${vac.rubric?.version ?? "-"}. Scores support your review; they do not decide.`}>
              <PerformanceChart bars={bars} like={{ ok: likeOk, criteria: lfl.criteria, assessable: lfl.assessable }} scoreLabel={v.score} />
            </Section>
          )}

          <Section title={v.ranking} id="ranking"
            description={`Score = awarded ÷ assessable points × 100, always shown with coverage. Ranking needs at least ${MIN_RANK_COVERAGE}% coverage. Ties share a rank.`}
            actions={
              <nav aria-label="Filter by status" className="flex flex-wrap gap-1 text-sm">
                <Link href={base} className={`rounded-md px-2.5 py-1 ${!filter ? "bg-surface font-medium text-fg ring-1 ring-line" : "text-muted hover:text-fg"}`}>All <span className="num">{rows.length}</span></Link>
                {Object.keys(STATUS_LABEL).map((k) => counts.get(k) ? (
                  <Link key={k} href={`${base}?status=${k}`} className={`rounded-md px-2.5 py-1 ${filter === k ? "bg-surface font-medium text-fg ring-1 ring-line" : "text-muted hover:text-fg"}`}>{STATUS_LABEL[k]} <span className="num">{counts.get(k)}</span></Link>
                ) : null)}
              </nav>
            }>
            {ranked.length === 0 ? (
              <p className="panel px-4 py-6 text-center text-sm text-muted">No candidate has enough assessed criteria to rank yet. Candidates appear here as their assessments complete.</p>
            ) : (
              <div className="panel overflow-x-auto">
                <table className="tbl min-w-[860px]">
                  <thead>
                    <tr><th className="w-12 text-right">Rank</th><th>Candidate</th><th className="text-right">Score</th><th className="text-right">Points</th><th>Coverage</th><th>Evidence</th><th>Readiness</th><th>Status</th></tr>
                  </thead>
                  <tbody>
                    {ranked.map((r, i) => {
                      const ev = evidenceOf(r.current!.criteria);
                      return (
                        <tr key={r.applicationId} className="hover:bg-sunken/50">
                          <td className="num text-right text-muted">{rankOf(i)}</td>
                          <td><Link className="font-medium text-fg hover:underline" href={`${base}/candidates/${r.applicationId}`}>{r.name}</Link>{r.documentStatus === "needs_review" && <span className="ml-2"><Badge tone="warn">Check details</Badge></span>}</td>
                          <td className="num text-right text-base font-semibold text-fg">{r.current!.normalised}</td>
                          <td className="num text-right text-fg-2">{r.current!.awarded}/{r.current!.assessable}</td>
                          <td>
                            <div className="flex items-center gap-2">
                              <div className="h-1.5 w-20 overflow-hidden rounded-full bg-sunken" role="meter" aria-label="Coverage" aria-valuenow={r.current!.coverage} aria-valuemin={0} aria-valuemax={100}><div className="h-full bg-accent" style={{ width: `${r.current!.coverage}%` }} /></div>
                              <span className="num text-fg-2">{r.current!.coverage}%</span>
                            </div>
                          </td>
                          <td>{ev ? <Badge tone={ev.tone}>{ev.label}</Badge> : <span className="text-subtle">-</span>}</td>
                          <td><LevelBadge l={r.current!.potential} provisional={r.current!.provisional} /></td>
                          <td className="text-fg-2">{STATUS_LABEL[r.status] ?? r.status}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            {unranked.length > 0 && (
              <div className="mt-4">
                <h3 className="mb-2 text-sm font-medium text-fg">Not ranked yet <span className="font-normal text-muted">({unranked.length})</span></h3>
                <ul className="panel divide-y divide-line text-sm">
                  {unranked.map((r) => (
                    <li key={r.applicationId} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5">
                      <Link className="min-w-0 flex-1 truncate font-medium text-fg hover:underline" href={`${base}/candidates/${r.applicationId}`}>{r.name}</Link>
                      <span className="text-muted">{!r.current && r.olderVersionOnly ? "Being re-assessed on the current criteria." : !r.current ? "Assessment in progress." : rankReason(r.current)}</span>
                      <span className="text-fg-2">{STATUS_LABEL[r.status] ?? r.status}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </Section>

          {cmpRows.length > 0 && items.length > 0 && (
            <details className="group" id="comparison">
              <summary className="cursor-pointer list-none text-[15px] font-semibold text-fg [&::-webkit-details-marker]:hidden">
                <span className="mr-1.5 inline-block text-muted transition-transform group-open:rotate-90" aria-hidden="true">›</span>Criterion-by-criterion comparison
                <span className="ml-2 text-sm font-normal text-muted">{cmpRows.length} candidate{cmpRows.length > 1 ? "s" : ""}</span>
              </summary>
              <div className="panel mt-3 overflow-x-auto">
                <table className="tbl">
                  <thead>
                    <tr><th className="sticky left-0 z-[1] bg-sunken">Criterion</th>{cmpShown.map((r) => <th key={r.applicationId} className="min-w-[110px] text-right"><Link href={`${base}/candidates/${r.applicationId}`} className="hover:text-fg hover:underline">{r.name}</Link></th>)}</tr>
                  </thead>
                  <tbody>
                    {items.map((it) => (
                      <tr key={it.id}>
                        <td className="sticky left-0 z-[1] bg-surface"><span className="text-fg">{it.label}</span> <span className="text-muted">({it.max})</span></td>
                        {cmpShown.map((r) => <td key={r.applicationId} className="text-right">{cell(r.current?.criteria.find((c) => c.id === it.id))}</td>)}
                      </tr>
                    ))}
                    <tr className="bg-sunken/40">
                      <td className="sticky left-0 z-[1] bg-sunken font-medium text-fg">Score (coverage)</td>
                      {cmpShown.map((r) => <td key={r.applicationId} className="num text-right font-medium text-fg">{r.current?.normalised ?? "-"} <span className="font-normal text-muted">({r.current?.coverage ?? 0}%)</span></td>)}
                    </tr>
                    {likeOk && (
                      <tr>
                        <td className="sticky left-0 z-[1] bg-surface text-fg">Like-for-like score <span className="text-muted">({lfl.assessable} shared points)</span></td>
                        {cmpShown.map((r) => { const i = ranked.indexOf(r); return <td key={r.applicationId} className="num text-right text-fg">{i >= 0 ? lfl.scores[i] : <span className="text-subtle">-</span>}</td>; })}
                      </tr>
                    )}
                    <tr>
                      <td className="sticky left-0 z-[1] bg-surface text-fg">Status</td>
                      {cmpShown.map((r) => <td key={r.applicationId} className="text-right text-fg-2">{STATUS_LABEL[r.status] ?? r.status}</td>)}
                    </tr>
                  </tbody>
                </table>
              </div>
              {cmpRows.length > 8 && <p className="mt-2 text-sm"><Link className="link" href={cmpAll ? `${base}#comparison` : `${base}?cmp=all#comparison`}>{cmpAll ? "Show the top 8" : `Show all ${cmpRows.length}`}</Link></p>}
            </details>
          )}
        </>
      )}

      {docs.length > 0 && (
        <details className="group" open={attentionDocs.length > 0}>
          <summary className="cursor-pointer list-none text-[15px] font-semibold text-fg [&::-webkit-details-marker]:hidden">
            <span className="mr-1.5 inline-block text-muted transition-transform group-open:rotate-90" aria-hidden="true">›</span>Uploaded files
            <span className="ml-2 text-sm font-normal text-muted">{docs.length}{attentionDocs.length ? `, ${attentionDocs.length} need attention` : ""}</span>
          </summary>
          <ul className="panel mt-3 divide-y divide-line text-sm">
            {docs.map((d) => (
              <li key={d.id} className="px-4 py-2.5">
                <div className="flex flex-wrap items-center gap-3">
                  <a className="min-w-0 flex-1 truncate text-fg hover:underline" href={`/orgs/${orgId}/documents/${d.id}`} target="_blank" rel="noreferrer">{d.file_name}</a>
                  <Badge tone={d.status === "parsed" ? "ok" : d.status === "failed" ? "bad" : d.status === "duplicate" ? "dim" : d.status === "processing" ? "accent" : "warn"}>{DOC_STATUS_LABEL[d.status] ?? d.status}</Badge>
                  {["failed", "awaiting_upload", "duplicate"].includes(d.status) && can(role, "candidates.delete") && <ActionForm action={deleteDocumentAction.bind(null, orgId, vacancyId, d.id)} inline><Submit variant="danger">Delete file</Submit></ActionForm>}
                </div>
                {d.error && <p className="mt-1 text-bad">{d.error}</p>}
                {d.status === "awaiting_upload" && <p className="mt-1 text-muted">The file did not finish uploading. Choose the same file again to complete it.</p>}
                {d.diagnostics?.length > 0 && (
                  <details className="mt-1 text-muted"><summary className="cursor-pointer">{d.diagnostics.length} reading note{d.diagnostics.length > 1 ? "s" : ""}</summary>
                    <ul className="mt-1 list-disc pl-5">{d.diagnostics.map((x, i) => <li key={i}>{x.message}</li>)}</ul></details>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

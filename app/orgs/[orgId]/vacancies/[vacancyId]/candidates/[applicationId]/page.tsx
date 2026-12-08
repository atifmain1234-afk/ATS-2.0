import Link from "next/link";
import { notFound } from "next/navigation";
import { FileText } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { membershipRole, UUID_RE } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { loadVacancy } from "@/lib/recruitment/queries";
import { readProfile } from "@/lib/ingest/extract";
import { DECISION_KINDS, STATUS_LABEL, vocab } from "@/lib/recruitment/labels";
import type { StoredEvaluation } from "@/lib/recruitment/service";
import type { CriterionResult, EvidenceRef, RequirementMatch } from "@/lib/engine/evaluate";
import type { Diagnostic } from "@/lib/pdf/layout";
import type { ClaimAudit, ClaimStatus } from "@/lib/types";
import { assessCriterion, correctCandidate, recordDecision } from "../../../../recruitment-actions";
import { deleteCandidateAction } from "../../../../workflow-actions";
import { refreshCandidate, updateRepoRelation } from "../../../../pipeline-actions";
import ActionForm, { Submit } from "@/components/auth/ActionForm";
import { Field } from "@/components/auth/Field";
import { Badge, CLAIM_HELP, EmptyState, Facts, LevelBadge, StatusPill, type Tone } from "@/components/ui";
import { AutoRefresh } from "@/components/workspace/AutoRefresh";
import { rankReason } from "@/lib/engine/compare";
import { latestVerifications, relationOf } from "@/lib/forensics/service";
import { CREDITED, RELATION_LABEL, type ClaimDetail } from "@/lib/claims";
import { STAGE_LABEL, ACTIVE, type Stage } from "@/lib/recruitment/pipeline";

export const dynamic = "force-dynamic";
export const metadata = { title: "Candidate" };

const TABS = [["overview", "Overview"], ["evidence", "Evidence"], ["assessment", "Assessment"], ["resume", "Resume"], ["activity", "Activity"]] as const;
type Tab = (typeof TABS)[number][0];

const CRIT_STATUS: Record<CriterionResult["status"], [string, Tone]> = { scored: ["Assessed", "ok"], pending: ["Pending", "accent"], not_available: ["Not available", "dim"] };
const REQ_LABEL: Record<RequirementMatch["status"], [string, Tone]> = {
  evidenced_in_code: ["Shown in the candidate's code", "ok"], stated: ["Stated in the resume", "neutral"], manual: ["Added by a recruiter", "neutral"],
  not_found: ["Not detected in the available material", "dim"], unreadable: ["Unable to assess (no readable text)", "dim"],
};

function Source({ e }: { e: EvidenceRef }) {
  const where = e.source === "resume" ? (e.page ? `Page ${e.page}` : "Resume") : e.source === "manual" ? "Manual entry" : e.source === "reviewer" ? "Reviewer" : "Code";
  return <li className="flex gap-2"><span className="shrink-0 text-muted">{where}</span><span className="text-fg-2">{e.text}</span></li>;
}

type Insight = { model: string; created_at: string; validation: Record<string, number | string | null>; output: {
  summary?: string; strengths?: { text: string; quote: string | null }[]; experience?: { text: string; quote: string | null }[]; verify?: string[]; missing?: string[];
  concerns?: string[]; questions?: { q: string; anchor: string }[];
} };

export default async function CandidatePage({ params, searchParams }: { params: Promise<{ orgId: string; vacancyId: string; applicationId: string }>; searchParams: Promise<{ tab?: string }> }) {
  const { orgId, vacancyId, applicationId } = await params;
  const wanted = (await searchParams).tab;
  const tab: Tab = TABS.find(([k]) => k === wanted)?.[0] ?? "overview";
  if (!UUID_RE.test(applicationId)) notFound();
  const supabase = await createClient();
  const [role, vac, appRes] = await Promise.all([
    membershipRole(orgId), loadVacancy(supabase, orgId, vacancyId),
    supabase.from("applications").select("id, candidate_id, document_id, status").eq("id", applicationId).eq("vacancy_id", vacancyId).eq("organization_id", orgId).maybeSingle(),
  ]);
  if (appRes.error) throw new Error(`Could not load candidate: ${appRes.error.message}`);
  const app = appRes.data;
  if (!app) notFound();

  const [cand, doc, evals, versions, decisions, members, reports, insight, job] = await Promise.all([
    supabase.from("candidates").select("full_name, email, phone, profile, corrected_at").eq("id", app.candidate_id).single(),
    app.document_id ? supabase.from("candidate_documents").select("id, file_name, status, pages, page_texts, diagnostics, error").eq("id", app.document_id).single() : Promise.resolve({ data: null, error: null }),
    supabase.from("evaluations").select("id, rubric_version_id, created_at, created_by, awarded, assessable, normalised, coverage, engine_version, signed").eq("application_id", applicationId).order("created_at", { ascending: false }).limit(50),
    supabase.from("rubric_versions").select("id, version").eq("vacancy_id", vacancyId),
    supabase.from("hiring_decisions").select("id, decision, previous_status, reason, decided_by_email, decided_at").eq("application_id", applicationId).order("decided_at", { ascending: false }),
    supabase.from("organization_members").select("user_id, email").eq("organization_id", orgId),
    latestVerifications(supabase, app.candidate_id),
    supabase.from("ai_insights").select("model, output, validation, created_at").eq("application_id", applicationId).eq("kind", "assessment").order("created_at", { ascending: false }).limit(1).maybeSingle(),
    supabase.from("processing_jobs").select("stage, message, verify_state, notes_state").eq("application_id", applicationId).maybeSingle(),
  ]);
  for (const r of [cand, doc, evals, versions, decisions, members, insight, job]) if (r.error) throw new Error(`Could not load candidate: ${r.error.message}`);
  const ai = insight.data as Insight | null;
  const c = cand.data!;
  const profile = readProfile(c.profile);
  const d = doc.data as { id: string; file_name: string; status: string; pages: number | null; page_texts: string[] | null; diagnostics: Diagnostic[]; error: string | null } | null;
  const vnum = new Map((versions.data ?? []).map((v) => [v.id, v.version as number]));
  const who = new Map((members.data ?? []).map((m) => [m.user_id, m.email as string | null]));
  const currentId = (evals.data ?? []).find((e) => e.rubric_version_id === vac.rubric?.id && e.signed)?.id;
  let ev: StoredEvaluation | null = null;
  if (currentId) {
    const r = await supabase.from("evaluations").select("result").eq("id", currentId).single();
    if (r.error) throw new Error(`Could not load evaluation: ${r.error.message}`);
    ev = r.data.result as StoredEvaluation;
  }
  const stage = (job.data?.stage ?? null) as Stage | null;
  const processing = !!stage && ACTIVE.includes(stage);
  const v = vocab(vac.template);
  const base = `/orgs/${orgId}/vacancies/${vacancyId}`;
  const self = `${base}/candidates/${applicationId}`;
  const missing = ev ? (ev.missingCriteria ?? ev.criteria.filter((x) => x.status !== "scored").map((x) => x.label)) : [];
  const provisional = ev ? (ev.provisional ?? missing.length > 0) : true;
  const credited = reports.filter((r) => r.status === "completed" && CREDITED.includes(relationOf(r)));
  const findings = credited.flatMap((r) => r.findings);
  const tally = (s: ClaimStatus) => findings.filter((f) => f.status === s).length;
  const unreliableClaims = profile.claimDetails.filter((x: ClaimDetail) => x.unreliable);
  const fmt = (t: string) => new Date(t).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });

  return (
    <div className="space-y-6">
      <AutoRefresh active={processing} />
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="mb-1 text-sm text-muted"><Link href={base} className="hover:text-fg">{v.ranking}</Link></p>
          <h2 className="text-[22px] font-semibold tracking-[-0.01em] text-fg">{c.full_name}</h2>
          <p className="mt-1 text-sm text-muted">{[c.email, c.phone].filter(Boolean).join(", ") || "No contact details found"}{c.corrected_at ? ". Details corrected by a recruiter." : ""}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Badge tone={app.status === "rejected" ? "dim" : app.status === "new" ? "neutral" : "accent"}>{STATUS_LABEL[app.status] ?? app.status}</Badge>
            {processing ? <Badge tone="accent">{STAGE_LABEL[stage!]}</Badge> : ev ? <Badge tone={provisional ? "warn" : "ok"}>{provisional ? "Assessment incomplete" : "Assessment complete"}</Badge> : null}
            {stage === "partial" && <Badge tone="warn" title={job.data?.message ?? undefined}>Partially completed</Badge>}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {d && <a className="btn" href={`/orgs/${orgId}/documents/${d.id}`} target="_blank" rel="noreferrer"><FileText size={15} aria-hidden="true" />Resume PDF</a>}
          {can(role, "decisions.write") && <Link className="btn btn-primary" href={`${self}?tab=overview#decision`}>Record decision</Link>}
        </div>
      </header>

      {ev ? (
        <section aria-label="Assessment summary" className="grid overflow-hidden rounded-lg border border-line bg-surface sm:grid-cols-[200px_1fr]">
          <div className="border-b border-line p-5 sm:border-b-0 sm:border-r">
            <p className="text-sm text-muted">{v.score}</p>
            <p className="num mt-1 text-4xl font-semibold tracking-tight text-fg">{ev.normalised ?? "-"}</p>
            <p className="num mt-1 text-sm text-fg-2">{ev.awarded} of {ev.assessable} points, {ev.coverage}% coverage</p>
            <div className="mt-3"><LevelBadge l={ev.potential} provisional={provisional} /></div>
          </div>
          <div className="grid gap-4 p-5 sm:grid-cols-2">
            <div>
              <p className="text-sm font-medium text-fg">Not assessed yet</p>
              {missing.length ? <ul className="mt-1 space-y-0.5 text-sm text-fg-2">{missing.map((m) => <li key={m}>{m}</li>)}</ul> : <p className="mt-1 text-sm text-muted">Every criterion is assessed.</p>}
              {rankReason(ev) && <p className="mt-2 text-sm text-warn">{rankReason(ev)}</p>}
            </div>
            <div>
              <p className="text-sm font-medium text-fg">Repository evidence</p>
              {findings.length ? (
                <p className="mt-1 text-sm text-fg-2">{tally("Supported")} supported, {tally("Partially Supported")} partly supported, {tally("Unable to Verify") + tally("Not Found")} not verified{tally("Contradicted") ? `, ${tally("Contradicted")} conflicting` : ""}.</p>
              ) : <p className="mt-1 text-sm text-muted">{profile.repos.length ? (reports.length ? "No repository credited as the candidate's own work." : "Repositories are being checked.") : "No repository linked. Not a negative signal."}</p>}
              <p className="mt-2 text-sm text-muted">Scores support your review. The decision is yours.</p>
            </div>
          </div>
        </section>
      ) : (
        <EmptyState title={processing ? `${STAGE_LABEL[stage!]}…` : "Not assessed on the current criteria yet"}>
          {processing ? "This page updates by itself when the assessment is ready." : "The assessment runs automatically after upload. If it stopped, retry it from the vacancy page."}
        </EmptyState>
      )}

      <nav aria-label="Candidate sections" className="flex gap-5 overflow-x-auto border-b border-line text-sm">
        {TABS.map(([k, label]) => (
          <Link key={k} href={`${self}?tab=${k}`} aria-current={tab === k ? "page" : undefined} scroll={false}
            className={`-mb-px whitespace-nowrap border-b-2 pb-2.5 pt-1 ${tab === k ? "border-accent font-medium text-fg" : "border-transparent text-muted hover:text-fg"}`}>{label}</Link>
        ))}
      </nav>

      {tab === "overview" && (
        <div className="grid gap-8 xl:grid-cols-[minmax(0,1fr)_380px]">
          <div className="space-y-8">
            {ev && ev.flags.length > 0 && (
              <section aria-labelledby="attn">
                <h3 id="attn" className="mb-2 text-[15px] font-semibold text-fg">Worth checking</h3>
                <ul className="panel divide-y divide-line text-sm">{ev.flags.map((f) => <li key={f} className="px-4 py-2.5 text-fg-2">{f}</li>)}</ul>
              </section>
            )}
            {ev && ev.requirements.length > 0 && (
              <section aria-labelledby="req">
                <h3 id="req" className="mb-2 text-[15px] font-semibold text-fg">Skills for this {v.vacancy}</h3>
                <div className="panel overflow-x-auto">
                  <table className="tbl">
                    <thead><tr><th>Skill</th><th>Finding</th><th>Source</th></tr></thead>
                    <tbody>
                      {ev.requirements.map((m) => (
                        <tr key={`${m.kind}-${m.skill}`}>
                          <td className="whitespace-nowrap"><span className="text-fg">{m.skill}</span> <span className="text-muted">{m.kind}</span></td>
                          <td><Badge tone={REQ_LABEL[m.status][1]}>{REQ_LABEL[m.status][0]}</Badge></td>
                          <td><ul className="space-y-0.5 text-sm">{m.evidence.map((e, i) => <Source key={i} e={e} />)}</ul></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="mt-2 text-sm text-muted">“Not detected” means the skill was not found in the resume text or credited code. Wording may differ; a recruiter can add it.</p>
              </section>
            )}
            <section aria-labelledby="decision" id="decision" className="scroll-mt-20">
              <h3 className="mb-2 text-[15px] font-semibold text-fg">Hiring decision</h3>
              <div className="panel p-5">
                <p className="text-sm text-muted">The decision belongs to the reviewer. Record it with the reason, based on the evidence.</p>
                {can(role, "decisions.write") && (
                  <ActionForm action={recordDecision.bind(null, orgId, applicationId)} className="mt-3 grid max-w-xl gap-3">
                    <label className="grid gap-1.5 text-sm font-medium text-fg">Decision
                      <select name="decision" required defaultValue="" className="input w-64 font-normal">
                        <option value="" disabled>Choose a decision</option>
                        {DECISION_KINDS.map((k) => <option key={k} value={k}>{STATUS_LABEL[k]}</option>)}
                      </select>
                    </label>
                    <label className="grid gap-1.5 text-sm font-medium text-fg">Reason
                      <textarea name="reason" required minLength={3} maxLength={2000} rows={3} placeholder="What in the evidence supports this decision?" className="input font-normal" />
                    </label>
                    <Submit variant="primary">Record decision</Submit>
                  </ActionForm>
                )}
                {(decisions.data ?? []).length > 0 && (
                  <ul className="mt-5 divide-y divide-line border-t border-line text-sm">
                    {(decisions.data ?? []).map((x) => (
                      <li key={x.id} className="py-2.5">
                        <p className="text-fg">{STATUS_LABEL[x.previous_status ?? "new"] ?? x.previous_status} to <span className="font-medium">{STATUS_LABEL[x.decision]}</span></p>
                        <p className="text-fg-2">{x.reason}</p>
                        <p className="text-muted">{x.decided_by_email ?? "Former member"}, {fmt(x.decided_at)}</p>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </section>
          </div>

          <aside aria-labelledby="ai" className="space-y-3">
            <h3 id="ai" className="text-[15px] font-semibold text-fg">Reading notes</h3>
            <p className="text-sm text-muted">Assistive notes from Gemini, written from a resume with contact details removed. They can contain errors and never affect scores or decisions.</p>
            {!ai ? (
              <p className="panel px-4 py-5 text-sm text-muted">{job.data?.notes_state === "unavailable" ? "Reading notes are temporarily unavailable. The assessment is complete without them." : job.data?.notes_state === "skipped" ? "Reading notes are not enabled on this deployment." : processing ? "Notes are written after the assessment." : "No notes yet."}</p>
            ) : (
              <div className="panel space-y-4 p-4 text-sm">
                {ai.output.summary && <p className="text-fg">{ai.output.summary}</p>}
                {[["Strengths", ai.output.strengths], ["Relevant experience", ai.output.experience]].map(([t, xs]) => Array.isArray(xs) && xs.length > 0 && (
                  <div key={t as string}><p className="font-medium text-fg">{t as string}</p>
                    <ul className="mt-1 space-y-1.5">{(xs as { text: string; quote: string | null }[]).map((x, i) => <li key={i} className="text-fg-2">{x.text}{x.quote && <span className="block text-muted">“{x.quote}”</span>}</li>)}</ul></div>
                ))}
                {[["To verify", ai.output.verify ?? ai.output.concerns], ["Missing information", ai.output.missing]].map(([t, xs]) => Array.isArray(xs) && xs.length > 0 && (
                  <div key={t as string}><p className="font-medium text-fg">{t as string}</p><ul className="mt-1 list-disc space-y-1 pl-5 text-fg-2">{(xs as string[]).map((x, i) => <li key={i}>{x}</li>)}</ul></div>
                ))}
                {ai.output.questions && ai.output.questions.length > 0 && (
                  <div><p className="font-medium text-fg">Suggested questions</p><ol className="mt-1 list-decimal space-y-1 pl-5 text-fg-2">{ai.output.questions.map((q, i) => <li key={i}>{q.q}</li>)}</ol></div>
                )}
                <details className="text-muted"><summary className="cursor-pointer">Technical details</summary>
                  <p className="mt-1">Model {ai.model}, written {fmt(ai.created_at)}. Items without a matching quote in the resume, or that restated scores, were left out{typeof ai.validation.ungrounded === "number" || typeof ai.validation.quotes === "number" ? ` (${Number(ai.validation.ungrounded ?? 0) + Number(ai.validation.quotes ?? 0) + Number(ai.validation.numbers ?? 0)})` : ""}.</p>
                </details>
              </div>
            )}
            {can(role, "evaluations.run") && ev && <ActionForm action={refreshCandidate.bind(null, orgId, vacancyId, applicationId, "notes")} inline><Submit>Regenerate notes</Submit></ActionForm>}
          </aside>
        </div>
      )}

      {tab === "evidence" && (
        <div className="space-y-6">
          {unreliableClaims.length > 0 && (
            <section className="rounded-md border border-warn/30 bg-warn/[0.06] px-4 py-3 text-sm">
              <p className="font-medium text-warn">Claims from pages with an unreliable reading order</p>
              <p className="text-fg-2">Shown for a human check; they were not verified or scored.</p>
              <ul className="mt-1 list-disc pl-5 text-fg-2">{unreliableClaims.map((x, i) => <li key={i}>{x.text} (page {x.page})</li>)}</ul>
            </section>
          )}
          {profile.repos.length === 0 ? (
            <EmptyState title="No repository linked">Project evidence is not assessed. This is not a negative signal; ask for work samples instead, or add a public repository under Resume.</EmptyState>
          ) : profile.repos.map((url) => {
            const rep = reports.find((r) => r.repo_url.toLowerCase() === url.toLowerCase());
            const link = profile.repoLinks.find((l) => l.url.toLowerCase() === url.toLowerCase());
            const relation = rep ? relationOf(rep) : link?.relation ?? "unclear";
            const ctx = (rep?.context ?? {}) as { sourceFiles?: number; docFiles?: number; filesInTree?: number; filesInspected?: number; defaultBranch?: string; relationBasis?: string; fork?: boolean; parent?: string | null };
            const name = url.replace("https://github.com/", "");
            const count = (s: ClaimStatus) => rep?.findings.filter((f) => f.status === s).length ?? 0;
            return (
              <section key={url} className="panel" aria-label={`Repository ${name}`}>
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-4 py-3">
                  <div className="min-w-0">
                    <a href={url} target="_blank" rel="noreferrer noopener" className="font-medium text-fg hover:underline">{name}</a>
                    <div className="mt-1 flex flex-wrap gap-2">
                      <Badge tone={!rep ? "accent" : rep.status === "completed" ? "ok" : "dim"}>{!rep ? "Being checked" : rep.status === "completed" ? "Checked" : rep.status === "unavailable" ? "Not found or private" : "Check unavailable"}</Badge>
                      <Badge tone={CREDITED.includes(relation) ? "neutral" : "dim"}>{RELATION_LABEL[relation]}</Badge>
                    </div>
                  </div>
                  {rep?.status === "completed" && <p className="num text-sm text-muted">{ctx.sourceFiles ?? ctx.filesInspected ?? 0} source and {ctx.docFiles ?? 0} documentation files inspected</p>}
                </div>
                <div className="space-y-3 px-4 py-3 text-sm">
                  <p className="text-fg-2">{ctx.relationBasis ?? link?.basis ?? "The resume does not say how the candidate was involved."} {CREDITED.includes(relation) ? "Repository content shows what exists, not who wrote it." : "Its content is not credited as the candidate's own work."}</p>
                  {rep?.status !== "completed" && rep?.error && <p className="text-muted">{rep.error} This is not a negative signal.</p>}
                  {rep?.status === "completed" && (
                    <>
                      <p className="text-fg-2">{count("Supported")} supported, {count("Partially Supported")} partly supported, {count("Unable to Verify") + count("Not Found")} not verified{count("Contradicted") ? `, ${count("Contradicted")} conflicting` : ""}.</p>
                      {rep.findings.length === 0 && <p className="text-muted">No claim in the resume is tied to this repository.</p>}
                      <ul className="divide-y divide-line rounded-md border border-line">
                        {rep.findings.map((f: ClaimAudit, i: number) => (
                          <li key={i}>
                            <details>
                              <summary className="flex cursor-pointer items-start gap-3 px-3 py-2.5 hover:bg-sunken/50"><StatusPill s={f.status} /><span className="text-fg">{f.claim}</span></summary>
                              <div className="space-y-2 border-t border-line bg-canvas/60 px-3 py-3">
                                <p className="text-fg-2">{f.evidence}</p>
                                <p className="text-muted">{CLAIM_HELP[f.status]}</p>
                                {f.parts && <ul className="space-y-1">{f.parts.map((p) => <li key={p.concept} className="flex flex-wrap items-center gap-2"><StatusPill s={p.status} /><span className="text-fg-2">{p.concept}</span>{p.files[0] && <span className="font-mono text-xs text-muted">{p.files[0]}</span>}</li>)}</ul>}
                                {f.excerpts.map((e, j) => (
                                  <div key={j} className="rounded-md border border-line bg-surface">
                                    <a className="block border-b border-line px-2.5 py-1 font-mono text-xs text-muted hover:text-fg" href={`${url}/blob/${rep.commit_sha}/${e.file}#L${e.line}`} target="_blank" rel="noreferrer noopener">{e.file}:{e.line}</a>
                                    <pre className="overflow-x-auto px-2.5 py-1.5 font-mono text-xs text-fg">{e.text}</pre>
                                  </div>
                                ))}
                                <p className="text-xs text-muted">{f.limitations}</p>
                              </div>
                            </details>
                          </li>
                        ))}
                      </ul>
                      {rep.questions.length > 0 && <div><p className="font-medium text-fg">Interview questions about this work</p><ol className="mt-1 list-decimal space-y-1 pl-5 text-fg-2">{rep.questions.map((q, i) => <li key={i}>{q.q}</li>)}</ol></div>}
                      <details className="text-muted"><summary className="cursor-pointer">Technical details</summary>
                        <Facts rows={[["Commit", <a key="c" className="font-mono underline" href={`${url}/tree/${rep.commit_sha}`} target="_blank" rel="noreferrer noopener">{rep.commit_sha?.slice(0, 12)}</a>], ["Branch", ctx.defaultBranch ?? "-"], ["Files in repository", ctx.filesInTree ?? "-"], ["Checked", fmt(rep.created_at)], ...(ctx.fork ? [["Fork of", ctx.parent ?? "another repository"] as [string, string]] : [])]} />
                      </details>
                    </>
                  )}
                  {can(role, "candidates.upload") && (
                    <details className="text-sm"><summary className="cursor-pointer text-fg-2">Change how the candidate was involved</summary>
                      <ActionForm action={updateRepoRelation.bind(null, orgId, vacancyId, applicationId, url)} className="mt-2 flex flex-wrap items-end gap-2">
                        <select name="relation" defaultValue={relation} className="input w-auto" aria-label="Relationship to the candidate">
                          {Object.entries(RELATION_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                        </select>
                        <Submit>Save</Submit>
                      </ActionForm>
                    </details>
                  )}
                </div>
              </section>
            );
          })}
          {can(role, "evaluations.run") && profile.repos.length > 0 && <ActionForm action={refreshCandidate.bind(null, orgId, vacancyId, applicationId, "evidence")} inline><Submit>Refresh repository evidence</Submit></ActionForm>}
        </div>
      )}

      {tab === "assessment" && (
        <div className="space-y-6">
          {!ev ? <p className="text-sm text-muted">No assessment on the current criteria yet.</p> : (
            <ul className="panel divide-y divide-line">
              {ev.criteria.map((x) => (
                <li key={x.id} className="space-y-2 px-4 py-3.5 text-sm">
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="flex-1 font-medium text-fg">{x.label}</span>
                    <Badge tone={CRIT_STATUS[x.status][1]}>{x.status === "pending" && x.pending === "human" ? "Needs a reviewer" : x.status === "pending" ? "Checking evidence" : CRIT_STATUS[x.status][0]}</Badge>
                    <span className="num w-20 text-right font-medium text-fg">{x.points === null ? "-" : x.points}<span className="text-muted">/{x.max}</span></span>
                  </div>
                  <p className="text-fg-2">{x.status === "scored" || !x.missing ? x.explanation : x.missing}</p>
                  {x.evidence.length > 0 && <details className="text-muted"><summary className="cursor-pointer">Evidence ({x.evidence.length})</summary><ul className="mt-1 space-y-0.5">{x.evidence.map((e, i) => <Source key={i} e={e} />)}</ul></details>}
                  {x.assess === "human" && can(role, "assessments.write") && (
                    <details open={x.status !== "scored"}><summary className="cursor-pointer font-medium text-accent">{x.status === "scored" ? "Change reviewer score" : "Score this criterion"}</summary>
                      <ActionForm action={assessCriterion.bind(null, orgId, applicationId, x.id)} className="mt-2 grid max-w-lg gap-3">
                        <label className="grid gap-1.5 text-sm font-medium text-fg">Points out of {x.max}<input name="points" type="number" min={0} max={x.max} step={0.5} required className="input w-28 font-normal" /></label>
                        <label className="grid gap-1.5 text-sm font-medium text-fg">What you observed<textarea name="note" required minLength={3} maxLength={2000} rows={2} className="input font-normal" /></label>
                        <Submit>Save score</Submit>
                      </ActionForm>
                    </details>
                  )}
                </li>
              ))}
            </ul>
          )}
          {ev && <p className="text-sm text-muted">Criteria version {ev.rubricVersion}. Missing evidence is excluded from the total, never scored zero. Results are signed by the server and validated by the database.</p>}
          {can(role, "evaluations.run") && <ActionForm action={refreshCandidate.bind(null, orgId, vacancyId, applicationId, "assessment")} inline><Submit>Recalculate assessment</Submit></ActionForm>}
        </div>
      )}

      {tab === "resume" && (
        <div className="space-y-6">
          <section className="panel p-5">
            <h3 className="text-[15px] font-semibold text-fg">Extracted information</h3>
            <p className="mt-1 text-sm text-muted">Each value shows its source. Corrections are stored as manual entries and update the assessment.</p>
            <div className="mt-4 grid gap-5 text-sm sm:grid-cols-2">
              {([["Education", profile.education], ["Experience", profile.experience], ["Certifications", profile.certifications], ["Publications", profile.publications]] as const).map(([label, list]) => (
                <div key={label}><p className="font-medium text-fg">{label}</p><ul className="mt-1 space-y-1">{list.length ? list.map((x, i) => <Source key={i} e={{ source: x.source, page: x.page, text: x.value }} />) : <li className="text-muted">None found</li>}</ul></div>
              ))}
              <div><p className="font-medium text-fg">Skills stated</p><p className="mt-1 text-fg-2">{profile.skills.length ? profile.skills.map((s) => `${s.name}${s.source === "manual" ? " (manual)" : s.page ? ` (p. ${s.page})` : ""}`).join(", ") : "None found"}</p></div>
              <div><p className="font-medium text-fg">Technical claims</p>
                {profile.claimDetails.length ? <ul className="mt-1 space-y-1">{profile.claimDetails.filter((x) => x.kind === "implementation").map((x, i) => <li key={i} className="text-fg-2">{x.text}{x.page ? <span className="text-muted"> (p. {x.page})</span> : null}</li>)}</ul> : <p className="mt-1 text-muted">None found</p>}
              </div>
            </div>
            {can(role, "candidates.upload") && (
              <details className="mt-5 border-t border-line pt-4 text-sm"><summary className="cursor-pointer font-medium text-accent">Correct extracted information</summary>
                <ActionForm action={correctCandidate.bind(null, orgId, applicationId)} className="mt-3 grid max-w-2xl gap-3">
                  <div className="grid gap-3 sm:grid-cols-3">
                    <Field label="Full name" name="full_name" defaultValue={c.full_name} required maxLength={120} />
                    <Field label="Email" name="email" type="email" defaultValue={c.email ?? ""} maxLength={254} />
                    <Field label="Phone" name="phone" defaultValue={c.phone ?? ""} maxLength={40} />
                  </div>
                  <Field label="Skills" hint="Comma-separated, using names from the skills list." name="skills" defaultValue={profile.skills.map((s) => s.name).join(", ")} maxLength={1000} />
                  <label className="grid gap-1.5 text-sm font-medium text-fg">Education <span className="font-normal text-muted">One per line</span><textarea name="education" rows={3} defaultValue={profile.education.map((x) => x.value).join("\n")} className="input font-normal" /></label>
                  <label className="grid gap-1.5 text-sm font-medium text-fg">Experience <span className="font-normal text-muted">One per line, for example “Data Analyst, Acme (Jan 2022 – Dec 2023)”</span><textarea name="experience" rows={4} defaultValue={profile.experience.map((x) => x.value).join("\n")} className="input font-normal" /></label>
                  <label className="grid gap-1.5 text-sm font-medium text-fg">Public GitHub repositories <span className="font-normal text-muted">One per line</span><textarea name="repos" rows={2} defaultValue={profile.repos.join("\n")} className="input font-normal" /></label>
                  <Submit>Save corrections</Submit>
                </ActionForm>
              </details>
            )}
          </section>
          {d && (
            <section className="panel p-5">
              <h3 className="text-[15px] font-semibold text-fg">Document</h3>
              <p className="mt-1 text-sm text-muted">{d.file_name}{d.pages ? `, ${d.pages} page${d.pages > 1 ? "s" : ""}` : ""}</p>
              {d.error && <p className="mt-2 text-sm text-bad">{d.error}</p>}
              {d.diagnostics?.length > 0 && <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-fg-2">{d.diagnostics.map((x, i) => <li key={i}>{x.message}</li>)}</ul>}
              {(d.page_texts ?? []).map((t, i) => (
                <details key={i} className="mt-2 text-sm"><summary className="cursor-pointer text-fg-2">Extracted text, page {i + 1}</summary>
                  <pre className="mt-1 max-h-72 overflow-auto whitespace-pre-wrap rounded-md bg-sunken p-3 text-xs text-fg-2">{t || "(no text on this page)"}</pre></details>
              ))}
            </section>
          )}
        </div>
      )}

      {tab === "activity" && (
        <div className="space-y-6">
          <section>
            <h3 className="mb-2 text-[15px] font-semibold text-fg">Assessment history</h3>
            {(evals.data ?? []).length === 0 ? <p className="text-sm text-muted">No assessments yet.</p> : (
              <div className="panel overflow-x-auto">
                <table className="tbl">
                  <thead><tr><th>Recorded</th><th>Criteria version</th><th className="text-right">Score</th><th className="text-right">Points</th><th className="text-right">Coverage</th><th>By</th></tr></thead>
                  <tbody>
                    {(evals.data ?? []).map((e) => (
                      <tr key={e.id}>
                        <td className="whitespace-nowrap text-fg-2">{fmt(e.created_at)}</td>
                        <td>v{vnum.get(e.rubric_version_id) ?? "?"}{e.rubric_version_id === vac.rubric?.id ? "" : <span className="text-muted"> (earlier)</span>}</td>
                        <td className="num text-right font-medium text-fg">{e.normalised ?? "-"}</td>
                        <td className="num text-right text-fg-2">{Number(e.awarded)}/{e.assessable}</td>
                        <td className="num text-right text-fg-2">{e.coverage}%</td>
                        <td className="text-muted">{who.get(e.created_by) ?? "Former member"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
          {can(role, "candidates.delete") && (
            <section className="rounded-lg border border-bad/30 bg-surface p-5">
              <h3 className="text-[15px] font-semibold text-bad">Delete candidate</h3>
              <p className="mt-1 max-w-2xl text-sm text-fg-2">Permanently deletes this person from the organization: resume files, extracted data, every application, assessment, reviewer score, decision, repository report and note. The audit history keeps only that a deletion happened.</p>
              <ActionForm action={deleteCandidateAction.bind(null, orgId, applicationId)} className="mt-3 grid max-w-sm gap-3">
                <Field label="Type DELETE to confirm" name="confirm" required autoComplete="off" />
                <Submit variant="danger">Delete permanently</Submit>
              </ActionForm>
            </section>
          )}
        </div>
      )}
    </div>
  );
}

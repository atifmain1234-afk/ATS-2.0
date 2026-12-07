import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { membershipRole, UUID_RE } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { loadVacancy } from "@/lib/recruitment/queries";
import { readProfile } from "@/lib/ingest/extract";
import { DECISION_KINDS, DOC_STATUS_LABEL, DOC_STATUS_TONE, STATUS_LABEL } from "@/lib/recruitment/labels";
import type { StoredEvaluation } from "@/lib/recruitment/service";
import type { CriterionResult, EvidenceRef, RequirementMatch } from "@/lib/engine/evaluate";
import type { Diagnostic } from "@/lib/pdf/layout";
import { assessCriterion, correctCandidate, evaluateOne, recordDecision } from "../../../../recruitment-actions";
import ActionForm, { Submit } from "@/components/auth/ActionForm";
import { Field } from "@/components/auth/Field";
import { LevelBadge, Meter, toneFor } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Scorecard · ATS 2.0" };

const STATUS_CHIP: Record<CriterionResult["status"], string> = {
  scored: "border-ok/40 text-ok", not_available: "border-ink-600 text-neutral-400", pending: "border-warn/40 text-warn",
};
const REQ_LABEL: Record<RequirementMatch["status"], string> = {
  evidenced_in_code: "Evidenced in code", stated: "Stated in resume", manual: "Entered by a recruiter", not_found: "Not found", unreadable: "Unknown (no readable text)",
};

function Evidence({ e }: { e: EvidenceRef }) {
  const where = e.source === "resume" ? (e.page ? `Page ${e.page}` : "Resume") : e.source === "manual" ? "Manual entry" : e.source === "reviewer" ? "Reviewer" : "Code";
  return <li><span className="mr-2 rounded border border-ink-600 px-1.5 py-px font-mono text-[10px] text-neutral-400">{where}</span><span className="text-neutral-300">{e.text}</span></li>;
}

export default async function Scorecard({ params }: { params: Promise<{ orgId: string; vacancyId: string; applicationId: string }> }) {
  const { orgId, vacancyId, applicationId } = await params;
  if (!UUID_RE.test(applicationId)) notFound();
  const supabase = await createClient();
  const [role, vac, appRes] = await Promise.all([
    membershipRole(orgId), loadVacancy(supabase, orgId, vacancyId),
    supabase.from("applications").select("id, candidate_id, document_id, status").eq("id", applicationId).eq("vacancy_id", vacancyId).eq("organization_id", orgId).maybeSingle(),
  ]);
  if (appRes.error) throw new Error(`Could not load candidate: ${appRes.error.message}`);
  const app = appRes.data;
  if (!app) notFound();

  const [cand, doc, evals, versions, decisions, members] = await Promise.all([
    supabase.from("candidates").select("full_name, email, phone, profile, corrected_at").eq("id", app.candidate_id).single(),
    app.document_id ? supabase.from("candidate_documents").select("id, file_name, status, pages, page_texts, diagnostics, error").eq("id", app.document_id).single() : Promise.resolve({ data: null, error: null }),
    supabase.from("evaluations").select("id, rubric_version_id, created_at, created_by, awarded, assessable, normalised, coverage, engine_version").eq("application_id", applicationId).order("created_at", { ascending: false }).limit(50),
    supabase.from("rubric_versions").select("id, version").eq("vacancy_id", vacancyId),
    supabase.from("hiring_decisions").select("id, decision, previous_status, reason, decided_by_email, decided_at").eq("application_id", applicationId).order("decided_at", { ascending: false }),
    supabase.from("organization_members").select("user_id, email").eq("organization_id", orgId),
  ]);
  for (const r of [cand, doc, evals, versions, decisions, members]) if (r.error) throw new Error(`Could not load scorecard: ${r.error.message}`);
  const c = cand.data!;
  const profile = readProfile(c.profile);
  const d = doc.data as { id: string; file_name: string; status: string; pages: number | null; page_texts: string[] | null; diagnostics: Diagnostic[]; error: string | null } | null;
  const vnum = new Map((versions.data ?? []).map((v) => [v.id, v.version as number]));
  const who = new Map((members.data ?? []).map((m) => [m.user_id, m.email as string | null]));
  const currentId = (evals.data ?? []).find((e) => e.rubric_version_id === vac.rubric?.id)?.id;
  let ev: StoredEvaluation | null = null;
  if (currentId) {
    const r = await supabase.from("evaluations").select("result").eq("id", currentId).single();
    if (r.error) throw new Error(`Could not load evaluation: ${r.error.message}`);
    ev = r.data.result as StoredEvaluation;
  }
  const base = `/orgs/${orgId}/vacancies/${vacancyId}`;
  const input = "rounded-lg border border-ink-600 bg-ink-950 px-3 py-2 text-sm text-white";

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="label"><Link href={base} className="hover:underline">Candidates</Link> / scorecard</p>
          <h3 className="mt-1 text-2xl font-semibold text-white">{c.full_name}</h3>
          <p className="mt-1 text-sm text-neutral-400">{[c.email, c.phone].filter(Boolean).join(" · ") || "No contact details extracted"}{c.corrected_at ? " · corrected by a recruiter" : ""}</p>
          <p className="mt-1 text-sm text-neutral-400">Status: <span className="text-white">{STATUS_LABEL[app.status] ?? app.status}</span></p>
        </div>
        {d && (
          <div className="text-right text-sm">
            <a className="btn" href={`/orgs/${orgId}/documents/${d.id}`} target="_blank" rel="noreferrer">Open resume (PDF)</a>
            <p className={`mt-1 text-xs ${DOC_STATUS_TONE[d.status] ?? ""}`}>{DOC_STATUS_LABEL[d.status] ?? d.status}{d.pages ? ` · ${d.pages} page(s)` : ""}</p>
          </div>
        )}
      </div>

      {!ev ? (
        <section className="panel flex flex-wrap items-center justify-between gap-3 p-5">
          <p className="text-sm text-neutral-300">Not evaluated on the current rubric (version {vac.rubric?.version ?? "—"}) yet.</p>
          {can(role, "evaluations.run") && <ActionForm action={evaluateOne.bind(null, orgId, applicationId)} inline><Submit variant="primary">Evaluate now</Submit></ActionForm>}
        </section>
      ) : (
        <>
          <section className="grid gap-4 sm:grid-cols-[auto_1fr]">
            <div className="panel flex min-w-[190px] flex-col items-center justify-center p-5 text-center">
              <p className="label">Score</p>
              <p className="font-mono text-5xl font-semibold text-white">{ev.normalised ?? "—"}</p>
              <p className="mb-2 text-xs text-neutral-500">{ev.awarded} of {ev.assessable} assessable points</p>
              <LevelBadge l={ev.potential} />
            </div>
            <div className="panel space-y-3 p-5">
              <Meter label="Coverage: share of the rubric that could be assessed" value={ev.coverage} tone={toneFor(ev.coverage)} />
              <Meter label="Evidence confidence" value={ev.confidence} tone={toneFor(ev.confidence)} />
              <p className="text-xs text-neutral-500">Rubric version {ev.rubricVersion} · engine {ev.engineVersion}. Criteria without evidence are excluded, never scored zero. Scores inform a human decision; they never make one.</p>
              {can(role, "evaluations.run") && <ActionForm action={evaluateOne.bind(null, orgId, applicationId)} inline><Submit>Re-evaluate</Submit></ActionForm>}
            </div>
          </section>
          {ev.flags.length > 0 && <ul className="space-y-1 rounded-lg border border-warn/40 bg-warn/10 px-4 py-3 text-sm text-warn">{ev.flags.map((f) => <li key={f}>{f}</li>)}</ul>}

          <section aria-labelledby="crit">
            <h4 id="crit" className="label mb-2">Criteria, evidence and explanations</h4>
            <ul className="panel divide-y divide-ink-800">
              {ev.criteria.map((x) => (
                <li key={x.id} className="space-y-2 px-4 py-3 text-sm">
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="flex-1 font-medium text-neutral-100">{x.label}</span>
                    <span className={`rounded-md border px-2 py-0.5 text-xs ${STATUS_CHIP[x.status]}`}>{x.status === "scored" ? "Scored" : x.status === "pending" ? (x.pending === "integration" ? "Pending integration" : "Awaiting reviewer") : "Not available, excluded"}</span>
                    <span className="font-mono text-neutral-100">{x.points === null ? "—" : x.points}/{x.max}</span>
                  </div>
                  <p className="text-xs text-neutral-400">{x.explanation}{x.confidence ? ` Confidence: ${x.confidence}.` : ""}</p>
                  {x.missing && x.status !== "scored" && x.missing !== x.explanation && <p className="text-xs text-neutral-500">Missing: {x.missing}</p>}
                  {x.evidence.length > 0 && <ul className="space-y-1 text-xs">{x.evidence.map((e, i) => <Evidence key={i} e={e} />)}</ul>}
                  {x.assess === "human" && can(role, "assessments.write") && (
                    <details className="text-xs"><summary className="cursor-pointer text-neutral-300">{x.status === "scored" ? "Change reviewer score" : "Score this criterion"}</summary>
                      <ActionForm action={assessCriterion.bind(null, orgId, applicationId, x.id)} className="mt-2 grid max-w-lg gap-2">
                        <label className="grid gap-1 text-neutral-400">Points (0–{x.max})<input name="points" type="number" min={0} max={x.max} step={0.5} required className={`${input} w-28`} /></label>
                        <label className="grid gap-1 text-neutral-400">What you observed<textarea name="note" required minLength={3} maxLength={2000} rows={2} className={input} /></label>
                        <Submit>Save score</Submit>
                      </ActionForm>
                    </details>
                  )}
                </li>
              ))}
            </ul>
          </section>

          <section className="panel p-5" aria-labelledby="req">
            <h4 id="req" className="text-sm font-semibold text-white">Requirements and evidence</h4>
            {ev.requirements.length === 0 ? <p className="mt-2 text-sm text-neutral-500">The rubric lists no skills.</p> : (
              <table className="mt-3 w-full text-sm"><tbody className="divide-y divide-ink-800">
                {ev.requirements.map((m) => (
                  <tr key={`${m.kind}-${m.skill}`}>
                    <td className="py-2 pr-3 text-neutral-100">{m.skill}<span className="ml-2 text-xs text-neutral-500">{m.kind}</span></td>
                    <td className={`py-2 pr-3 text-xs ${m.status === "not_found" ? "text-neutral-400" : m.status === "unreadable" ? "text-warn" : "text-ok"}`}>{REQ_LABEL[m.status]}</td>
                    <td className="py-2 text-xs"><ul className="space-y-1">{m.evidence.map((e, i) => <Evidence key={i} e={e} />)}</ul></td>
                  </tr>
                ))}
              </tbody></table>
            )}
          </section>
        </>
      )}

      <section className="panel p-5" aria-labelledby="dec">
        <h4 id="dec" className="text-sm font-semibold text-white">Hiring decision</h4>
        <p className="mt-1 text-xs text-neutral-500">Recorded by a person, with a reason. The system never decides.</p>
        {can(role, "decisions.write") && (
          <ActionForm action={recordDecision.bind(null, orgId, applicationId)} className="mt-3 grid max-w-xl gap-2">
            <select name="decision" required defaultValue="" className={`${input} w-60`} aria-label="Decision">
              <option value="" disabled>Choose a decision…</option>
              {DECISION_KINDS.map((k) => <option key={k} value={k}>{STATUS_LABEL[k]}</option>)}
            </select>
            <textarea name="reason" required minLength={3} maxLength={2000} rows={2} placeholder="Reason, based on the evidence above" aria-label="Reason" className={input} />
            <Submit variant="primary">Record decision</Submit>
          </ActionForm>
        )}
        {(decisions.data ?? []).length > 0 && (
          <ul className="mt-4 divide-y divide-ink-800 text-sm">
            {(decisions.data ?? []).map((x) => (
              <li key={x.id} className="py-2">
                <p className="text-neutral-200">{STATUS_LABEL[x.previous_status ?? "new"] ?? x.previous_status} → <span className="font-medium text-white">{STATUS_LABEL[x.decision]}</span></p>
                <p className="text-xs text-neutral-400">{x.reason}</p>
                <p className="text-xs text-neutral-500">{x.decided_by_email ?? "Former member"} · {new Date(x.decided_at).toLocaleString()}</p>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="panel p-5" aria-labelledby="info">
        <h4 id="info" className="text-sm font-semibold text-white">Extracted information</h4>
        <p className="mt-1 text-xs text-neutral-500">Deterministic extraction; each value shows its source page. Corrections are stored as manual entries and re-evaluate this candidate.</p>
        <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
          {([["Education", profile.education], ["Experience", profile.experience], ["Certifications", profile.certifications], ["Publications", profile.publications], ["Links", profile.links]] as const).map(([label, list]) => (
            <div key={label}><dt className="label mb-1">{label}</dt><dd><ul className="space-y-1 text-xs">{list.length ? list.map((x, i) => <Evidence key={i} e={{ source: x.source, page: x.page, text: x.value }} />) : <li className="text-neutral-500">None found</li>}</ul></dd></div>
          ))}
          <div><dt className="label mb-1">Skills stated</dt><dd className="text-xs text-neutral-300">{profile.skills.length ? profile.skills.map((s) => `${s.name}${s.source === "manual" ? " (manual)" : s.page ? ` (p.${s.page})` : ""}`).join(", ") : "None found"}</dd></div>
        </dl>
        {profile.claims.length > 0 && (
          <div className="mt-4">
            <p className="label mb-1">Claims to verify</p>
            <p className="mb-2 text-xs text-warn">Pending integration: repository verification of these claims arrives in Milestone 3. They are not verified and carry no points.</p>
            <ul className="list-disc space-y-1 pl-5 text-xs text-neutral-300">{profile.claims.map((x, i) => <li key={i}>{x}</li>)}</ul>
          </div>
        )}
        {can(role, "candidates.upload") && (
          <details className="mt-4 text-sm"><summary className="cursor-pointer text-neutral-200">Correct extracted information</summary>
            <ActionForm action={correctCandidate.bind(null, orgId, applicationId)} className="mt-3 grid max-w-2xl gap-3">
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label="Full name" name="full_name" defaultValue={c.full_name} required maxLength={120} />
                <Field label="Email" name="email" type="email" defaultValue={c.email ?? ""} maxLength={254} />
                <Field label="Phone" name="phone" defaultValue={c.phone ?? ""} maxLength={40} />
              </div>
              <Field label="Skills (comma-separated, names from the rubric skill list)" name="skills" defaultValue={profile.skills.map((s) => s.name).join(", ")} maxLength={1000} />
              <label className="grid gap-1 text-xs text-neutral-400">Education (one per line)<textarea name="education" rows={3} defaultValue={profile.education.map((x) => x.value).join("\n")} className={input} /></label>
              <label className="grid gap-1 text-xs text-neutral-400">Experience (one per line, e.g. “Data Analyst, 2 years”)<textarea name="experience" rows={4} defaultValue={profile.experience.map((x) => x.value).join("\n")} className={input} /></label>
              <Submit>Save corrections</Submit>
            </ActionForm>
          </details>
        )}
      </section>

      {d && (
        <section className="panel p-5" aria-labelledby="doc">
          <h4 id="doc" className="text-sm font-semibold text-white">Document processing</h4>
          {d.error && <p className="mt-2 text-sm text-bad">{d.error}</p>}
          {d.diagnostics?.length > 0 ? <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-neutral-400">{d.diagnostics.map((x, i) => <li key={i}>{x.message}</li>)}</ul> : <p className="mt-2 text-xs text-neutral-500">No issues detected.</p>}
          {(d.page_texts ?? []).map((t, i) => (
            <details key={i} className="mt-2 text-xs"><summary className="cursor-pointer text-neutral-300">Extracted text, page {i + 1}</summary>
              <pre className="mt-1 max-h-72 overflow-auto whitespace-pre-wrap rounded-lg bg-ink-950 p-3 text-neutral-400">{t || "(no text on this page)"}</pre></details>
          ))}
        </section>
      )}

      {(evals.data ?? []).length > 0 && (
        <section className="panel p-5" aria-labelledby="hist">
          <h4 id="hist" className="text-sm font-semibold text-white">Evaluation history</h4>
          <ul className="mt-3 divide-y divide-ink-800 text-sm">
            {(evals.data ?? []).map((e) => (
              <li key={e.id} className="flex flex-wrap gap-3 py-2 text-neutral-300">
                <span className="font-mono">v{vnum.get(e.rubric_version_id) ?? "?"}</span>
                <span className="font-mono">{e.normalised ?? "—"}</span>
                <span className="text-xs text-neutral-500">{Number(e.awarded)}/{e.assessable} pts · coverage {e.coverage}% · engine {e.engine_version}</span>
                <span className="flex-1 text-right text-xs text-neutral-500">{who.get(e.created_by) ?? "Former member"} · {new Date(e.created_at).toLocaleString()}{e.rubric_version_id === vac.rubric?.id ? "" : " · older rubric"}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

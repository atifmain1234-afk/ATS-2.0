import "server-only";
import type { createClient } from "@/lib/supabase/server";
import { aiAssessment } from "@/lib/ai-assist";
import { aiEnabled } from "@/lib/ai";
import { readProfile } from "@/lib/ingest/extract";
import { latestVerifications } from "@/lib/forensics/service";
import { signPayload } from "./signing";
import type { StoredEvaluation } from "./service";

type DB = Awaited<ReturnType<typeof createClient>>;

export type InsightOutcome = { ok: boolean; message: string };

/** Advisory Gemini read of one scorecard, stored as a signed, clearly labelled AI insight. Never changes scores. */
export async function generateInsight(db: DB, actorId: string, orgId: string, applicationId: string): Promise<InsightOutcome> {
  if (!aiEnabled()) return { ok: false, message: "AI assistance is not configured on this deployment (GEMINI_API_KEY). Deterministic results are unaffected." };
  const app = await db.from("applications").select("id, candidate_id, document_id, vacancy_id").eq("id", applicationId).eq("organization_id", orgId).maybeSingle();
  if (app.error) throw new Error(`application: ${app.error.message}`);
  if (!app.data) return { ok: false, message: "Candidate not found." };
  const [cand, doc, vac] = await Promise.all([
    db.from("candidates").select("full_name, email, phone, profile").eq("id", app.data.candidate_id).single(),
    app.data.document_id ? db.from("candidate_documents").select("page_texts").eq("id", app.data.document_id).single() : Promise.resolve({ data: null, error: null }),
    db.from("vacancies").select("current_rubric_version_id").eq("id", app.data.vacancy_id).single(),
  ]);
  for (const r of [cand, doc, vac]) if (r.error) throw new Error(`insight inputs: ${r.error.message}`);
  const ev = await db.from("evaluations").select("result").eq("application_id", applicationId).eq("rubric_version_id", vac.data!.current_rubric_version_id).eq("signed", true)
    .order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (ev.error) throw new Error(`evaluation: ${ev.error.message}`);
  if (!ev.data) return { ok: false, message: "Evaluate the candidate on the current rubric first." };
  const result = ev.data.result as StoredEvaluation;
  const rv = await db.from("rubric_versions").select("rubric").eq("id", vac.data!.current_rubric_version_id).single();
  if (rv.error) throw new Error(`rubric: ${rv.error.message}`);
  const reports = await latestVerifications(db, app.data.candidate_id);
  const findings = reports.filter((r) => r.status === "completed").flatMap((r) => r.findings);
  const repoFiles = [...new Set(findings.flatMap((f) => [...f.files, ...f.excerpts.map((e) => e.file)]))];
  const profile = readProfile(cand.data!.profile);
  const pages = Array.isArray(doc.data?.page_texts) ? (doc.data!.page_texts as string[]) : [];
  if (!pages.some((p) => p.trim()) && !profile.skills.length) return { ok: false, message: "There is no readable resume text to interpret." };

  const out = await aiAssessment({
    pages, identity: { name: cand.data!.full_name, email: cand.data!.email, phone: cand.data!.phone },
    required: (rv.data!.rubric as { required: string[] }).required, preferred: (rv.data!.rubric as { preferred: string[] }).preferred,
    criteria: result.criteria, requirements: result.requirements, findings, repoFiles,
  }, {
    // The organization's daily allowance, shared by every server instance.
    take: async () => { const q = await db.rpc("take_ai_quota", { p_org: orgId }); if (q.error) throw q.error; return q.data === true; },
  });
  if (!out) return { ok: false, message: "AI assistance is unavailable right now (provider error, timeout or daily limit). Deterministic results are unaffected." };
  const signed = signPayload("ai_insight", actorId, { application_id: applicationId, insight_kind: "assessment", model: out.model, output: out.output, validation: out.validation });
  const { error } = await db.rpc("record_ai_insight", signed);
  if (error) throw new Error(`save insight: ${error.message}`);
  const dropped = Object.values(out.validation).reduce((a, n) => a + n, 0);
  return { ok: true, message: `AI notes saved${dropped ? ` (${dropped} unsupported item(s) removed by validation)` : ""}.` };
}

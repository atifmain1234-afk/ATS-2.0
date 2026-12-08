"use server";
import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { authorize, UUID_RE } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { toUserError, type ActionResult } from "@/lib/auth/action-result";
import { dueJobs, enqueueDocuments, progressOf, requeueApplication, runQueue, STAGE_LABEL, type Stage } from "@/lib/recruitment/pipeline";
import { setRepoRelation } from "@/lib/recruitment/service";
import { RELATION_LABEL, type RepoRelation } from "@/lib/claims";

const Id = z.string().regex(UUID_RE);
const vacancyPath = (orgId: string, vacancyId: string) => `/orgs/${orgId}/vacancies/${vacancyId}`;

/**
 * Runs queued processing after the response is sent. This is best effort within one function's lifetime;
 * durability comes from the persisted jobs: anything unfinished is resumed by the next authorised staff
 * session that opens the workspace (see resumeProcessing).
 */
function schedule(orgId: string, vacancyId?: string) {
  after(async () => {
    try {
      const { supabase, user } = await authorize(orgId, "candidates.upload");
      await runQueue(supabase, user.id, orgId, { vacancyId, budgetMs: 270_000 });
    } catch (e) {
      console.error("[pipeline:after]", (e as Error).message);
    }
  });
}

/** After an upload: queue every file and start processing. The recruiter does nothing else. */
export async function startProcessing(orgId: string, vacancyId: string, docIds: unknown): Promise<{ error?: string; queued?: number }> {
  const ids = z.array(Id).min(1).max(25).safeParse(docIds);
  if (!Id.safeParse(vacancyId).success || !ids.success) return { error: "Unknown files." };
  try {
    const { supabase } = await authorize(orgId, "candidates.upload");
    const queued = await enqueueDocuments(supabase, orgId, vacancyId, ids.data);
    schedule(orgId, vacancyId);
    return { queued };
  } catch (e) {
    return { error: toUserError(e, "startProcessing") };
  }
}

/** Resumes due or interrupted jobs when a staff member who can process candidates opens the workspace. */
export async function resumeProcessing(orgId: string, vacancyId?: string): Promise<{ scheduled: boolean }> {
  if (vacancyId && !Id.safeParse(vacancyId).success) return { scheduled: false };
  try {
    const { supabase, role } = await authorize(orgId, "org.view");
    if (!can(role, "candidates.upload")) return { scheduled: false };
    const due = await dueJobs(supabase, orgId, vacancyId, 1);
    if (!due.length) return { scheduled: false };
    schedule(orgId, vacancyId);
    return { scheduled: true };
  } catch {
    return { scheduled: false };
  }
}

export interface JobView { id: string; stage: Stage; label: string; name: string; message: string | null; applicationId: string | null; running: boolean }
export interface ProgressView { total: number; waiting: number; processing: number; ready: number; attention: number; partial: number; active: number; jobs: JobView[] }

/** Persisted progress for a vacancy (never estimated). */
export async function processingStatus(orgId: string, vacancyId: string): Promise<ProgressView | null> {
  if (!Id.safeParse(vacancyId).success) return null;
  try {
    const { supabase } = await authorize(orgId, "org.view");
    const p = await progressOf(supabase, orgId, vacancyId);
    const appIds = p.jobs.map((j) => j.application_id).filter(Boolean) as string[];
    const docIds = p.jobs.map((j) => j.document_id).filter(Boolean) as string[];
    const [apps, docs] = await Promise.all([
      appIds.length ? supabase.from("applications").select("id, candidate_id").in("id", appIds) : Promise.resolve({ data: [] }),
      docIds.length ? supabase.from("candidate_documents").select("id, file_name").in("id", docIds) : Promise.resolve({ data: [] }),
    ]);
    const appRows = (apps.data ?? []) as { id: string; candidate_id: string }[];
    const cands = appRows.length ? await supabase.from("candidates").select("id, full_name").in("id", [...new Set(appRows.map((a) => a.candidate_id))]) : { data: [] };
    const nameOfCand = new Map(((cands.data ?? []) as { id: string; full_name: string }[]).map((c) => [c.id, c.full_name]));
    const nameOfApp = new Map(appRows.map((a) => [a.id, nameOfCand.get(a.candidate_id) ?? ""]));
    const nameOfDoc = new Map(((docs.data ?? []) as { id: string; file_name: string }[]).map((d) => [d.id, d.file_name]));
    const now = Date.now();
    const jobs: JobView[] = p.jobs.map((j) => ({
      id: j.id, stage: j.stage, label: STAGE_LABEL[j.stage], message: j.message, applicationId: j.application_id,
      name: (j.application_id && nameOfApp.get(j.application_id)) || (j.document_id && nameOfDoc.get(j.document_id)) || "Candidate",
      running: !!j.locked_until && new Date(j.locked_until).getTime() > now,
    }));
    return { total: p.total, waiting: p.waiting, processing: p.processing, ready: p.ready, attention: p.attention, partial: p.partial, active: p.waiting + p.processing, jobs };
  } catch {
    return null;
  }
}

/** Retry a job that needs attention, from the stage that failed. Completed stages are not repeated. */
export async function retryProcessing(orgId: string, vacancyId: string, jobId: string): Promise<ActionResult> {
  if (!Id.safeParse(jobId).success || !Id.safeParse(vacancyId).success) return { error: "Unknown job." };
  try {
    const { supabase } = await authorize(orgId, "candidates.upload");
    const { data: job, error } = await supabase.from("processing_jobs").select("id, generation, application_id").eq("id", jobId).eq("organization_id", orgId).maybeSingle();
    if (error) throw error;
    if (!job) return { error: "Unknown job." };
    const { error: ue } = await supabase.from("processing_jobs").update({
      stage: job.application_id ? "verifying" : "queued", attempts: 0, generation: job.generation + 1, next_run_at: new Date().toISOString(), locked_until: null, message: null,
    }).eq("id", jobId);
    if (ue) throw ue;
    schedule(orgId, vacancyId);
  } catch (e) {
    return { error: toUserError(e, "retryProcessing") };
  }
  return { message: "Retrying." };
}

const What = z.enum(["evidence", "notes", "assessment"]);

/** Secondary controls: refresh repository evidence, regenerate AI notes or re-run the assessment. */
export async function refreshCandidate(orgId: string, vacancyId: string, applicationId: string, what: string, _: ActionResult, __: FormData): Promise<ActionResult> {
  const w = What.safeParse(what);
  if (!w.success || !Id.safeParse(applicationId).success || !Id.safeParse(vacancyId).success) return { error: "Unknown request." };
  try {
    const { supabase } = await authorize(orgId, "evaluations.run");
    await requeueApplication(supabase, orgId, applicationId, w.data === "evidence" ? "verifying" : w.data === "notes" ? "notes" : "scoring", { force: w.data !== "assessment" });
    schedule(orgId, vacancyId);
  } catch (e) {
    return { error: toUserError(e, "refreshCandidate") };
  }
  revalidatePath(vacancyPath(orgId, vacancyId), "layout");
  return { message: w.data === "evidence" ? "Repository evidence is being refreshed." : w.data === "notes" ? "AI reading notes are being regenerated." : "The assessment is being recalculated." };
}

const Relation = z.enum(Object.keys(RELATION_LABEL) as [RepoRelation, ...RepoRelation[]]);

/** A recruiter states how the candidate relates to a repository; evidence and scores refresh automatically. */
export async function updateRepoRelation(orgId: string, vacancyId: string, applicationId: string, url: string, _: ActionResult, form: FormData): Promise<ActionResult> {
  const rel = Relation.safeParse(form.get("relation"));
  if (!rel.success || !Id.safeParse(applicationId).success) return { error: "Choose how the candidate was involved." };
  try {
    const { supabase } = await authorize(orgId, "candidates.upload");
    const { data: app, error } = await supabase.from("applications").select("candidate_id").eq("id", applicationId).eq("organization_id", orgId).maybeSingle();
    if (error) throw error;
    if (!app) return { error: "Candidate not found." };
    const r = await setRepoRelation(supabase, app.candidate_id, url, rel.data);
    if (r.error) return { error: r.error };
    await requeueApplication(supabase, orgId, applicationId, "verifying", { force: true });
    schedule(orgId, vacancyId);
  } catch (e) {
    return { error: toUserError(e, "updateRepoRelation") };
  }
  revalidatePath(vacancyPath(orgId, vacancyId), "layout");
  return { message: "Saved. Evidence and the assessment are being refreshed." };
}

import "server-only";
import type { createClient } from "@/lib/supabase/server";
import { evaluateApplication, processDocument } from "./service";
import { latestVerifications, verifyRepository, FORENSICS_VERSION } from "@/lib/forensics/service";
import { generateInsight } from "./insights-service";
import { SigningNotConfigured } from "./signing";
import { readProfile } from "@/lib/ingest/extract";

type DB = Awaited<ReturnType<typeof createClient>>;

/**
 * Automated candidate processing.
 *
 * Every uploaded resume gets a persisted job that moves through
 *   queued → reading → verifying → scoring → notes → ready | partial | attention.
 * - Jobs live in public.processing_jobs, so a reload or a closed browser never loses progress.
 * - A lease (locked_until) lets exactly one worker advance a job; an expired lease means the job is resumable.
 * - `generation` is bumped whenever a job is re-requested, and every write is conditional on it, so a stale
 *   worker can never overwrite a newer request.
 * - External calls are bounded: at most MAX_REPOS repositories per candidate, two candidates at a time, and
 *   transient failures retry with exponential backoff. GitHub or Gemini being unavailable is a processing state,
 *   never an assessment finding. Hiring decisions and human assessments are never automated.
 */

export type Stage = "queued" | "reading" | "verifying" | "scoring" | "notes" | "ready" | "attention" | "partial";
export const ACTIVE: Stage[] = ["queued", "reading", "verifying", "scoring", "notes"];
export const FINAL: Stage[] = ["ready", "attention", "partial"];

export interface Job {
  id: string; organization_id: string; vacancy_id: string; document_id: string | null; application_id: string | null;
  stage: Stage; verify_state: string; notes_state: string; force: boolean; attempts: number; generation: number;
  next_run_at: string; locked_until: string | null; message: string | null; created_at: string; updated_at: string;
}

export const LEASE_MS = 150_000;
export const MAX_ATTEMPTS = 4;
export const MAX_REPOS = 3;
const backoff = (attempt: number) => Math.min(15_000 * 4 ** Math.max(0, attempt - 1), 10 * 60_000);
const iso = (ms: number) => new Date(ms).toISOString();
const JOB_COLS = "id, organization_id, vacancy_id, document_id, application_id, stage, verify_state, notes_state, force, attempts, generation, next_run_at, locked_until, message, created_at, updated_at";

// ---------------------------------------------------------------- enqueueing

/** Queues freshly uploaded documents (idempotent: one job per document). */
export async function enqueueDocuments(db: DB, orgId: string, vacancyId: string, docIds: string[]): Promise<number> {
  if (!docIds.length) return 0;
  const rows = docIds.map((document_id) => ({ organization_id: orgId, vacancy_id: vacancyId, document_id }));
  const { error } = await db.from("processing_jobs").upsert(rows, { onConflict: "document_id", ignoreDuplicates: true });
  if (error) throw new Error(`queue documents: ${error.message}`);
  // Re-queue documents whose earlier job needed attention (e.g. the file arrived late).
  const { error: e2 } = await db.from("processing_jobs").update({ stage: "queued", attempts: 0, next_run_at: iso(Date.now()), locked_until: null, message: null })
    .in("document_id", docIds).eq("stage", "attention").is("application_id", null);
  if (e2) throw new Error(`requeue documents: ${e2.message}`);
  return docIds.length;
}

/**
 * Asks for downstream work on one application again, from `from` onward (dependency-aware invalidation):
 *   verifying: repositories or claims changed (scoring and notes follow);
 *   scoring: rubric, corrections or reviewer scores changed (notes refresh only if the evaluation changed);
 *   notes: regenerate AI notes only.
 */
export async function requeueApplication(db: DB, orgId: string, applicationId: string, from: "verifying" | "scoring" | "notes", opts: { force?: boolean } = {}) {
  const app = await db.from("applications").select("id, vacancy_id, document_id").eq("id", applicationId).eq("organization_id", orgId).maybeSingle();
  if (app.error) throw new Error(`application: ${app.error.message}`);
  if (!app.data) return;
  const reset = {
    stage: from, attempts: 0, next_run_at: iso(Date.now()), locked_until: null, message: null, force: !!opts.force,
    ...(from === "verifying" ? { verify_state: "pending", notes_state: "pending" } : from === "notes" ? { notes_state: "pending" } : {}),
  };
  const existing = await db.from("processing_jobs").select("id, generation")
    .or(`application_id.eq.${applicationId}${app.data.document_id ? `,document_id.eq.${app.data.document_id}` : ""}`).limit(1).maybeSingle();
  if (existing.error) throw new Error(`job lookup: ${existing.error.message}`);
  if (existing.data) {
    const { error } = await db.from("processing_jobs").update({ ...reset, application_id: applicationId, generation: existing.data.generation + 1 }).eq("id", existing.data.id);
    if (error) throw new Error(`requeue: ${error.message}`);
  } else {
    const { error } = await db.from("processing_jobs").insert({ organization_id: orgId, vacancy_id: app.data.vacancy_id, application_id: applicationId, document_id: app.data.document_id, ...reset });
    if (error) throw new Error(`queue application: ${error.message}`);
  }
}

/** Re-scores every application of a vacancy after a rubric change. No GitHub or Gemini calls are repeated. */
export async function requeueVacancy(db: DB, orgId: string, vacancyId: string) {
  const apps = await db.from("applications").select("id").eq("vacancy_id", vacancyId).eq("organization_id", orgId).limit(1000);
  if (apps.error) throw new Error(`applications: ${apps.error.message}`);
  for (const a of apps.data ?? []) await requeueApplication(db, orgId, a.id, "scoring");
  return apps.data?.length ?? 0;
}

// ---------------------------------------------------------------- running

async function claim(db: DB, job: Job): Promise<Job | null> {
  const now = Date.now();
  const { data, error } = await db.from("processing_jobs")
    .update({ locked_until: iso(now + LEASE_MS), stage: job.stage === "queued" ? "reading" : job.stage })
    .eq("id", job.id).eq("generation", job.generation).in("stage", ACTIVE).lte("next_run_at", iso(now))
    .or(`locked_until.is.null,locked_until.lt.${iso(now)}`)
    .select(JOB_COLS);
  if (error) throw new Error(`claim job: ${error.message}`);
  return (data?.[0] as Job | undefined) ?? null;
}

/** Writes a job update only if nobody re-requested it meanwhile. Returns false when the job went stale. */
async function save(db: DB, job: Job, patch: Partial<Job>): Promise<boolean> {
  const { data, error } = await db.from("processing_jobs").update({ ...patch, locked_until: patch.locked_until === undefined ? iso(Date.now() + LEASE_MS) : patch.locked_until })
    .eq("id", job.id).eq("generation", job.generation).select("id");
  if (error) throw new Error(`save job: ${error.message}`);
  Object.assign(job, patch);
  return !!data?.length;
}

const finish = (job: Job): Partial<Job> => ({
  stage: job.verify_state === "unavailable" || job.notes_state === "unavailable" ? "partial" : "ready",
  locked_until: null, attempts: 0, force: false,
});

async function retryLater(db: DB, job: Job, message: string): Promise<void> {
  const attempts = job.attempts + 1;
  if (attempts >= MAX_ATTEMPTS) { await save(db, job, { stage: "attention", attempts, message: message.slice(0, 500), locked_until: null }); return; }
  await save(db, job, { attempts, message: `Retrying: ${message}`.slice(0, 500), next_run_at: iso(Date.now() + backoff(attempts)), locked_until: null });
}

/** Advances one claimed job as far as it can go. Never throws for an individual candidate's failure. */
export async function advance(db: DB, actorId: string, job: Job): Promise<Stage> {
  try {
    for (let guard = 0; guard < 8; guard++) {
      switch (job.stage) {
        case "queued":
        case "reading": {
          if (!job.document_id) { if (!(await save(db, job, { stage: "verifying" }))) return job.stage; break; }
          const out = await processDocument(db, actorId, job.organization_id, job.document_id, { evaluate: false });
          if (out.status === "parsed" || out.status === "needs_review") {
            if (!(await save(db, job, { stage: "verifying", application_id: out.applicationId ?? null, attempts: 0, message: out.status === "needs_review" ? "Some details need a human check." : null }))) return job.stage;
            break;
          }
          if (out.status === "duplicate") { await save(db, job, { stage: "ready", verify_state: "none", notes_state: "skipped", locked_until: null, message: out.message }); return "ready"; }
          if (out.status === "failed") { await save(db, job, { stage: "attention", locked_until: null, message: out.message }); return "attention"; }
          // awaiting_upload / processing elsewhere: try again shortly.
          await retryLater(db, job, out.message);
          return job.stage;
        }
        case "verifying": {
          const appId = job.application_id!;
          const app = await db.from("applications").select("candidate_id").eq("id", appId).single();
          if (app.error) throw new Error(app.error.message);
          const cand = await db.from("candidates").select("profile").eq("id", app.data.candidate_id).single();
          if (cand.error) throw new Error(cand.error.message);
          const repos = readProfile(cand.data.profile).repos.slice(0, MAX_REPOS);
          if (repos.length === 0) { if (!(await save(db, job, { stage: "scoring", verify_state: "none" }))) return job.stage; break; }
          const reports = await latestVerifications(db, app.data.candidate_id);
          let unavailable = false;
          for (const url of repos) {
            const last = reports.find((r) => r.repo_url.toLowerCase() === url.toLowerCase());
            const fresh = last && ["completed", "unavailable"].includes(last.status) && (last.context as { engineVersion?: string })?.engineVersion === FORENSICS_VERSION;
            if (fresh && !job.force) continue; // relevant inputs unchanged: no repeated GitHub requests
            const out = await verifyRepository(db, actorId, job.organization_id, appId, url);
            if (out.status === "failed" && out.transient) {
              if (job.attempts + 1 < MAX_ATTEMPTS) { await retryLater(db, job, `GitHub is unavailable (${out.message}). Other stages continue after retry.`); return job.stage; }
              unavailable = true;
            } else if (out.status === "failed") unavailable = true;
          }
          if (!(await save(db, job, { stage: "scoring", verify_state: unavailable ? "unavailable" : "done", attempts: 0, message: unavailable ? "Repository check unavailable; assessed without it." : null }))) return job.stage;
          break;
        }
        case "scoring": {
          try {
            await evaluateApplication(db, actorId, job.application_id!);
          } catch (e) {
            if (e instanceof SigningNotConfigured) { await save(db, job, { stage: "attention", locked_until: null, message: e.message }); return "attention"; }
            await retryLater(db, job, `Assessment could not be saved (${(e as Error).message}).`);
            return job.stage;
          }
          if (!(await save(db, job, { stage: "notes", attempts: 0 }))) return job.stage;
          break;
        }
        case "notes": {
          // Notes already written and nothing asked for new ones (rubric or reviewer-score changes): no model call.
          if (job.notes_state === "done" && !job.force) { const p = finish(job); await save(db, job, p); return p.stage!; }
          const out = await generateInsight(db, actorId, job.organization_id, job.application_id!, { force: job.force });
          const notes_state = out.ok ? "done" : out.skipped ? "skipped" : "unavailable";
          const patch = { ...finish({ ...job, notes_state }), notes_state, message: notes_state === "unavailable" ? "AI reading notes are temporarily unavailable. The assessment is complete." : job.message };
          await save(db, job, patch);
          return patch.stage!;
        }
        default:
          return job.stage;
      }
    }
    return job.stage;
  } catch (e) {
    console.error("[pipeline]", (e as Error).message);
    await retryLater(db, job, "Processing failed unexpectedly.").catch(() => undefined);
    return job.stage;
  }
}

/** Due, unlocked jobs for an organization (optionally one vacancy), oldest first. */
export async function dueJobs(db: DB, orgId: string, vacancyId?: string, limit = 10): Promise<Job[]> {
  const now = iso(Date.now());
  let q = db.from("processing_jobs").select(JOB_COLS).eq("organization_id", orgId).in("stage", ACTIVE).lte("next_run_at", now)
    .or(`locked_until.is.null,locked_until.lt.${now}`).order("created_at", { ascending: true }).limit(limit);
  if (vacancyId) q = q.eq("vacancy_id", vacancyId);
  const { data, error } = await q;
  if (error) throw new Error(`due jobs: ${error.message}`);
  return (data ?? []) as Job[];
}

/**
 * Processes due jobs with bounded concurrency until none are left or the time budget is used.
 * Each lane claims one job at a time, so a batch of 25 resumes never calls GitHub or Gemini 25 times at once.
 */
export async function runQueue(db: DB, actorId: string, orgId: string, opts: { vacancyId?: string; budgetMs?: number; concurrency?: number } = {}) {
  const deadline = Date.now() + (opts.budgetMs ?? 240_000);
  const lanes = Math.max(1, Math.min(opts.concurrency ?? 2, 3));
  let processed = 0;
  const lane = async () => {
    while (Date.now() < deadline - 20_000) {
      const due = await dueJobs(db, orgId, opts.vacancyId, lanes * 2);
      let claimed: Job | null = null;
      for (const j of due) if ((claimed = await claim(db, j))) break;
      if (!claimed) return;
      await advance(db, actorId, claimed);
      processed++;
    }
  };
  await Promise.all(Array.from({ length: lanes }, lane));
  return { processed };
}

export interface Progress { total: number; waiting: number; processing: number; ready: number; attention: number; partial: number; jobs: Job[] }

export async function progressOf(db: DB, orgId: string, vacancyId: string): Promise<Progress> {
  const { data, error } = await db.from("processing_jobs").select(JOB_COLS).eq("organization_id", orgId).eq("vacancy_id", vacancyId).order("created_at", { ascending: true }).limit(1000);
  if (error) throw new Error(`progress: ${error.message}`);
  const jobs = (data ?? []) as Job[];
  const now = Date.now();
  const running = (j: Job) => ACTIVE.includes(j.stage) && j.locked_until && new Date(j.locked_until).getTime() > now;
  return {
    total: jobs.length,
    processing: jobs.filter(running).length,
    waiting: jobs.filter((j) => ACTIVE.includes(j.stage) && !running(j)).length,
    ready: jobs.filter((j) => j.stage === "ready").length,
    partial: jobs.filter((j) => j.stage === "partial").length,
    attention: jobs.filter((j) => j.stage === "attention").length,
    jobs,
  };
}

/** Recruiter-facing wording for a stage. */
export const STAGE_LABEL: Record<Stage, string> = {
  queued: "Queued", reading: "Reading resume", verifying: "Checking project evidence", scoring: "Calculating assessment",
  notes: "Writing reading notes", ready: "Ready for review", attention: "Needs attention", partial: "Partially completed",
};

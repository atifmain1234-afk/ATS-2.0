import "server-only";
import type { createClient } from "@/lib/supabase/server";
import type { ClaimAudit } from "@/lib/types";
import { parseRepoUrl, RepoError, snapshotRepo } from "@/lib/github";
import { analyze, mergeAudits } from "@/lib/verify";
import { readProfile } from "@/lib/ingest/extract";
import { signPayload } from "@/lib/recruitment/signing";

type DB = Awaited<ReturnType<typeof createClient>>;
export const FORENSICS_VERSION = "forensics-1.0.0";

export interface StoredVerification {
  id: string; repo_url: string; status: "completed" | "unavailable" | "failed"; commit_sha: string | null; findings: ClaimAudit[];
  evidenced_skills: string[]; context: Record<string, unknown>; questions: { q: string; anchor: string }[]; error: string | null; created_at: string;
}

/** Latest report per repository for a candidate (read through RLS). */
export async function latestVerifications(db: DB, candidateId: string): Promise<StoredVerification[]> {
  const { data, error } = await db.from("repository_verifications")
    .select("id, repo_url, status, commit_sha, findings, evidenced_skills, context, questions, error, created_at")
    .eq("candidate_id", candidateId).order("created_at", { ascending: false }).limit(50);
  if (error) throw new Error(`forensic reports: ${error.message}`);
  const seen = new Set<string>();
  return ((data ?? []) as StoredVerification[]).filter((v) => !seen.has(v.repo_url) && !!seen.add(v.repo_url));
}

/** What the scoring engine needs from stored forensic reports. */
export function forensicInput(reports: StoredVerification[], repos: string[]) {
  const done = reports.filter((r) => r.status === "completed");
  const claims = done.reduce<ClaimAudit[]>((acc, r) => mergeAudits(acc, r.findings), []);
  const codeSkills = [...new Set(done.flatMap((r) => r.evidenced_skills))];
  const pendingRepos = repos.filter((u) => !reports.some((r) => r.repo_url === u));
  const verification: "available" | "not_run" = done.length === 0 && pendingRepos.length > 0 ? "not_run" : "available";
  return { claims, codeSkills, verification };
}

export type VerifyOutcome = { status: "completed" | "unavailable" | "failed"; message: string };

/**
 * Static forensic inspection of ONE public repository listed for the candidate, pinned to its head commit.
 * Candidate code is read as text through the GitHub API and never executed. The report is signed and stored;
 * a private, missing or rate-limited repository is recorded as such and is never a negative signal.
 */
export async function verifyRepository(db: DB, actorId: string, orgId: string, applicationId: string, repoUrl: string): Promise<VerifyOutcome> {
  const parsed = parseRepoUrl(repoUrl);
  if (!parsed) return { status: "failed", message: "Only https://github.com/<owner>/<repo> links can be verified." };
  const url = `https://github.com/${parsed.owner}/${parsed.repo}`;
  const app = await db.from("applications").select("candidate_id").eq("id", applicationId).eq("organization_id", orgId).maybeSingle();
  if (app.error) throw new Error(`application: ${app.error.message}`);
  if (!app.data) return { status: "failed", message: "Candidate not found." };
  const cand = await db.from("candidates").select("profile").eq("id", app.data.candidate_id).single();
  if (cand.error) throw new Error(`candidate: ${cand.error.message}`);
  const profile = readProfile(cand.data.profile);
  if (!profile.repos.some((r) => r.toLowerCase() === url.toLowerCase())) return { status: "failed", message: "Add this repository to the candidate's details first." };

  let body: Record<string, unknown>;
  let out: VerifyOutcome;
  try {
    const snap = await snapshotRepo(url);
    const a = analyze(profile.claims, [snap]);
    body = {
      status: "completed", commit_sha: snap.commitSha, findings: a.claims, evidenced_skills: a.evidencedSkills, questions: a.questions,
      // Neutral repository context only: no claims about authorship or AI assistance (F6).
      context: { defaultBranch: snap.defaultBranch, commits: snap.commits, filesInTree: snap.tree.length, filesInspected: snap.filesInspected,
        truncated: snap.truncated, language: snap.language ?? null, bytesRead: snap.bytesRead, requests: snap.requests },
    };
    const supported = a.claims.filter((c) => c.status === "Supported" || c.status === "Partially Supported").length;
    out = { status: "completed", message: `Inspected ${snap.filesInspected} file(s) at ${snap.commitSha.slice(0, 7)}: ${supported} of ${a.claims.length} claim(s) supported or partly supported.` };
  } catch (e) {
    if (!(e instanceof RepoError)) throw e;
    const unavailable = e.code === "not_found";
    body = { status: unavailable ? "unavailable" : "failed", commit_sha: null, findings: [], evidenced_skills: [], questions: [], context: {}, error: e.message.slice(0, 300) };
    out = { status: unavailable ? "unavailable" : "failed", message: unavailable ? "Repository not found or private. This is not a negative signal." : e.message };
  }
  const signed = signPayload("verification", actorId, { candidate_id: app.data.candidate_id, repo_url: url, engine_version: FORENSICS_VERSION, ...body });
  const { error } = await db.rpc("record_verification", signed);
  if (error) throw new Error(`save forensic report: ${error.message}`);
  return out;
}

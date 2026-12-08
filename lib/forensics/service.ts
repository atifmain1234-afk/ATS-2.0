import "server-only";
import type { createClient } from "@/lib/supabase/server";
import type { ClaimAudit } from "@/lib/types";
import { parseRepoUrl, RepoError, snapshotRepo } from "@/lib/github";
import { analyze, mergeAudits } from "@/lib/verify";
import { readProfile, type CandidateProfile } from "@/lib/ingest/extract";
import { CREDITED, RELATION_LABEL, type RepoRelation } from "@/lib/claims";
import { signPayload } from "@/lib/recruitment/signing";

type DB = Awaited<ReturnType<typeof createClient>>;
export const FORENSICS_VERSION = "forensics-2.0.0";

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

export const relationOf = (r: Pick<StoredVerification, "context">): RepoRelation => {
  const v = (r.context as { relation?: string })?.relation;
  return v && v in RELATION_LABEL ? (v as RepoRelation) : "unclear";
};

/**
 * What the scoring engine needs from stored forensic reports. Only repositories the resume declares as the
 * candidate's own (or team) work are credited; references, forks, tutorials and unclear links are reported but
 * never counted as the candidate's project evidence (ATS-011).
 */
export function forensicInput(reports: StoredVerification[], profile: Pick<CandidateProfile, "repos" | "repoLinks">) {
  const done = reports.filter((r) => r.status === "completed");
  const credited = done.filter((r) => CREDITED.includes(relationOf(r)));
  const claims = credited.reduce<ClaimAudit[]>((acc, r) => mergeAudits(acc, r.findings), []);
  const codeSkills = [...new Set(credited.flatMap((r) => r.evidenced_skills))];
  const relationFor = (u: string) => profile.repoLinks.find((l) => l.url.toLowerCase() === u.toLowerCase())?.relation ?? "unclear";
  const eligible = profile.repos.filter((u) => CREDITED.includes(relationFor(u)));
  const pendingRepos = eligible.filter((u) => !reports.some((r) => r.repo_url === u));
  const verification: "available" | "not_run" = credited.length === 0 && pendingRepos.length > 0 ? "not_run" : "available";
  const excludedRepos = profile.repos.filter((u) => !CREDITED.includes(relationFor(u))).map((u) => ({ url: u, relation: relationFor(u) }));
  return { claims, codeSkills, verification, excludedRepos };
}

export type VerifyOutcome = { status: "completed" | "unavailable" | "failed"; message: string; transient?: boolean };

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
  const link = profile.repoLinks.find((l) => l.url.toLowerCase() === url.toLowerCase());
  let relation: RepoRelation = link?.relation ?? "unclear";
  let basis = link?.basis ?? "Added without resume context.";
  // Claims the resume ties to this repository; unattached claims only for the candidate's declared work.
  const details = profile.claimDetails.length ? profile.claimDetails : profile.claims.map((text) => ({ text, context: text, kind: "implementation" as const }));
  const claimsFor = (rel: RepoRelation) => details
    .filter((d) => d.kind === "implementation" && !("unreliable" in d && d.unreliable))
    .filter((d) => ("repo" in d && d.repo) ? d.repo!.toLowerCase() === url.toLowerCase() : CREDITED.includes(rel) || rel === "unclear")
    .map((d) => d.text).slice(0, 12);

  let body: Record<string, unknown>;
  let out: VerifyOutcome;
  try {
    const snap = await snapshotRepo(url);
    if (snap.fork && (relation === "personal" || relation === "unclear")) {
      relation = "fork_or_tutorial";
      basis = `GitHub marks this repository as a fork${snap.parent ? ` of ${snap.parent}` : ""}. ${basis}`;
    }
    const a = analyze(claimsFor(relation), [snap], relation);
    body = {
      status: "completed", commit_sha: snap.commitSha, findings: a.claims, evidenced_skills: a.evidencedSkills, questions: a.questions,
      // Neutral repository context only: no claims about authorship or AI assistance (F6).
      context: { engineVersion: FORENSICS_VERSION, relation, relationBasis: basis.slice(0, 300), defaultBranch: snap.defaultBranch, commits: snap.commits, filesInTree: snap.tree.length,
        filesInspected: snap.filesInspected, sourceFiles: snap.sourceFiles, docFiles: snap.docFiles, truncated: snap.truncated,
        language: snap.language ?? null, fork: snap.fork, parent: snap.parent, bytesRead: snap.bytesRead, requests: snap.requests },
    };
    const supported = a.claims.filter((c) => c.status === "Supported" || c.status === "Partially Supported").length;
    out = !a.inspection.meaningful
      ? { status: "completed", message: `No source code could be inspected at ${snap.commitSha.slice(0, 7)}${snap.docFiles ? ` (only ${snap.docFiles} documentation file${snap.docFiles > 1 ? "s" : ""})` : ""}. Claims are marked "can't verify", not negative.` }
      : { status: "completed", message: `Inspected ${snap.sourceFiles} source file(s) at ${snap.commitSha.slice(0, 7)}: ${supported} of ${a.claims.length} claim(s) supported or partly supported.${CREDITED.includes(relation) ? "" : ` ${RELATION_LABEL[relation]}: not credited as the candidate's own work.`}` };
  } catch (e) {
    if (!(e instanceof RepoError)) throw e;
    const unavailable = e.code === "not_found";
    body = { status: unavailable ? "unavailable" : "failed", commit_sha: null, findings: [], evidenced_skills: [], questions: [], context: { engineVersion: FORENSICS_VERSION, relation, relationBasis: basis.slice(0, 300) }, error: e.message.slice(0, 300) };
    out = { status: unavailable ? "unavailable" : "failed", message: unavailable ? "Repository not found or private. This is not a negative signal." : e.message, transient: e.code === "rate_limited" || e.code === "failed" || e.code === "limit" };
  }
  const signed = signPayload("verification", actorId, { candidate_id: app.data.candidate_id, repo_url: url, engine_version: FORENSICS_VERSION, ...body });
  const { error } = await db.rpc("record_verification", signed);
  if (error) throw new Error(`save forensic report: ${error.message}`);
  return out;
}

import "server-only";
import { createHash, randomUUID } from "node:crypto";
import type { createClient } from "@/lib/supabase/server";
import type { Rubric } from "@/lib/types";
import { evaluate, ENGINE_VERSION, type EvaluationResult, type ScoringInput } from "@/lib/engine/evaluate";
import { extractionLevel, unreliablePages, type Diagnostic } from "@/lib/pdf/layout";
import { parsePdfBytes, PdfError } from "@/lib/ingest/pdf";
import { signPayload } from "./signing";
import { forensicInput, latestVerifications } from "@/lib/forensics/service";
import { extractCandidate, manualLines, readProfile, type CandidateProfile, type Sourced } from "@/lib/ingest/extract";
import type { RepoRelation } from "@/lib/claims";

type DB = Awaited<ReturnType<typeof createClient>>;

export const RESUME_BUCKET = "resumes";
export const MAX_RESUME_BYTES = 5 * 1024 * 1024;

const sha256 = (b: Uint8Array | string) => createHash("sha256").update(b).digest("hex");

/** Like must(), for .single(): a missing row is an error too. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;
function mustOne<T = Row>(r: { data: unknown; error: { message: string; code?: string } | null }, what: string): T {
  const d = must(r, what);
  if (d === null || d === undefined) throw new Error(`${what}: not found`);
  return d as T;
}

/** Throws database errors instead of swallowing them. */
function must<T>(r: { data: T; error: { message: string; code?: string } | null }, what: string): T {
  if (r.error) throw Object.assign(new Error(`${what}: ${r.error.message}`), { code: r.error.code });
  return r.data;
}

export interface StoredEvaluation extends EvaluationResult { inputsHash: string; rubricVersion: number }

// ---------------------------------------------------------------- evaluation

export async function loadRubricVersion(db: DB, id: string): Promise<{ id: string; version: number; rubric: Rubric }> {
  const r = mustOne(await db.from("rubric_versions").select("id, version, rubric").eq("id", id).single(), "rubric version");
  return r as { id: string; version: number; rubric: Rubric };
}

/** Everything the engine needs for one application, read through RLS. */
export async function scoringInput(db: DB, applicationId: string, rubricVersionId: string): Promise<ScoringInput> {
  const app = mustOne(await db.from("applications").select("id, candidate_id, document_id").eq("id", applicationId).single(), "application");
  const [cand, doc, assess, reports] = await Promise.all([
    db.from("candidates").select("profile").eq("id", app.candidate_id).single(),
    app.document_id ? db.from("candidate_documents").select("status, page_texts, diagnostics").eq("id", app.document_id).single() : Promise.resolve({ data: null, error: null }),
    db.from("criterion_assessments").select("criterion_id, points, note, assessed_by, assessed_at")
      .eq("application_id", applicationId).eq("rubric_version_id", rubricVersionId).order("assessed_at", { ascending: false }),
    latestVerifications(db, app.candidate_id),
  ]);
  const profile = readProfile(mustOne(cand, "candidate").profile);
  const d = must(doc, "document") as { status: string; page_texts: string[] | null; diagnostics: Diagnostic[] | null } | null;
  const pages = Array.isArray(d?.page_texts) ? d.page_texts : [];
  const assessments: NonNullable<ScoringInput["assessments"]> = {};
  for (const a of must(assess, "assessments") ?? []) {
    if (!assessments[a.criterion_id]) assessments[a.criterion_id] = { points: Number(a.points), note: a.note, by: a.assessed_by, at: a.assessed_at };
  }
  return {
    pages,
    extraction: pages.length ? extractionLevel(pages) : "none",
    statedSkills: profile.skills,
    manualLines: manualLines(profile),
    ...forensicInput(reports, profile),
    repos: profile.repos,
    assessments,
    unreliablePages: unreliablePages(d?.diagnostics),
  };
}

/**
 * Computes and stores an evaluation of one application against the vacancy's CURRENT rubric version.
 * Skips the insert when nothing changed since the latest evaluation (same inputs, rubric and engine).
 */
export async function evaluateApplication(db: DB, actorId: string, applicationId: string): Promise<{ created: boolean; normalised: number | null } | { skipped: "no_rubric" }> {
  const app = mustOne(await db.from("applications").select("id, organization_id, vacancy_id").eq("id", applicationId).single(), "application");
  const vac = mustOne(await db.from("vacancies").select("current_rubric_version_id").eq("id", app.vacancy_id).single(), "vacancy");
  const rvId = vac.current_rubric_version_id as string | null;
  if (!rvId) return { skipped: "no_rubric" };
  const rv = await loadRubricVersion(db, rvId);
  const input = await scoringInput(db, applicationId, rvId);
  const inputsHash = sha256(JSON.stringify({ e: ENGINE_VERSION, rv: rvId, input }));
  const latest = must(await db.from("evaluations").select("inputs_hash, signed").eq("application_id", applicationId).eq("rubric_version_id", rvId)
    .order("created_at", { ascending: false }).limit(1), "latest evaluation") as unknown as { inputs_hash: string | null; signed: boolean }[];
  const result = evaluate(rv.rubric, input);
  if (latest[0]?.signed && latest[0].inputs_hash === inputsHash) return { created: false, normalised: result.normalised };
  const stored: StoredEvaluation = { ...result, inputsHash, rubricVersion: rv.version };
  // Written only through the signed database function; the database re-validates the result.
  const signed = signPayload("evaluation", actorId, {
    application_id: applicationId, rubric_version_id: rvId, engine_version: ENGINE_VERSION, inputs_hash: inputsHash, result: stored,
  });
  must(await db.rpc("record_evaluation", signed), "save evaluation");
  return { created: true, normalised: result.normalised };
}

// ---------------------------------------------------------------- ingestion

export type ProcessOutcome = { status: "parsed" | "needs_review" | "duplicate" | "failed" | "awaiting_upload" | "processing"; message: string; applicationId?: string };

const STALE_MS = 5 * 60_000;

function fileStem(name: string) {
  return name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 120) || "Unnamed candidate";
}

/** Merge a fresh extraction into a stored profile: manual entries survive, resume-sourced entries are replaced. */
export function mergeProfile(old: CandidateProfile, fresh: CandidateProfile): CandidateProfile {
  const keepManual = <T extends { source: string }>(a: T[], b: T[]) => [...a.filter((x) => x.source === "manual"), ...b];
  const manualSkills = old.skills.filter((s) => s.source === "manual");
  return {
    ...fresh,
    name: old.name?.source === "manual" ? old.name : fresh.name ?? old.name,
    email: old.email?.source === "manual" ? old.email : fresh.email ?? old.email,
    phone: old.phone?.source === "manual" ? old.phone : fresh.phone ?? old.phone,
    skills: [...manualSkills, ...fresh.skills.filter((s) => !manualSkills.some((m) => m.name === s.name))],
    education: keepManual(old.education, fresh.education),
    experience: keepManual(old.experience, fresh.experience),
    certifications: keepManual(old.certifications, fresh.certifications),
    publications: keepManual(old.publications, fresh.publications),
    links: keepManual(old.links, fresh.links),
    // A recruiter's correction of a repository's relationship survives a new resume.
    repoLinks: [...fresh.repoLinks.map((l) => old.repoLinks.find((o) => o.source === "manual" && o.url === l.url) ?? l),
      ...old.repoLinks.filter((o) => o.source === "manual" && !fresh.repoLinks.some((l) => l.url === o.url))],
  };
}

/**
 * Server-side processing of one uploaded resume: download from private storage, verify it is the file that
 * was registered (size, SHA-256, PDF signature), extract text per page, extract structured data, find or
 * create the candidate (deduplicated within the organization), file the application and evaluate it.
 * Extraction problems never become low scores: the document is marked for review instead.
 */
export async function processDocument(db: DB, actorId: string, orgId: string, docId: string, opts: { evaluate?: boolean } = {}): Promise<ProcessOutcome> {
  const doc = must(await db.from("candidate_documents").select("id, organization_id, vacancy_id, storage_path, file_name, size_bytes, sha256, status, updated_at")
    .eq("id", docId).eq("organization_id", orgId).maybeSingle(), "document");
  if (!doc) return { status: "failed", message: "Document not found." };
  if (["parsed", "needs_review", "duplicate"].includes(doc.status)) {
    // Already read (e.g. a resumed job): report the application it produced.
    const a = await db.from("applications").select("id").eq("document_id", docId).maybeSingle();
    return { status: doc.status as ProcessOutcome["status"], message: "Already processed.", applicationId: a.data?.id };
  }
  if (doc.status === "processing" && Date.now() - new Date(doc.updated_at).getTime() < STALE_MS) return { status: "processing", message: "Already being processed." };

  // Claim the document so two requests never process it twice.
  const claimed = must(await db.from("candidate_documents").update({ status: "processing", error: null }).eq("id", docId)
    .or(`status.in.(awaiting_upload,failed),and(status.eq.processing,updated_at.lt.${new Date(Date.now() - STALE_MS).toISOString()})`).select("id"), "claim document");
  if (!claimed?.length) return { status: "processing", message: "Already being processed." };

  const fail = async (message: string, diagnostics: Diagnostic[] = []): Promise<ProcessOutcome> => {
    must(await db.from("candidate_documents").update({ status: "failed", error: message.slice(0, 500), diagnostics, processed_at: new Date().toISOString() }).eq("id", docId), "mark failed");
    return { status: "failed", message };
  };

  try {
    const dl = await db.storage.from(RESUME_BUCKET).download(doc.storage_path);
    if (dl.error || !dl.data) {
      // The upload never arrived: reopen the path so the browser can upload again.
      must(await db.from("candidate_documents").update({ status: "awaiting_upload", error: "The file has not been uploaded yet." }).eq("id", docId), "reopen upload");
      return { status: "awaiting_upload", message: "The file has not been uploaded yet. Upload it again." };
    }
    const bytes = new Uint8Array(await dl.data.arrayBuffer());
    if (bytes.length > MAX_RESUME_BYTES) return fail("The file is larger than 5 MB.", [{ code: "too_large", message: "Larger than 5 MB." }]);
    if (bytes.length !== doc.size_bytes || sha256(bytes) !== doc.sha256) return fail("The stored file does not match the file that was registered. Upload it again.", [{ code: "hash_mismatch", message: "Size or SHA-256 differs from the registered file." }]);

    let parsed;
    try {
      parsed = await parsePdfBytes(bytes);
    } catch (e) {
      if (e instanceof PdfError) return fail(e.message, [{ code: e.code, message: e.message }]);
      throw e;
    }
    const pages = parsed.pages.map((p) => p.slice(0, 20_000));
    const fresh = extractCandidate(pages, { unreliablePages: unreliablePages(parsed.diagnostics) });
    const notes: Diagnostic[] = [...parsed.diagnostics];

    // ---- find or create the candidate (organization boundary)
    let candidateId: string | null = null;
    let matched = false;
    const email = fresh.email?.value.toLowerCase() ?? null;
    if (email) {
      const hit = must(await db.from("candidates").select("id").eq("organization_id", orgId).eq("email_norm", email).maybeSingle(), "match by email");
      if (hit) { candidateId = hit.id; matched = true; }
    } else if (fresh.phone) {
      const digits = fresh.phone.value.replace(/\D/g, "");
      const hits = must(await db.from("candidates").select("id").eq("organization_id", orgId).eq("phone_norm", digits).limit(2), "match by phone");
      if (hits?.length === 1) { candidateId = hits[0].id; matched = true; }
    }
    if (!candidateId) {
      const ins = await db.from("candidates").insert({
        organization_id: orgId, full_name: fresh.name?.value || fileStem(doc.file_name),
        email: fresh.email?.value ?? null, phone: fresh.phone?.value ?? null, profile: fresh,
      }).select("id").single();
      if (ins.error?.code === "23505" && email) { // created concurrently by another upload of the same person
        candidateId = mustOne(await db.from("candidates").select("id").eq("organization_id", orgId).eq("email_norm", email).single(), "match by email").id;
        matched = true;
      } else {
        candidateId = mustOne(ins, "create candidate").id;
      }
    }

    // ---- file the application (one per candidate per vacancy)
    const appIns = await db.from("applications").insert({ organization_id: orgId, vacancy_id: doc.vacancy_id, candidate_id: candidateId, document_id: docId }).select("id").single();
    if (appIns.error?.code === "23505") {
      const existing = mustOne(await db.from("applications").select("id, document_id").eq("vacancy_id", doc.vacancy_id).eq("candidate_id", candidateId).single(), "existing application");
      must(await db.from("candidate_documents").update({
        status: "duplicate", candidate_id: candidateId, duplicate_of: existing.document_id, pages: parsed.totalPages, page_texts: pages,
        diagnostics: notes, processed_at: new Date().toISOString(),
      }).eq("id", docId), "mark duplicate");
      return { status: "duplicate", message: "This candidate is already in this vacancy. The earlier resume and profile were kept.", applicationId: existing.id };
    }
    const applicationId: string = mustOne(appIns, "create application").id;
    if (matched) {
      // A known candidate applying to another vacancy: the newest resume refreshes the profile; manual corrections stay.
      const old = mustOne(await db.from("candidates").select("profile").eq("id", candidateId).single(), "candidate");
      must(await db.from("candidates").update({ profile: mergeProfile(readProfile(old.profile), fresh) }).eq("id", candidateId), "update candidate");
      notes.push({ code: "note", message: `Matched an existing candidate in this organization by ${email ? "email" : "phone"}; profile updated from this resume (manual corrections kept).` });
    }

    const needsReview = parsed.extraction !== "complete" || !fresh.name || !fresh.email;
    if (!fresh.name) notes.push({ code: "note", message: "No name found; the file name was used. Correct it on the candidate page." });
    if (!fresh.email && parsed.extraction !== "none") notes.push({ code: "note", message: "No email address found. Duplicates can only be detected by phone or file." });
    const status = needsReview ? "needs_review" : "parsed";
    must(await db.from("candidate_documents").update({
      status, candidate_id: candidateId, pages: parsed.totalPages, page_texts: pages, diagnostics: notes.slice(0, 40), processed_at: new Date().toISOString(),
    }).eq("id", docId), "save extraction");

    let evalNote = "";
    if (opts.evaluate !== false) try {
      await evaluateApplication(db, actorId, applicationId);
    } catch (e) {
      // Extraction succeeded; the evaluation can be re-run later. Recorded, not swallowed.
      evalNote = ` Not evaluated yet: ${(e as Error).message}`;
      console.error("[processDocument:evaluate]", (e as Error).message);
      must(await db.from("candidate_documents").update({ diagnostics: [...notes.slice(0, 39), { code: "note", message: `Not evaluated yet: ${(e as Error).message}`.slice(0, 300) }] }).eq("id", docId), "note evaluation");
    }
    return { status, applicationId, message: `${matched ? "Matched existing candidate" : "New candidate"}${needsReview ? "; needs review" : ""}.${evalNote}` };
  } catch (e) {
    console.error("[processDocument]", (e as Error).message);
    return fail("Processing failed unexpectedly. Retry, or upload the file again.");
  }
}

// ---------------------------------------------------------------- registration and corrections

export type Registered = { sha256: string; docId?: string; path?: string; status?: string; existing?: boolean; error?: string };

/**
 * Registers files before upload. The same file (SHA-256) in the same vacancy is returned, not duplicated.
 * The storage path is fixed here; the storage policy accepts uploads only to registered paths.
 */
export async function registerDocuments(db: DB, orgId: string, vacancyId: string, files: { name: string; size: number; sha256: string }[]): Promise<Registered[]> {
  const items: Registered[] = [];
  for (const f of files) {
    const { data: existing, error: ee } = await db.from("candidate_documents").select("id, storage_path, status")
      .eq("organization_id", orgId).eq("vacancy_id", vacancyId).eq("sha256", f.sha256).maybeSingle();
    if (ee) throw ee;
    if (existing) { items.push({ sha256: f.sha256, docId: existing.id, path: existing.storage_path, status: existing.status, existing: true }); continue; }
    const id = randomUUID();
    const path = `${orgId}/${vacancyId}/${id}.pdf`;
    const { error } = await db.from("candidate_documents").insert({ id, organization_id: orgId, vacancy_id: vacancyId, storage_path: path, file_name: f.name, size_bytes: f.size, sha256: f.sha256 });
    if (error?.code === "23505") { items.push({ sha256: f.sha256, error: "This file was just added by someone else." }); continue; }
    if (error) throw error;
    items.push({ sha256: f.sha256, docId: id, path, status: "awaiting_upload" });
  }
  return items;
}

export interface Correction { full_name: string; email: string; phone: string; skills: string[]; education: string[]; experience: string[]; repos?: string[] }

/** Applies a recruiter's corrections (stored as manual entries) and re-evaluates the candidate's applications. */
export async function applyCorrection(db: DB, userId: string, candidateId: string, p: Correction): Promise<{ error?: string; reposChanged?: boolean }> {
  const c = mustOne(await db.from("candidates").select("full_name, email, phone, profile").eq("id", candidateId).single(), "candidate");
  const old = readProfile(c.profile);
  const keep = (prev: Sourced[], lines: string[]): Sourced[] => lines.map((l) => prev.find((x) => x.value === l) ?? { value: l, source: "manual" as const });
  const profile: CandidateProfile = {
    ...old,
    name: p.full_name === c.full_name ? old.name : { value: p.full_name, source: "manual" },
    email: (p.email || null) === (c.email ?? null) ? old.email : p.email ? { value: p.email, source: "manual" } : null,
    phone: (p.phone || null) === (c.phone ?? null) ? old.phone : p.phone ? { value: p.phone, source: "manual" } : null,
    skills: p.skills.map((s) => old.skills.find((x) => x.name === s) ?? { name: s, source: "manual" as const }),
    education: keep(old.education, p.education),
    experience: keep(old.experience, p.experience),
    repos: p.repos ?? old.repos,
    // New links added by hand have no resume context: their relationship stays unclear until a recruiter sets it.
    repoLinks: (p.repos ?? old.repos).map((u) => old.repoLinks.find((l) => l.url === u) ?? { url: u, relation: "unclear" as const, basis: "Added by a recruiter. Set how the candidate was involved.", source: "manual" as const }),
  };
  const reposChanged = JSON.stringify(profile.repos) !== JSON.stringify(old.repos);
  const { data: updated, error } = await db.from("candidates").update({
    full_name: p.full_name, email: p.email || null, phone: p.phone || null, profile,
    corrected_at: new Date().toISOString(), corrected_by: userId,
  }).eq("id", candidateId).select("id");
  if (error?.code === "23505") return { error: "Another candidate in this organization already uses that email address." };
  if (error) throw error;
  if (!updated?.length) return { error: "You don't have permission to do that." }; // RLS filtered the row out
  const apps = must(await db.from("applications").select("id").eq("candidate_id", candidateId), "applications") ?? [];
  for (const a of apps) await evaluateApplication(db, userId, a.id);
  return { reposChanged };
}

/** A recruiter states how the candidate relates to a repository. Recorded as a manual entry. */
export async function setRepoRelation(db: DB, candidateId: string, url: string, relation: RepoRelation): Promise<{ error?: string }> {
  const c = mustOne(await db.from("candidates").select("profile").eq("id", candidateId).single(), "candidate");
  const old = readProfile(c.profile);
  if (!old.repos.some((r) => r.toLowerCase() === url.toLowerCase())) return { error: "This repository is not listed for the candidate." };
  const repoLinks = [...old.repoLinks.filter((l) => l.url.toLowerCase() !== url.toLowerCase()), { url, relation, basis: "Set by a recruiter.", source: "manual" as const }];
  const { data, error } = await db.from("candidates").update({ profile: { ...old, repoLinks } }).eq("id", candidateId).select("id");
  if (error) throw error;
  if (!data?.length) return { error: "You don't have permission to do that." };
  return {};
}

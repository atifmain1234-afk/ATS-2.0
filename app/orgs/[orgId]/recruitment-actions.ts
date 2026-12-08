"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { authorize, UUID_RE } from "@/lib/auth/session";
import { toUserError, type ActionResult } from "@/lib/auth/action-result";
import { PRESET_IDS, parseJD, presetRubric } from "@/lib/rubrics";
import { KNOWN_SKILLS, parseRubricInput } from "@/lib/recruitment/rubric-input";
import { can } from "@/lib/auth/permissions";
import { applyCorrection, evaluateApplication, MAX_RESUME_BYTES, processDocument, registerDocuments, type ProcessOutcome, type Registered } from "@/lib/recruitment/service";
import { DECISION_KINDS } from "@/lib/recruitment/labels";
import { requeueApplication, requeueVacancy, runQueue } from "@/lib/recruitment/pipeline";
import { after } from "next/server";
import { parseRepoUrl } from "@/lib/github";
import type { PresetId } from "@/lib/types";

const Id = z.string().regex(UUID_RE);
const vacancyPath = (orgId: string, vacancyId: string) => `/orgs/${orgId}/vacancies/${vacancyId}`;

const Title = z.string().trim().min(2, "Use at least 2 characters.").max(120, "Use at most 120 characters.");
const Description = z.string().max(20000, "The description is too long (20,000 characters at most).");

// ---------------------------------------------------------------- vacancies and rubrics

export async function createVacancy(orgId: string, _: ActionResult, form: FormData): Promise<ActionResult> {
  const title = Title.safeParse(form.get("title"));
  const description = Description.safeParse(form.get("description") ?? "");
  const preset = z.enum(PRESET_IDS as [PresetId, ...PresetId[]]).safeParse(form.get("preset"));
  if (!title.success) return { error: title.error.issues[0].message };
  if (!description.success) return { error: description.error.issues[0].message };
  if (!preset.success) return { error: "Choose a rubric preset." };
  let id: string;
  try {
    const { supabase } = await authorize(orgId, "vacancies.manage");
    const base = presetRubric(preset.data);
    // Job intelligence: required and preferred skills come from the description when it names any.
    const rubric = { ...(description.data.trim() ? parseJD(description.data, base) : base), title: title.data };
    const { data, error } = await supabase.rpc("create_vacancy", { p_org: orgId, p_title: title.data, p_description: description.data, p_rubric: rubric });
    if (error) throw error;
    id = data as string;
  } catch (e) {
    return { error: toUserError(e, "createVacancy") };
  }
  redirect(vacancyPath(orgId, id));
}

export async function updateVacancy(orgId: string, vacancyId: string, _: ActionResult, form: FormData): Promise<ActionResult> {
  const title = Title.safeParse(form.get("title"));
  const description = Description.safeParse(form.get("description") ?? "");
  const status = z.enum(["open", "archived"]).safeParse(form.get("status"));
  if (!Id.safeParse(vacancyId).success) return { error: "Unknown vacancy." };
  if (!title.success) return { error: title.error.issues[0].message };
  if (!description.success) return { error: description.error.issues[0].message };
  if (!status.success) return { error: "Choose a status." };
  try {
    const { supabase } = await authorize(orgId, "vacancies.manage");
    const { data, error } = await supabase.from("vacancies").update({ title: title.data, description: description.data, status: status.data })
      .eq("id", vacancyId).eq("organization_id", orgId).select("id");
    if (error) throw error;
    if (!data?.length) return { error: "You don't have permission to do that." };
  } catch (e) {
    return { error: toUserError(e, "updateVacancy") };
  }
  revalidatePath(vacancyPath(orgId, vacancyId), "layout");
  return { message: "Vacancy saved." };
}

export async function saveRubric(orgId: string, vacancyId: string, _: ActionResult, form: FormData): Promise<ActionResult> {
  if (!Id.safeParse(vacancyId).success) return { error: "Unknown vacancy." };
  const { rubric, error: invalid } = parseRubricInput(form.get("rubric"));
  if (!rubric) return { error: invalid };
  try {
    const { supabase, user } = await authorize(orgId, "vacancies.manage");
    const { error } = await supabase.rpc("create_rubric_version", { p_vacancy: vacancyId, p_rubric: rubric });
    if (error) throw error;
    // Every candidate is re-scored on the new version automatically (no repeated GitHub or Gemini calls).
    await requeueVacancy(supabase, orgId, vacancyId);
    after(async () => { try { await runQueue(supabase, user.id, orgId, { vacancyId, budgetMs: 270_000 }); } catch (e) { console.error("[saveRubric:after]", (e as Error).message); } });
  } catch (e) {
    return { error: toUserError(e, "saveRubric") };
  }
  revalidatePath(vacancyPath(orgId, vacancyId), "layout");
  return { message: "Saved as a new version. Candidates are being re-assessed on it; earlier results stay in their history." };
}

// ---------------------------------------------------------------- uploads

const UploadMeta = z.array(z.object({
  name: z.string().trim().min(1).max(200).regex(/\.pdf$/i, "Only PDF files are accepted."),
  size: z.number().int().min(1).max(MAX_RESUME_BYTES, "Files must be 5 MB or smaller."),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
})).min(1).max(25, "Upload at most 25 files at a time.");

/** Step 1 of an upload: the server validates each file's metadata and fixes its private storage path. */
export async function registerUploads(orgId: string, vacancyId: string, files: unknown): Promise<{ error?: string; items?: Registered[] }> {
  if (!Id.safeParse(vacancyId).success) return { error: "Unknown vacancy." };
  const meta = UploadMeta.safeParse(files);
  if (!meta.success) return { error: meta.error.issues[0].message };
  try {
    const { supabase } = await authorize(orgId, "candidates.upload");
    const { data: vac, error: ve } = await supabase.from("vacancies").select("status").eq("id", vacancyId).eq("organization_id", orgId).maybeSingle();
    if (ve) throw ve;
    if (!vac) return { error: "Unknown vacancy." };
    if (vac.status !== "open") return { error: "This vacancy is archived. Reopen it to add candidates." };
    const items = await registerDocuments(supabase, orgId, vacancyId, meta.data);
    return { items };
  } catch (e) {
    return { error: toUserError(e, "registerUploads") };
  }
}

/** Step 3: process an uploaded file on the server (validate, extract, deduplicate, evaluate). */
export async function processUpload(orgId: string, docId: string): Promise<ProcessOutcome> {
  if (!Id.safeParse(docId).success) return { status: "failed", message: "Unknown document." };
  try {
    const { supabase, user } = await authorize(orgId, "candidates.upload");
    return await processDocument(supabase, user.id, orgId, docId);
  } catch (e) {
    return { status: "failed", message: toUserError(e, "processUpload") };
  }
}

export async function refreshVacancy(orgId: string, vacancyId: string) {
  if (!Id.safeParse(vacancyId).success) return;
  await authorize(orgId, "org.view");
  revalidatePath(vacancyPath(orgId, vacancyId), "layout");
}

// ---------------------------------------------------------------- evaluation

export async function evaluateVacancy(orgId: string, vacancyId: string, _: ActionResult, __: FormData): Promise<ActionResult> {
  if (!Id.safeParse(vacancyId).success) return { error: "Unknown vacancy." };
  let created = 0, total = 0;
  try {
    const { supabase, user } = await authorize(orgId, "evaluations.run");
    const { data, error } = await supabase.from("applications").select("id").eq("vacancy_id", vacancyId).eq("organization_id", orgId).limit(500);
    if (error) throw error;
    for (const a of data ?? []) {
      const r = await evaluateApplication(supabase, user.id, a.id);
      total++;
      if ("created" in r && r.created) created++;
    }
  } catch (e) {
    return { error: toUserError(e, "evaluateVacancy") };
  }
  revalidatePath(vacancyPath(orgId, vacancyId), "layout");
  return { message: `${total} candidate(s) evaluated on the current rubric (${created} new result${created === 1 ? "" : "s"}, ${total - created} unchanged).` };
}

async function applicationContext(orgId: string, applicationId: string, action: Parameters<typeof authorize>[1]) {
  const ctx = await authorize(orgId, action);
  const { data, error } = await ctx.supabase.from("applications").select("id, vacancy_id, candidate_id").eq("id", applicationId).eq("organization_id", orgId).maybeSingle();
  if (error) throw error;
  if (!data) throw Object.assign(new Error("Candidate not found in this organization."), { name: "AuthzError" });
  return { ...ctx, app: data as { id: string; vacancy_id: string; candidate_id: string } };
}

export async function evaluateOne(orgId: string, applicationId: string, _: ActionResult, __: FormData): Promise<ActionResult> {
  if (!Id.safeParse(applicationId).success) return { error: "Unknown candidate." };
  let msg = "";
  let vacancyId = "";
  try {
    const { supabase, app, user } = await applicationContext(orgId, applicationId, "evaluations.run");
    vacancyId = app.vacancy_id;
    const r = await evaluateApplication(supabase, user.id, applicationId);
    msg = "skipped" in r ? "This vacancy has no rubric yet." : r.created ? "Evaluated on the current rubric." : "Nothing changed since the last evaluation.";
  } catch (e) {
    return { error: toUserError(e, "evaluateOne") };
  }
  revalidatePath(vacancyPath(orgId, vacancyId), "layout");
  return { message: msg };
}

const Lines = (max: number) => z.string().max(4000).transform((s) => s.split("\n").map((l) => l.trim()).filter(Boolean)).pipe(z.array(z.string().max(200, "Keep each line under 200 characters.")).max(max));
const Correction = z.object({
  full_name: z.string().trim().min(1, "Enter a name.").max(120),
  email: z.union([z.literal(""), z.string().trim().email("Enter a valid email address.").max(254)]),
  phone: z.string().trim().max(40),
  skills: z.string().max(1000),
  education: Lines(8),
  experience: Lines(10),
  repos: Lines(5),
});

/** Manual correction of extracted information. Corrections are labelled "manual" wherever they are used. */
export async function correctCandidate(orgId: string, applicationId: string, _: ActionResult, form: FormData): Promise<ActionResult> {
  if (!Id.safeParse(applicationId).success) return { error: "Unknown candidate." };
  const p = Correction.safeParse(Object.fromEntries(["full_name", "email", "phone", "skills", "education", "experience", "repos"].map((k) => [k, String(form.get(k) ?? "")])));
  if (!p.success) return { error: p.error.issues[0].message };
  const skills = [...new Set(p.data.skills.split(",").map((s) => s.trim()).filter(Boolean))];
  const unknown = skills.filter((s) => !KNOWN_SKILLS.has(s));
  if (unknown.length) return { error: `Unknown skill name(s): ${unknown.join(", ")}. Use the names from the list.` };
  const repos = p.data.repos.map((u) => parseRepoUrl(u.startsWith("http") ? u : `https://${u}`));
  if (repos.some((r) => !r)) return { error: "Repositories must be public GitHub links like https://github.com/owner/repo." };
  let vacancyId = "";
  try {
    const { supabase, user, app } = await applicationContext(orgId, applicationId, "candidates.upload");
    vacancyId = app.vacancy_id;
    const r = await applyCorrection(supabase, user.id, app.candidate_id, { ...p.data, skills, repos: repos.map((x) => `https://github.com/${x!.owner}/${x!.repo}`) });
    if (r.error) return { error: r.error };
    if (r.reposChanged) {
      await requeueApplication(supabase, orgId, applicationId, "verifying", { force: true });
      after(async () => { try { await runQueue(supabase, user.id, orgId, { vacancyId: app.vacancy_id, budgetMs: 270_000 }); } catch (e) { console.error("[correct:after]", (e as Error).message); } });
    }
  } catch (e) {
    return { error: toUserError(e, "correctCandidate") };
  }
  revalidatePath(vacancyPath(orgId, vacancyId), "layout");
  return { message: "Saved as manual entries. The assessment was updated." };
}

export async function assessCriterion(orgId: string, applicationId: string, criterionId: string, _: ActionResult, form: FormData): Promise<ActionResult> {
  if (!Id.safeParse(applicationId).success || !/^[a-z0-9_]{1,40}$/.test(criterionId)) return { error: "Unknown criterion." };
  const points = z.coerce.number().min(0, "Points cannot be negative.").max(100).safeParse(form.get("points"));
  const note = z.string().trim().min(3, "Add a short note explaining the score.").max(2000).safeParse(form.get("note"));
  if (!points.success) return { error: points.error.issues[0].message };
  if (!note.success) return { error: note.error.issues[0].message };
  let vacancyId = "";
  let rescored = false;
  try {
    const { supabase, app, role, user } = await applicationContext(orgId, applicationId, "assessments.write");
    vacancyId = app.vacancy_id;
    const { data: v, error: ve } = await supabase.from("vacancies").select("current_rubric_version_id").eq("id", app.vacancy_id).single();
    if (ve) throw ve;
    if (!v.current_rubric_version_id) return { error: "This vacancy has no rubric yet." };
    const { error } = await supabase.from("criterion_assessments").insert({
      organization_id: orgId, vacancy_id: app.vacancy_id, application_id: applicationId, rubric_version_id: v.current_rubric_version_id,
      criterion_id: criterionId, points: Math.round(points.data * 2) / 2, note: note.data,
    });
    if (error) throw error;
    // The reviewer's own score refreshes the deterministic assessment straight away (signed, validated by the database).
    if (can(role, "evaluations.refresh")) { await evaluateApplication(supabase, user.id, applicationId); rescored = true; }
  } catch (e) {
    return { error: toUserError(e, "assessCriterion") };
  }
  revalidatePath(vacancyPath(orgId, vacancyId), "layout");
  return { message: rescored ? "Score saved. The assessment and ranking are updated." : "Score saved." };
}

export async function recordDecision(orgId: string, applicationId: string, _: ActionResult, form: FormData): Promise<ActionResult> {
  if (!Id.safeParse(applicationId).success) return { error: "Unknown candidate." };
  const decision = z.enum(DECISION_KINDS).safeParse(form.get("decision"));
  const reason = z.string().trim().min(3, "Give a reason for the decision.").max(2000).safeParse(form.get("reason"));
  if (!decision.success) return { error: "Choose a decision." };
  if (!reason.success) return { error: reason.error.issues[0].message };
  let vacancyId = "";
  try {
    const { supabase, app } = await applicationContext(orgId, applicationId, "decisions.write");
    vacancyId = app.vacancy_id;
    const { error } = await supabase.from("hiring_decisions").insert({ organization_id: orgId, application_id: applicationId, decision: decision.data, reason: reason.data });
    if (error) throw error;
  } catch (e) {
    return { error: toUserError(e, "recordDecision") };
  }
  revalidatePath(vacancyPath(orgId, vacancyId), "layout");
  return { message: "Decision recorded." };
}

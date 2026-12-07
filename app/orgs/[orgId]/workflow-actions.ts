"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { authorize, UUID_RE } from "@/lib/auth/session";
import { toUserError, type ActionResult } from "@/lib/auth/action-result";
import { createLimiter } from "@/lib/limits";
import { verifyRepository } from "@/lib/forensics/service";
import { evaluateApplication } from "@/lib/recruitment/service";
import { generateInsight } from "@/lib/recruitment/insights-service";
import { deleteCandidate, deleteDocument } from "@/lib/recruitment/deletion";

const Id = z.string().regex(UUID_RE);
const verifyLimit = createLimiter(10, 60_000);
const aiLimit = createLimiter(6, 60_000);

async function appIn(supabase: Awaited<ReturnType<typeof authorize>>["supabase"], orgId: string, applicationId: string) {
  const { data, error } = await supabase.from("applications").select("id, vacancy_id, candidate_id").eq("id", applicationId).eq("organization_id", orgId).maybeSingle();
  if (error) throw error;
  if (!data) throw Object.assign(new Error("Candidate not found in this organization."), { name: "AuthzError" });
  return data as { id: string; vacancy_id: string; candidate_id: string };
}

/** Phase 5: static, commit-pinned forensic inspection of one listed repository, then re-evaluation. */
export async function verifyRepoAction(orgId: string, applicationId: string, repoUrl: string, _: ActionResult, __: FormData): Promise<ActionResult> {
  if (!Id.safeParse(applicationId).success) return { error: "Unknown candidate." };
  let vacancyId = "";
  let message = "";
  try {
    const { supabase, user } = await authorize(orgId, "evaluations.run");
    if (verifyLimit(user.id)) return { error: "Too many verifications in a minute. Wait and retry." };
    const app = await appIn(supabase, orgId, applicationId);
    vacancyId = app.vacancy_id;
    const out = await verifyRepository(supabase, user.id, orgId, applicationId, repoUrl);
    message = out.message;
    const { data: apps, error } = await supabase.from("applications").select("id").eq("candidate_id", app.candidate_id);
    if (error) throw error;
    for (const a of apps ?? []) await evaluateApplication(supabase, user.id, a.id);
    if (out.status === "failed") return { error: out.message };
  } catch (e) {
    return { error: toUserError(e, "verifyRepoAction") };
  }
  revalidatePath(`/orgs/${orgId}/vacancies/${vacancyId}`, "layout");
  return { message };
}

/** Phase 6: advisory AI notes for one scorecard (validated, labelled, never scored). */
export async function aiInsightAction(orgId: string, applicationId: string, _: ActionResult, __: FormData): Promise<ActionResult> {
  if (!Id.safeParse(applicationId).success) return { error: "Unknown candidate." };
  let vacancyId = "";
  try {
    const { supabase, user } = await authorize(orgId, "evaluations.run");
    if (aiLimit(user.id)) return { error: "Too many AI requests in a minute. Wait and retry." };
    vacancyId = (await appIn(supabase, orgId, applicationId)).vacancy_id;
    const r = await generateInsight(supabase, user.id, orgId, applicationId);
    if (!r.ok) return { error: r.message };
    revalidatePath(`/orgs/${orgId}/vacancies/${vacancyId}`, "layout");
    return { message: r.message };
  } catch (e) {
    return { error: toUserError(e, "aiInsightAction") };
  }
}

/** Phase 7: permanent deletion of a candidate, their files and everything derived from them. */
export async function deleteCandidateAction(orgId: string, applicationId: string, _: ActionResult, form: FormData): Promise<ActionResult> {
  if (!Id.safeParse(applicationId).success) return { error: "Unknown candidate." };
  if (form.get("confirm") !== "DELETE") return { error: "Type DELETE to confirm." };
  let vacancyId = "";
  try {
    const { supabase } = await authorize(orgId, "candidates.delete");
    const app = await appIn(supabase, orgId, applicationId);
    vacancyId = app.vacancy_id;
    await deleteCandidate(supabase, orgId, app.candidate_id);
  } catch (e) {
    return { error: toUserError(e, "deleteCandidateAction") };
  }
  revalidatePath(`/orgs/${orgId}`, "layout");
  redirect(`/orgs/${orgId}/vacancies/${vacancyId}`);
}

export async function deleteDocumentAction(orgId: string, vacancyId: string, docId: string, _: ActionResult, __: FormData): Promise<ActionResult> {
  if (!Id.safeParse(docId).success) return { error: "Unknown document." };
  try {
    const { supabase } = await authorize(orgId, "candidates.delete");
    await deleteDocument(supabase, orgId, docId);
  } catch (e) {
    return { error: toUserError(e, "deleteDocumentAction") };
  }
  revalidatePath(`/orgs/${orgId}/vacancies/${vacancyId}`, "layout");
  return { message: "Document and file deleted." };
}

"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { authorize, UUID_RE } from "@/lib/auth/session";
import { toUserError, type ActionResult } from "@/lib/auth/action-result";
import { deleteCandidate, deleteDocument } from "@/lib/recruitment/deletion";

const Id = z.string().regex(UUID_RE);

async function appIn(supabase: Awaited<ReturnType<typeof authorize>>["supabase"], orgId: string, applicationId: string) {
  const { data, error } = await supabase.from("applications").select("id, vacancy_id, candidate_id").eq("id", applicationId).eq("organization_id", orgId).maybeSingle();
  if (error) throw error;
  if (!data) throw Object.assign(new Error("Candidate not found in this organization."), { name: "AuthzError" });
  return data as { id: string; vacancy_id: string; candidate_id: string };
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

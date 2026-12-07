import "server-only";
import type { createClient } from "@/lib/supabase/server";
import { RESUME_BUCKET } from "./service";

type DB = Awaited<ReturnType<typeof createClient>>;

/** Removes stored files in batches. Throws if any batch fails, so database rows are never deleted ahead of their files. */
export async function removeFiles(db: DB, paths: string[]) {
  for (let i = 0; i < paths.length; i += 100) {
    const batch = paths.slice(i, i + 100);
    const { data, error } = await db.storage.from(RESUME_BUCKET).remove(batch);
    if (error) throw new Error(`Could not delete stored files: ${error.message}`);
    // Storage reports what it actually removed; anything less means no permission or a missing file.
    if ((data?.length ?? 0) < batch.length) throw Object.assign(new Error("Some stored files could not be deleted, so nothing else was deleted."), { name: "AuthzError" });
  }
}

/**
 * Deletes a candidate and everything derived from them: resume files first, then document rows, then the
 * candidate (cascading to applications, evaluations, assessments, decisions, forensic reports and AI notes).
 * Owners and admins only (checked by the caller and by RLS). The audit log records who deleted, not the data.
 */
export async function deleteCandidate(db: DB, orgId: string, candidateId: string): Promise<{ files: number }> {
  const docs = await db.from("candidate_documents").select("id, storage_path, status").eq("organization_id", orgId).eq("candidate_id", candidateId);
  if (docs.error) throw new Error(`documents: ${docs.error.message}`);
  const paths = (docs.data ?? []).filter((d) => d.status !== "awaiting_upload").map((d) => d.storage_path);
  await removeFiles(db, paths);
  if (docs.data?.length) {
    const d = await db.from("candidate_documents").delete().in("id", docs.data.map((x) => x.id)).select("id");
    if (d.error) throw new Error(`delete documents: ${d.error.message}`);
  }
  const c = await db.from("candidates").delete().eq("id", candidateId).eq("organization_id", orgId).select("id");
  if (c.error) throw new Error(`delete candidate: ${c.error.message}`);
  if (!c.data?.length) throw Object.assign(new Error("You don't have permission to do that."), { name: "AuthzError" });
  return { files: paths.length };
}

/** Removes one document that never became a candidate's resume (failed or incomplete upload). */
export async function deleteDocument(db: DB, orgId: string, docId: string) {
  const doc = await db.from("candidate_documents").select("storage_path, status").eq("id", docId).eq("organization_id", orgId).maybeSingle();
  if (doc.error) throw new Error(`document: ${doc.error.message}`);
  if (!doc.data) throw Object.assign(new Error("Document not found."), { name: "AuthzError" });
  if (doc.data.status !== "awaiting_upload") await removeFiles(db, [doc.data.storage_path]);
  const d = await db.from("candidate_documents").delete().eq("id", docId).select("id");
  if (d.error) throw new Error(`delete document: ${d.error.message}`);
  if (!d.data?.length) throw Object.assign(new Error("You don't have permission to do that."), { name: "AuthzError" });
}

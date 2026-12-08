import { STATUS_LABEL } from "./labels";

/** Plain-language audit entries. Details carry identifiers and states only, never candidate personal data. */
export interface AuditRow { id: number; actor: string | null; action: string; entity: string; entity_id: string | null; detail: Record<string, unknown>; at: string }

const DOC: Record<string, string> = { awaiting_upload: "waiting for upload", processing: "processing", parsed: "read", needs_review: "read, needs review", failed: "failed", duplicate: "duplicate" };

export function describeEvent(e: AuditRow): string {
  const d = e.detail ?? {};
  switch (e.entity) {
    case "vacancies": return e.action === "insert" ? "Vacancy created" : `Vacancy ${d.status === "archived" ? "archived" : "reopened"}`;
    case "rubric_versions": return `Assessment criteria saved as version ${d.version ?? ""}`.trim();
    case "candidates": return e.action === "insert" ? "Candidate added" : e.action === "delete" ? "Candidate and files deleted" : `Candidate details corrected${Array.isArray(d.changed) && d.changed.length ? ` (${(d.changed as string[]).filter((k) => k !== "profile").join(", ") || "profile"})` : ""}`;
    case "candidate_documents": return e.action === "delete" ? "Resume deleted" : `Resume ${DOC[String(d.to ?? d.status)] ?? String(d.to ?? d.status ?? "")}`;
    case "applications": return "Application filed";
    case "evaluations": return `Assessment recorded${typeof d.coverage === "number" ? ` (${d.coverage}% of criteria assessed)` : ""}`;
    case "criterion_assessments": return "Reviewer score recorded";
    case "hiring_decisions": return `Decision: ${STATUS_LABEL[String(d.to)] ?? d.to}`;
    case "repository_verifications": return `Repository checked${d.status && d.status !== "completed" ? ` (${d.status})` : ""}`;
    case "ai_insights": return "AI reading notes written";
    case "organization_members": return e.action === "insert" ? "Member joined" : e.action === "delete" ? "Member removed" : `Role changed to ${d.role}`;
    case "organization_invites": return e.action === "insert" ? "Invitation created" : "Invitation revoked or used";
    case "export": return "Results exported";
    default: return e.action === "export" ? `Results exported (${d.format ?? "file"})` : `${e.entity} ${e.action}`;
  }
}

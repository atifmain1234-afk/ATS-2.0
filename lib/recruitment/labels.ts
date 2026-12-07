export const DECISION_KINDS = ["shortlisted", "interview", "on_hold", "rejected", "selected"] as const;
export type DecisionKind = (typeof DECISION_KINDS)[number];

export const STATUS_LABEL: Record<string, string> = {
  new: "New", shortlisted: "Shortlisted", interview: "Interview scheduled", on_hold: "On hold", rejected: "Rejected", selected: "Selected",
};

export const DOC_STATUS_LABEL: Record<string, string> = {
  awaiting_upload: "Upload incomplete", processing: "Processing", parsed: "Extracted", needs_review: "Needs review", failed: "Failed", duplicate: "Duplicate",
};

export const DOC_STATUS_TONE: Record<string, string> = {
  awaiting_upload: "text-warn", processing: "text-info", parsed: "text-ok", needs_review: "text-warn", failed: "text-bad", duplicate: "text-neutral-400",
};

/** Corporate and Campus workspaces share one backend; only the words differ. */
export const vocab = (template: string) => template === "campus"
  ? { vacancy: "position", vacancies: "Positions and placement drives", candidate: "student or applicant", newVacancy: "New position or drive" }
  : { vacancy: "vacancy", vacancies: "Vacancies", candidate: "candidate", newVacancy: "New vacancy" };

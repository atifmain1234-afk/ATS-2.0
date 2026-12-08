export const DECISION_KINDS = ["shortlisted", "interview", "on_hold", "rejected", "selected"] as const;
export type DecisionKind = (typeof DECISION_KINDS)[number];

export const STATUS_LABEL: Record<string, string> = {
  new: "New", shortlisted: "Shortlisted", interview: "Interview scheduled", on_hold: "On hold", rejected: "Rejected", selected: "Selected",
};

export const DOC_STATUS_LABEL: Record<string, string> = {
  awaiting_upload: "Upload incomplete", processing: "Processing", parsed: "Extracted", needs_review: "Needs review", failed: "Failed", duplicate: "Duplicate",
};

export const DOC_STATUS_TONE: Record<string, string> = {
  awaiting_upload: "text-warn", processing: "text-info", parsed: "text-ok", needs_review: "text-warn", failed: "text-bad", duplicate: "text-muted",
};

/** Corporate and Campus workspaces share one backend; only the words differ. */
export const vocab = (template: string) => template === "campus"
  ? { mode: "Campus", vacancy: "position", Vacancy: "Position", vacancies: "Positions and drives", candidate: "student or applicant", candidates: "Students and applicants",
      newVacancy: "New position or drive", insights: "Placement insights", ranking: "Readiness ranking", score: "Readiness score" }
  : { mode: "Corporate", vacancy: "vacancy", Vacancy: "Vacancy", vacancies: "Vacancies", candidate: "candidate", candidates: "Candidates",
      newVacancy: "New vacancy", insights: "Insights", ranking: "Candidate ranking", score: "Assessment score" };
export type Vocab = ReturnType<typeof vocab>;

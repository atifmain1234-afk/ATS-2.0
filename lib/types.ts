export type Template = "corporate" | "campus";
export type PresetId = "software" | "data-ai" | "business" | "placement" | "faculty";

export type ClaimStatus =
  | "Supported"
  | "Partially Supported"
  | "Not Found"
  | "Contradicted"
  | "Unable to Verify";

export interface RubricItem {
  id: string;
  label: string;
  max: number;
}

export interface Rubric {
  kind: "role" | "faculty";
  preset: PresetId;
  title: string;
  required: string[];
  preferred: string[];
  items: RubricItem[];
}

export interface Vacancy {
  id: string;
  template: Template;
  title: string;
  jd: string;
  rubric: Rubric;
  sample?: boolean;
}

export interface Excerpt {
  file: string;
  line: number;
  text: string;
}

export interface ClaimAudit {
  claim: string;
  status: ClaimStatus;
  /** Explanation of the verdict. */
  evidence: string;
  /** Cited paths. Every one was checked against the retrieved repository tree. */
  files: string[];
  /** Cited source lines. Every one was checked to occur in the retrieved file content. */
  excerpts: Excerpt[];
  /** What this verification could not establish. */
  limitations: string;
  repoUrl?: string;
}

export type PotentialLevel =
  | "High Demonstrated Readiness"
  | "Strong Potential"
  | "Developing Potential"
  | "Limited Alignment"
  | "Insufficient Evidence";

export interface Profile {
  email?: string;
  phone?: string;
  education: string[];
  experience: string[];
  certifications: string[];
  publications: string[];
  links: string[];
}

export interface RepoRun {
  repoUrl: string;
  at: string;
  filesInTree: number;
  filesInspected: number;
  commits: number | null;
  truncated: boolean;
  demo?: boolean;
  ai: "gemini" | "rules";
}

export interface Candidate {
  id: string;
  vacancyId: string;
  name: string;
  archetype: string;
  headline: string;
  resumeText: string;
  pages?: number;
  parseWarnings: string[];
  profile: Profile;
  repos: string[];
  repoRuns: RepoRun[];
  skills: string[];
  evidencedSkills: string[];
  claims: ClaimAudit[];
  aiIndicators: string[];
  strengths: string[];
  gaps: string[];
  questions: { q: string; anchor: string }[];
  sample?: boolean;
}

export interface Scorecard {
  total: number;
  potential: PotentialLevel;
  confidence: number;
  consistency: number | null;
  coverage: number; // share of claims that could be checked, 0-100
  breakdown: { id: string; label: string; score: number; max: number; basis: string }[];
}

export const DECISIONS = ["Shortlisted", "Interview Scheduled", "On Hold", "Rejected", "Selected"] as const;
export type DecisionKind = (typeof DECISIONS)[number];

export interface Decision {
  candidateId: string;
  decision: DecisionKind;
  note: string;
  by: string;
  at: string;
}

export interface RepoSnapshot {
  owner: string;
  repo: string;
  tree: string[];
  readme: string;
  deps: string[];
  files: Record<string, string>;
  truncated: boolean;
  description?: string;
  language?: string | null;
}

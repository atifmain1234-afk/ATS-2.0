import type { Candidate, Decision, Template, Vacancy } from "./types";

export interface WorkspaceState {
  template: Template;
  vacancies: Vacancy[];
  candidates: Candidate[];
  decisions: Decision[];
  activeVacancyId: string | null;
}

export const EMPTY_STATE: WorkspaceState = { template: "corporate", vacancies: [], candidates: [], decisions: [], activeVacancyId: null };

/**
 * Data-access boundary. The UI only talks to this interface.
 * This build ships ONE implementation: browser storage on the recruiter's own device.
 * It is honest demo-mode storage, not a shared database. A Supabase-backed implementation can be added
 * behind the same interface using supabase/schema.sql (see README, "What is not built yet").
 */
export interface DataStore {
  readonly kind: "browser";
  readonly label: string;
  load(): WorkspaceState | null;
  save(s: WorkspaceState): void;
  clear(): void;
}

// Bumped whenever the engine changes what a stored demo workspace means, so stale scores are not shown.
const KEY = "ats2-workspace-v3";

export const browserStore: DataStore = {
  kind: "browser",
  label: "Demo mode: data is kept in this browser only. It is not saved to a database and other devices will not see it.",
  load() {
    try {
      const raw = localStorage.getItem(KEY);
      return raw ? (JSON.parse(raw) as WorkspaceState) : null;
    } catch {
      return null;
    }
  },
  save(s) {
    try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* storage unavailable: state stays in memory */ }
  },
  clear() {
    try { localStorage.removeItem(KEY); } catch { /* ignore */ }
  },
};

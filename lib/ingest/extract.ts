import { extractProfile } from "@/lib/profile";
import { guessName } from "@/lib/name";
import { extractRepoUrls } from "@/lib/github";
import { claimTexts, extractClaimDetails, repoRelations, type ClaimDetail, type RepoLink } from "@/lib/claims";
import { detectSkills, type StatedSkill } from "@/lib/engine/evaluate";

/** A value with where it came from: a resume page, or a recruiter's manual entry. */
export interface Sourced<T = string> { value: T; page?: number; source: "resume" | "manual" }

/**
 * Structured candidate data as stored in candidates.profile. Every value carries its source so the
 * scorecard can cite the page, and corrections stay distinguishable from extracted text.
 */
export interface CandidateProfile {
  name: Sourced | null;
  email: Sourced | null;
  phone: Sourced | null;
  skills: StatedSkill[];
  education: Sourced[];
  experience: Sourced[];
  certifications: Sourced[];
  publications: Sourced[];
  links: Sourced[];
  repos: string[];
  /** Atomic implementation claims (texts), kept for compatibility. */
  claims: string[];
  /** Claims with their source sentence, page, kind and associated repository. */
  claimDetails: ClaimDetail[];
  /** How each repository relates to the candidate (from the resume's wording, or a recruiter's correction). */
  repoLinks: (RepoLink & { source?: "resume" | "manual" })[];
}

const sourcedLines = (pages: string[], pick: (p: ReturnType<typeof extractProfile>) => string[], max: number): Sourced[] => {
  const out: Sourced[] = [];
  const seen = new Set<string>();
  pages.forEach((text, i) => {
    for (const v of pick(extractProfile(text))) {
      const k = v.toLowerCase();
      if (!seen.has(k) && out.length < max) { seen.add(k); out.push({ value: v, page: i + 1, source: "resume" }); }
    }
  });
  return out;
};

const firstOn = (pages: string[], pick: (p: ReturnType<typeof extractProfile>) => string | undefined): Sourced | null => {
  for (let i = 0; i < pages.length; i++) {
    const v = pick(extractProfile(pages[i]));
    if (v) return { value: v, page: i + 1, source: "resume" };
  }
  return null;
};

/** Deterministic extraction over per-page text. Fields not present stay empty; nothing is invented. */
export function extractCandidate(pages: string[], opts: { unreliablePages?: number[] } = {}): CandidateProfile {
  const all = pages.join("\n");
  const firstText = pages.find((p) => p.trim()) ?? "";
  const nameValue = firstText ? guessName(firstText, "") : "";
  return {
    name: nameValue ? { value: nameValue, page: pages.indexOf(firstText) + 1, source: "resume" } : null,
    email: firstOn(pages, (p) => p.email),
    phone: firstOn(pages, (p) => p.phone),
    skills: detectSkills(pages),
    education: sourcedLines(pages, (p) => p.education, 6),
    experience: sourcedLines(pages, (p) => p.experience, 8),
    certifications: sourcedLines(pages, (p) => p.certifications, 6),
    publications: sourcedLines(pages, (p) => p.publications, 8),
    links: sourcedLines(pages, (p) => p.links, 8),
    ...claimsAndRepos(pages, all, opts.unreliablePages),
  };
}

function claimsAndRepos(pages: string[], all: string, unreliablePages?: number[]) {
  const repos = extractRepoUrls(all, 5);
  const claimDetails = all.trim() ? extractClaimDetails(pages, { unreliablePages }) : [];
  return { repos, claimDetails, claims: claimTexts(claimDetails).slice(0, 12), repoLinks: repoRelations(pages, repos).map((l) => ({ ...l, source: "resume" as const })) };
}

export const emptyProfile = (): CandidateProfile => ({ name: null, email: null, phone: null, skills: [], education: [], experience: [], certifications: [], publications: [], links: [], repos: [], claims: [], claimDetails: [], repoLinks: [] });

/** Reads a stored profile defensively (jsonb from the database). */
export function readProfile(x: unknown): CandidateProfile {
  const p = (x && typeof x === "object" ? x : {}) as Partial<CandidateProfile>;
  const arr = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
  return { ...emptyProfile(), ...p, skills: arr(p.skills), education: arr(p.education), experience: arr(p.experience), certifications: arr(p.certifications), publications: arr(p.publications), links: arr(p.links), repos: arr(p.repos), claims: arr(p.claims), claimDetails: arr(p.claimDetails), repoLinks: arr(p.repoLinks) };
}

/** Lines a recruiter entered by hand, used by the engine as manual evidence. */
export const manualLines = (p: CandidateProfile): string[] =>
  [...p.education, ...p.experience, ...p.certifications, ...p.publications].filter((x) => x.source === "manual").map((x) => x.value);

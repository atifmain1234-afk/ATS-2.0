import type { ClaimAudit, PotentialLevel, Rubric } from "@/lib/types";
import { RubricError, assessOf, validateRubric } from "@/lib/rubrics";
import { findSkills } from "@/lib/skills";
import { MIN_RANK_COVERAGE } from "./compare";

/**
 * Deterministic, explainable evaluation of one candidate against ONE rubric version.
 *
 * Fairness rules (docs/phase0-audit.md F1, F2, F4, F5):
 * - A criterion whose evidence is unavailable is `not_available`: excluded from the assessable weight,
 *   never scored 0. Coverage shows how much of the rubric could be assessed.
 * - Human-assessed criteria are `pending` until a reviewer scores them; never guessed.
 * - Integrations not yet available (GitHub verification) are `pending`, never simulated.
 * - Sharing code never lowers credit: a stated skill earns the same credit with or without repositories.
 * - No cross-criterion contamination (ATS-015): repository findings affect only project evidence and
 *   code-evidenced skills, never stated experience or education.
 * - Only repositories declared as the candidate's own or team work are credited (ATS-011).
 * - Results with unassessed criteria are provisional and say which criteria are missing (ATS-007).
 * normalised = awarded / assessable × 100; coverage = assessable / 100 (rubrics total exactly 100).
 */
export const ENGINE_VERSION = "2.1.0";

export type CriterionStatus = "scored" | "not_available" | "pending";
export type Confidence = "high" | "medium" | "low";

export interface EvidenceRef {
  source: "resume" | "code" | "reviewer" | "manual";
  /** 1-based page of the resume, when the evidence comes from the resume. */
  page?: number;
  text: string;
}

export interface CriterionResult {
  id: string;
  label: string;
  max: number;
  assess: "auto" | "human";
  status: CriterionStatus;
  points: number | null;
  explanation: string;
  evidence: EvidenceRef[];
  confidence: Confidence | null;
  /** What would be needed to assess this criterion, when it is not scored. */
  missing?: string;
  pending?: "human" | "integration" | "verification";
}

export type RequirementStatus = "evidenced_in_code" | "stated" | "manual" | "not_found" | "unreadable";

export interface RequirementMatch {
  skill: string;
  kind: "required" | "preferred";
  status: RequirementStatus;
  evidence: EvidenceRef[];
}

export interface StatedSkill {
  name: string;
  source: "resume" | "manual";
  page?: number;
  excerpt?: string;
}

export interface ScoringInput {
  /** Resume text by page (index 0 = page 1). */
  pages: string[];
  /** "none": no usable text (scanned or failed); "partial": some pages unreadable. */
  extraction: "complete" | "partial" | "none";
  /** Skills from the resume (with page) or entered by a recruiter. Defaults to detection over `pages`. */
  statedSkills?: StatedSkill[];
  /** Lines a recruiter typed as corrections (education, experience …), used as manual evidence. */
  manualLines?: string[];
  /** Skills evidenced in inspected repository code. */
  codeSkills: string[];
  /** Verified claim findings from repository inspection. */
  claims: ClaimAudit[];
  repos: string[];
  /** "available": stored forensic reports (or no repositories at all); "not_run": repositories listed but not verified yet. */
  verification: "available" | "not_run" | "pending_integration";
  /** Latest reviewer score per human-assessed criterion id. */
  assessments?: Record<string, { points: number; note: string; by?: string | null; at?: string }>;
  /** Pages whose reading order could not be trusted (two columns that could not be separated). */
  unreliablePages?: number[];
  /** Linked repositories not credited as the candidate's work (references, forks, unclear). */
  excludedRepos?: { url: string; relation: string }[];
}

export interface EvaluationResult {
  engineVersion: string;
  criteria: CriterionResult[];
  requirements: RequirementMatch[];
  awarded: number;
  assessable: number;
  normalised: number | null;
  coverage: number;
  /** 0-100: how much and how strong the assessed evidence is. Not a judgement of the candidate. */
  confidence: number;
  potential: PotentialLevel;
  /** True while any criterion is pending or not available: the readiness band is not final. */
  provisional: boolean;
  /** Labels of criteria that are not assessed yet. */
  missingCriteria: string[];
  consistency: number | null;
  flags: string[];
}

const clamp = (n: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, n));
const r1 = (n: number) => Math.round(n * 10) / 10;
const cut = (s: string, n = 160) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

interface Line { page?: number; text: string; source: "resume" | "manual" }

function linesOf(input: ScoringInput): Line[] {
  const out: Line[] = [];
  input.pages.forEach((p, i) => p.split("\n").forEach((t) => t.trim() && out.push({ page: i + 1, text: t.trim(), source: "resume" })));
  for (const t of input.manualLines ?? []) if (t.trim()) out.push({ text: t.trim(), source: "manual" });
  return out;
}

const ref = (l: Line): EvidenceRef => ({ source: l.source, page: l.page, text: cut(l.text) });

/** Skills stated in the resume, with the first page and line where each appears. */
export function detectSkills(pages: string[]): StatedSkill[] {
  const seen = new Map<string, StatedSkill>();
  pages.forEach((p, i) => {
    for (const line of p.split("\n")) {
      if (!line.trim()) continue;
      for (const s of findSkills(line)) if (!seen.has(s)) seen.set(s, { name: s, source: "resume", page: i + 1, excerpt: cut(line.trim()) });
    }
  });
  return [...seen.values()];
}

export function consistencyOf(claims: ClaimAudit[]): number | null {
  const checked = claims.filter((x) => x.status !== "Unable to Verify");
  if (checked.length === 0) return null;
  let s = 0;
  for (const x of checked) s += x.status === "Supported" ? 1 : x.status === "Partially Supported" ? 0.5 : 0;
  return Math.round((s / checked.length) * 100);
}

const DEGREES: { re: RegExp; f: number; label: string }[] = [
  { re: /ph\.?d|doctorate/i, f: 1, label: "Doctorate" },
  { re: /m\.?\s?tech|m\.?\s?e\b|m\.?\s?sc|\bms\b|master|mba|\bmca\b|net[ /-]?(qualified|jrf)|set qualified/i, f: 0.8, label: "Postgraduate" },
  { re: /b\.?\s?tech|b\.?\s?e\b|b\.?\s?sc|bachelor|\bbca\b/i, f: 0.65, label: "Bachelor's" },
  { re: /diploma|bootcamp/i, f: 0.4, label: "Diploma / bootcamp" },
];

export function levelFor(total: number, confidence: number): PotentialLevel {
  if (confidence < 35) return "Insufficient Evidence";
  if (total >= 78) return confidence >= 60 ? "High Demonstrated Readiness" : "Strong Potential";
  if (total >= 60) return "Strong Potential";
  if (total >= 42) return "Developing Potential";
  return "Limited Alignment";
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MON = "(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?";
const RANGE_RE = new RegExp(`(?:${MON}\\s+)?((?:19|20)\\d{2})\\s*(?:-|–|—|to)\\s*(present|current|now|(?:${MON}\\s+)?((?:19|20)\\d{2}))`, "gi");
const EDU_LINE = /\b(b\.?\s?tech|m\.?\s?tech|bachelor|master|b\.?sc|m\.?sc|university|college|school|cgpa|gpa|degree|semester|class of)\b/i;
const monthIdx = (m?: string) => (m ? Math.max(0, MONTHS.indexOf(m.slice(0, 3).toLowerCase())) : 0);

/**
 * Stated work experience: explicit "N years" statements, plus dated ranges on work lines (merged so overlapping
 * roles are not double counted). Internships count with their stated duration (ATS-006).
 */
export function experienceOf(lines: Line[], now = new Date()): { factor: number; summary: string; evidence: Line[]; confidence: Confidence } | null {
  let stated = 0;
  let statedLine: Line | null = null;
  const intervals: [number, number, Line][] = [];
  let intern: Line | null = null;
  for (const l of lines) {
    for (const m of l.text.matchAll(/(\d+(?:\.\d+)?)\s*\+?\s*(?:years|yrs)\b([^.\n]{0,40})/gi)) {
      if (/teach|taught|lectur/i.test(m[2]) || /teach|taught/i.test(l.text.slice(Math.max(0, (m.index ?? 0) - 20), m.index))) continue;
      const y = parseFloat(m[1]);
      if (y > stated && y < 60 && /experience|work|industry|professional|develop|engineer|analyst/i.test(l.text)) { stated = y; statedLine = l; }
    }
    const work = /\b(intern(ship)?|engineer|developer|analyst|associate|consultant|manager|scientist|assistant|trainee|freelance|worked|experience)\b/i.test(l.text);
    const explicitWork = /\b(intern(ship)?|worked|experience)\b/i.test(l.text);
    if (work && (!EDU_LINE.test(l.text) || explicitWork)) {
      // Date ranges on education lines are study periods, never work.
      if (!EDU_LINE.test(l.text)) for (const m of l.text.matchAll(RANGE_RE)) {
        const start = parseInt(m[2], 10) * 12 + monthIdx(m[1]);
        const end = /present|current|now/i.test(m[3]) ? now.getFullYear() * 12 + now.getMonth() : parseInt(m[5], 10) * 12 + monthIdx(m[4]) + (m[4] ? 0 : 11);
        if (end > start && end - start < 12 * 45) intervals.push([start, end, l]);
      }
      const mo = /(\d+)\s*(?:-\s*)?months?\b/i.exec(l.text);
      if (mo && /intern|experience|worked|role/i.test(l.text) && !intervals.some((x) => x[2] === l)) intervals.push([0, parseInt(mo[1], 10), l]);
    }
    if (!intern && /\bintern(ship)?\b/i.test(l.text)) intern = l;
  }
  // Merge overlapping dated intervals (absolute months) and add undated month counts.
  const dated = intervals.filter((i) => i[0] > 0).sort((a, b) => a[0] - b[0]);
  let months = 0, curS = -1, curE = -1;
  for (const [s0, e0] of dated) {
    if (s0 > curE) { if (curE > curS) months += curE - curS; curS = s0; curE = e0; } else curE = Math.max(curE, e0);
  }
  if (curE > curS) months += curE - curS;
  months += intervals.filter((i) => i[0] === 0).reduce((a, i) => a + i[1], 0);
  const fromRanges = months / 12;
  const years = Math.max(stated, fromRanges);
  const evidence = [...new Set([statedLine, ...intervals.map((i) => i[2]), intern].filter((x): x is Line => !!x))].slice(0, 4);
  if (years > 0) {
    const how = stated >= fromRanges ? "stated" : `from ${intervals.length} dated role${intervals.length > 1 ? "s" : ""}`;
    return { factor: clamp(years / 2), summary: `${r1(years)} year(s) of work experience (${how}).`, evidence, confidence: intervals.length ? "medium" : "low" };
  }
  if (intern) return { factor: 0.25, summary: "An internship is stated without dates or duration.", evidence: [intern], confidence: "low" };
  return null;
}

const NO_TEXT = "No text could be read from the resume (it may be scanned). Correct the extracted details or assess by hand.";

export function evaluate(rubric: Rubric, input: ScoringInput): EvaluationResult {
  const v = validateRubric(rubric);
  if (!v.ok) throw new RubricError(v.errors.join(" "));

  const lines = linesOf(input);
  const noText = input.extraction === "none" && lines.length === 0;
  const stated = input.statedSkills ?? detectSkills(input.pages);
  const statedBy = new Map(stated.map((s) => [s.name, s]));
  const code = new Set(input.codeSkills);
  const checked = input.claims.filter((x) => x.status !== "Unable to Verify");
  const consistency = input.verification === "available" ? consistencyOf(input.claims) : null;
  const flags: string[] = [];
  if (input.extraction === "none") flags.push("No readable text: resume-based criteria are not assessed. The candidate is not penalised.");
  if (input.extraction === "partial") flags.push("Some pages could not be read: resume-based evidence may be incomplete. Confidence is lowered, scores are not.");
  if (input.verification === "pending_integration") flags.push("GitHub verification is pending integration. Project evidence is excluded, not scored.");
  if (input.verification === "not_run") flags.push("Repository checks have not finished yet. Project evidence is excluded until they do, never scored as zero.");
  if (input.unreliablePages?.length) flags.push(`Reading order on page${input.unreliablePages.length > 1 ? "s" : ""} ${input.unreliablePages.join(", ")} could not be trusted. Claims from ${input.unreliablePages.length > 1 ? "those pages" : "that page"} need a human check. Not penalised.`);
  for (const r of input.excludedRepos ?? []) flags.push(`${r.url.replace("https://github.com/", "")} is ${r.relation === "third_party" ? "a reference or learning resource" : r.relation === "fork_or_tutorial" ? "a fork, tutorial or template" : "linked without saying how the candidate was involved"}; its content is not credited as the candidate's own work.`);

  // ---- requirement → evidence mapping
  const requirements: RequirementMatch[] = [];
  for (const kind of ["required", "preferred"] as const) {
    for (const skill of rubric[kind]) {
      const s = statedBy.get(skill);
      const evidence: EvidenceRef[] = [];
      if (code.has(skill)) evidence.push({ source: "code", text: "Found in inspected repository code" });
      if (s) evidence.push(s.source === "manual" ? { source: "manual", text: "Added by a recruiter" } : { source: "resume", page: s.page, text: s.excerpt ?? skill });
      const status: RequirementStatus = code.has(skill) ? "evidenced_in_code" : s ? (s.source === "manual" ? "manual" : "stated") : noText ? "unreadable" : "not_found";
      requirements.push({ skill, kind, status, evidence });
    }
  }

  const lowConf = input.extraction === "partial";
  const criteria: CriterionResult[] = [];

  for (const it of rubric.items) {
    const assess = assessOf(it);
    const base = { id: it.id, label: it.label, max: it.max, assess };
    const notAvailable = (missing: string, explanation = missing): CriterionResult =>
      ({ ...base, status: "not_available", points: null, explanation, evidence: [], confidence: null, missing });
    const scored = (f: number, explanation: string, evidence: EvidenceRef[], confidence: Confidence): CriterionResult =>
      ({ ...base, status: "scored", points: Math.min(it.max, r1(clamp(f) * it.max)), explanation, evidence: evidence.slice(0, 6), confidence: lowConf && confidence === "high" ? "medium" : lowConf ? "low" : confidence });

    if (assess === "human") {
      const a = input.assessments?.[it.id];
      if (a) {
        criteria.push({ ...base, status: "scored", points: Math.min(it.max, r1(Math.max(0, a.points))), explanation: "Scored by a reviewer.", evidence: [{ source: "reviewer", text: cut(a.note, 300) }], confidence: "high" });
      } else {
        criteria.push({ ...base, status: "pending", points: null, explanation: "Needs a human assessment (task, interview or document check). Excluded from the total until a reviewer scores it; never guessed.", evidence: [], confidence: null, pending: "human" });
      }
      continue;
    }

    switch (it.id) {
      case "technical_skills":
      case "specialization": {
        if (rubric.required.length + rubric.preferred.length === 0) { criteria.push(notAvailable("The rubric lists no required or preferred skills.")); break; }
        if (noText && stated.length === 0) { criteria.push(notAvailable(NO_TEXT)); break; }
        // Same credit for a stated skill whether or not the candidate shared code (F2).
        const credit = (s: string) => (code.has(s) ? 1 : statedBy.has(s) ? 0.5 : 0);
        const avg = (l: string[]) => (l.length ? l.reduce((a, s) => a + credit(s), 0) / l.length : null);
        const r = avg(rubric.required);
        const p = avg(rubric.preferred);
        const f = r === null ? p ?? 0 : p === null ? r : r * 0.8 + p * 0.2;
        const found = requirements.filter((m) => m.status !== "not_found" && m.status !== "unreadable");
        const missingReq = requirements.filter((m) => m.kind === "required" && (m.status === "not_found" || m.status === "unreadable")).map((m) => m.skill);
        const inCode = requirements.filter((m) => m.status === "evidenced_in_code").length;
        criteria.push(scored(f,
          `${found.length} of ${requirements.length} listed skills found (${inCode} evidenced in code, ${found.length - inCode} stated only).${missingReq.length ? ` Not detected in the available material: ${missingReq.join(", ")} (wording may differ; a recruiter can add them).` : ""} Stated skills earn half credit; skills shown in the candidate's own repository code earn full credit.`,
          found.flatMap((m) => m.evidence.map((e) => ({ ...e, text: `${m.skill}: ${e.text}` }))),
          inCode > found.length / 2 ? "high" : "medium"));
        break;
      }
      case "project_evidence": {
        if (input.verification === "not_run") {
          criteria.push({ ...base, status: "pending", points: null, pending: "verification", confidence: null,
            explanation: "Repository verification has not been run yet. Excluded from the total until a recruiter runs it.",
            evidence: input.repos.slice(0, 5).map((u) => ({ source: "resume" as const, text: `Repository link found: ${u}` })) });
          break;
        }
        if (input.verification === "pending_integration") {
          criteria.push({ ...base, status: "pending", points: null, pending: "integration", confidence: null,
            explanation: "Repository verification is pending integration (Milestone 3). Excluded from the total; not scored.",
            evidence: input.repos.slice(0, 5).map((u) => ({ source: "resume" as const, text: `Repository link found: ${u}` })),
            missing: input.repos.length ? undefined : "No public repository link in the resume. This is not a negative signal." });
          break;
        }
        if (checked.length === 0) {
          const credited = input.repos.length - (input.excludedRepos?.length ?? 0);
          criteria.push(notAvailable(
            input.repos.length === 0 ? "No public repository link. Not a negative signal; ask for work samples instead."
              : credited === 0 ? "The linked repositories are references, forks or have an unclear relationship to the candidate, so they are not used as the candidate's project evidence. Not a negative signal."
              : "No claim could be checked against inspectable source code (for example, the repository had no readable source files). Not scored as zero."));
          break;
        }
        const count = (st: string) => checked.filter((x) => x.status === st).length;
        // Share of checked claims with implementation evidence (partial = half). No breadth multiplier.
        const f = checked.reduce((a, x) => a + (x.status === "Supported" ? 1 : x.status === "Partially Supported" ? 0.5 : 0), 0) / checked.length;
        criteria.push(scored(f,
          `${count("Supported")} supported, ${count("Partially Supported")} partly supported, ${count("Not Found")} not detected${count("Contradicted") ? `, ${count("Contradicted")} conflicting` : ""} of ${checked.length} claim(s) checked against the candidate's declared repositories. Repository content shows what exists, not who wrote it.`,
          checked.flatMap((c) => c.files.slice(0, 1).map((f) => ({ source: "code" as const, text: `${c.status}: ${cut(c.claim, 80)} (${f})` }))),
          checked.length >= 3 ? "high" : "medium"));
        break;
      }
      case "experience": {
        const exp = experienceOf(lines);
        if (!exp) { criteria.push(notAvailable(noText ? NO_TEXT : "No dated work experience or internship stated.")); break; }
        // Stated experience only. Repository findings never change this criterion (ATS-015).
        criteria.push(scored(exp.factor, `${exp.summary} Self-reported, not externally verified. Full credit from 2 years.`, exp.evidence.map(ref), exp.confidence));
        break;
      }
      case "education": {
        let hit: { d: (typeof DEGREES)[number]; l: Line } | null = null;
        for (const d of DEGREES) { const l = lines.find((x) => d.re.test(x.text)); if (l) { hit = { d, l }; break; } }
        if (!hit) { criteria.push(notAvailable(noText ? NO_TEXT : "No qualification detected in the resume.")); break; }
        criteria.push(scored(hit.d.f, `${hit.d.label} stated. Not externally verified.`, [ref(hit.l)], "medium"));
        break;
      }
      case "publications": {
        const pubLines = lines.filter((l) => /\b(journal|conference|scopus|ieee|springer|elsevier|published|publication)/i.test(l.text));
        const stated = Math.max(0, ...lines.map((l) => parseInt(l.text.match(/(\d+)\s*(?:\+\s*)?(?:peer[- ]reviewed\s*)?(?:publications|papers|journal)/i)?.[1] ?? "0", 10)));
        const n = Math.max(stated, pubLines.length);
        if (n === 0) { criteria.push(notAvailable(noText ? NO_TEXT : "No publications stated.")); break; }
        criteria.push(scored(n / 8, `${n} publication indicator(s) stated; not yet verified externally.`, pubLines.slice(0, 4).map(ref), "low"));
        break;
      }
      case "teaching": {
        let y = 0;
        let at: Line | null = null;
        for (const l of lines) {
          const m = l.text.match(/(\d+(?:\.\d+)?)\+?\s*years?[^.\n]{0,40}(teaching|lecturer|professor|faculty)/i);
          if (m && parseFloat(m[1]) > y) { y = parseFloat(m[1]); at = l; }
        }
        if (!at) { criteria.push(notAvailable(noText ? NO_TEXT : "No teaching history stated.")); break; }
        criteria.push(scored(y / 8, `${y} year(s) of teaching stated; needs experience letters.`, [ref(at)], "medium"));
        break;
      }
      default:
        criteria.push(notAvailable("No automatic evaluator exists for this criterion."));
    }
  }

  const scoredItems = criteria.filter((c) => c.status === "scored");
  const awarded = r1(scoredItems.reduce((a, c) => a + (c.points ?? 0), 0));
  const assessable = scoredItems.reduce((a, c) => a + c.max, 0);
  const normalised = assessable ? Math.min(100, r1((awarded / assessable) * 100)) : null;
  const coverage = assessable; // rubrics total exactly 100
  const weight = { high: 1, medium: 0.65, low: 0.35 } as const;
  const quality = scoredItems.length ? scoredItems.reduce((a, c) => a + weight[c.confidence ?? "low"], 0) / scoredItems.length : 0;
  const confidence = Math.round(coverage * 0.55 + quality * 45);
  const missingCriteria = criteria.filter((c) => c.status !== "scored").map((c) => c.label);
  const potential: PotentialLevel = coverage < MIN_RANK_COVERAGE || normalised === null ? "Insufficient Evidence" : levelFor(normalised, confidence);
  return {
    engineVersion: ENGINE_VERSION, criteria, requirements, awarded, assessable, normalised, coverage,
    confidence, potential, provisional: missingCriteria.length > 0, missingCriteria, consistency, flags,
  };
}

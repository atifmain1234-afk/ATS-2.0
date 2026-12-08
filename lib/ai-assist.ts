import { z } from "zod";
import { claimIsGrounded, generate, geminiModel, parseModelJson, wrapUntrusted, type GenerateOptions } from "./ai";
import { findPhone } from "./profile";
import type { RequirementMatch, CriterionResult } from "./engine/evaluate";
import type { ClaimAudit } from "./types";

/**
 * AI assistance for a scorecard (Gemini). Advisory only:
 *  - data minimisation: contact details, the candidate's name and all links are removed before sending;
 *  - the reply must match a strict schema and is then checked deterministically against the source material:
 *    quotes must occur verbatim in the resume, claims must be grounded, interview anchors must be real,
 *    and the model can never upgrade a requirement to "evidenced in code" (only forensic inspection can);
 *  - nothing here changes a score, a status or a decision.
 */

export interface Identity { name?: string | null; email?: string | null; phone?: string | null }

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Removes personal identifiers before text leaves the server. */
export function minimize(text: string, who: Identity = {}): string {
  let t = text;
  t = t.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]");
  // Links (including GitHub usernames) identify people and are not needed: repositories are inspected separately.
  t = t.replace(/https?:\/\/[^\s)]+/gi, "[link]").replace(/\b(?:www\.)?(?:github|linkedin|gitlab)\.com\/[^\s)]+/gi, "[link]");
  for (let i = 0; i < 5; i++) { const p = findPhone(t); if (!p) break; t = t.split(p).join("[phone]"); }
  for (const v of [who.email, who.phone]) if (v) t = t.split(v).join("[redacted]");
  if (who.name) for (const part of [who.name, ...who.name.split(/\s+/).filter((x) => x.length >= 3)]) t = t.replace(new RegExp(`\\b${esc(part)}\\b`, "gi"), "[candidate]");
  return t;
}

const Grounded = z.object({ text: z.string().min(5).max(240), quote: z.string().max(240).nullable() });

/** Structured reading notes (no narrative essay, no scores). */
export const AssessmentSchema = z.object({
  summary: z.string().min(10).max(400),
  strengths: z.array(Grounded).max(5),
  experience: z.array(Grounded).max(4),
  verify: z.array(z.string().min(5).max(240)).max(5),
  missing: z.array(z.string().min(5).max(240)).max(5),
  requirements: z.array(z.object({
    skill: z.string().min(1).max(40),
    assessment: z.enum(["evidenced", "stated", "related", "not_found"]),
    quote: z.string().max(240).nullable(),
    note: z.string().max(240),
  })).max(30),
  claims: z.array(z.object({ claim: z.string().min(10).max(240), kind: z.enum(["technical", "quantitative", "credential", "other"]), checkable: z.boolean() })).max(10),
  questions: z.array(z.object({ q: z.string().min(15).max(320), anchor: z.string().min(1).max(200) })).max(5),
});
export type AiAssessment = z.infer<typeof AssessmentSchema>;

export interface AssistInput {
  pages: string[];
  identity: Identity;
  required: string[];
  preferred: string[];
  criteria: CriterionResult[];
  requirements: RequirementMatch[];
  findings: ClaimAudit[];
  repoFiles: string[];
  /** Pages whose reading order is unreliable: quotes from them are not accepted. */
  unreliablePages?: number[];
}

/** Scores are shown from stored evaluations, never restated by the model (ATS-017). */
const NUMERIC_CLAIM = /\b\d+(\.\d+)?\s*(%|\/\s*\d+|points?|pts\b|out of)|\b(scor(e|ed|es|ing)|coverage|ranked|ranking|normali[sz]ed)\b/i;

const squash = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

/** Deterministic checks of a model reply. Returns the kept content and what was removed. */
export function validateAssessment(a: AiAssessment, input: AssistInput, sent: string) {
  const reliable = squash(input.unreliablePages?.length
    ? sent.split(/--- page (\d+) ---/).reduce((acc, part, i, arr) => (i % 2 === 0 && i > 0 && !input.unreliablePages!.includes(Number(arr[i - 1])) ? acc + " " + part : acc), "")
    : sent);
  const listed = new Set([...input.required, ...input.preferred]);
  const inCode = new Set(input.requirements.filter((r) => r.status === "evidenced_in_code").map((r) => r.skill));
  const anchors = new Set(["resume", ...input.repoFiles, ...input.criteria.map((c) => c.id)]);
  const dropped = { requirements: 0, quotes: 0, downgraded: 0, claims: 0, questions: 0, numbers: 0, ungrounded: 0 };
  const quoted = (q: string | null) => !!q && reliable.includes(squash(q));
  const noNumbers = (t: string) => !NUMERIC_CLAIM.test(t) || (dropped.numbers++, false);
  const requirements = a.requirements.filter((r) => listed.has(r.skill) || (dropped.requirements++, false)).map((r) => {
    let quote = r.quote;
    if (quote && !quoted(quote)) { quote = null; dropped.quotes++; }
    let assessment = r.assessment;
    if (assessment === "evidenced" && !inCode.has(r.skill)) { assessment = quote ? "stated" : "related"; dropped.downgraded++; }
    if (assessment === "stated" && !quote) { assessment = "related"; dropped.downgraded++; }
    return { ...r, quote, assessment };
  });
  // Strengths and experience must quote the resume verbatim; otherwise they are not shown.
  const grounded = (xs: { text: string; quote: string | null }[]) => xs.filter((x) => (quoted(x.quote) || (dropped.ungrounded++, false)) && noNumbers(x.text));
  const summary = a.summary.split(/(?<=[.!?])\s+/).filter(noNumbers).join(" ");
  const claims = a.claims.filter((c) => claimIsGrounded(c.claim, sent) || (dropped.claims++, false));
  const questions = a.questions.filter((q) => anchors.has(q.anchor) || (dropped.questions++, false));
  return {
    output: { summary, strengths: grounded(a.strengths), experience: grounded(a.experience), verify: a.verify.filter(noNumbers), missing: a.missing.filter(noNumbers), requirements, claims, questions },
    validation: dropped,
  };
}

export async function aiAssessment(input: AssistInput, opts: GenerateOptions = {}) {
  const resume = minimize(input.pages.map((p, i) => `--- page ${i + 1} ---\n${p}`).join("\n"), input.identity).slice(0, 14_000);
  // Criterion statuses only: the model never sees or repeats points (scores come from stored evaluations).
  const scorecard = input.criteria.map((c) => `${c.label}: ${c.status === "scored" ? "assessed" : c.status === "pending" ? "awaiting a reviewer or a repository check" : "not assessable from the available material"}. ${c.status === "scored" ? "" : c.missing ?? ""}`).join("\n");
  const forensic = input.findings.slice(0, 10).map((f) => `${f.status}: ${f.claim}${f.files.length ? ` [${f.files.slice(0, 2).join(", ")}]` : ""}`).join("\n");
  const unreliable = input.unreliablePages?.length ? `Pages ${input.unreliablePages.join(", ")} have an unreliable reading order: do not quote them.` : "";
  const prompt = `Task: write short reading notes that help a recruiter review this candidate. You do not score, rank or decide, and you never mention scores, points, percentages or rankings.
Write concise, specific notes. Nothing generic that would apply to any candidate. Never infer dishonesty or character from missing information.
1. "summary": one or two plain sentences on what the resume shows for this role.
2. "strengths": up to 4 strengths, each with "quote" copied exactly from the resume that supports it.
3. "experience": up to 3 relevant experience items, each with an exact "quote".
4. "verify": up to 4 specific statements a reviewer should confirm (e.g. a project claim no repository shows).
5. "missing": up to 4 pieces of information the resume does not provide that this role needs.
6. "requirements": for each listed skill, "stated" with an exact quote, "related" for adjacent experience (explain in "note"), or "not_found". Use "evidenced" only if the forensic findings show it in code.
7. "claims": up to 8 checkable claims copied or lightly shortened from the resume.
8. "questions": up to 5 interview questions about the candidate's own stated work, each with an anchor that is "resume", a file path from the forensic findings, or a criterion id.
${unreliable}
Required skills: ${input.required.join(", ") || "none"}. Preferred skills: ${input.preferred.join(", ") || "none"}.
Schema: {"summary": string, "strengths": [{"text": string, "quote": string|null}], "experience": [{"text": string, "quote": string|null}], "verify": string[], "missing": string[], "requirements": [{"skill": string, "assessment": "evidenced"|"stated"|"related"|"not_found", "quote": string|null, "note": string}], "claims": [{"claim": string, "kind": "technical"|"quantitative"|"credential"|"other", "checkable": boolean}], "questions": [{"q": string, "anchor": string}]}

${wrapUntrusted("assessment-status", scorecard)}

${wrapUntrusted("forensic-findings", forensic || "No repository has been verified.")}

${wrapUntrusted("resume", resume)}`;
  const raw = await generate(prompt, { ...opts, maxOutputTokens: 2048 });
  if (!raw) return null;
  const parsed = parseModelJson(raw, AssessmentSchema);
  if (!parsed) return null;
  return { model: geminiModel(), ...validateAssessment(parsed, input, resume) };
}

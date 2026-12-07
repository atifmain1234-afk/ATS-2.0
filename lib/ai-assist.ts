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

export const AssessmentSchema = z.object({
  summary: z.string().min(20).max(900),
  requirements: z.array(z.object({
    skill: z.string().min(1).max(40),
    assessment: z.enum(["evidenced", "stated", "related", "not_found"]),
    quote: z.string().max(240).nullable(),
    note: z.string().max(240),
  })).max(30),
  claims: z.array(z.object({ claim: z.string().min(10).max(240), kind: z.enum(["technical", "quantitative", "credential", "other"]), checkable: z.boolean() })).max(10),
  questions: z.array(z.object({ q: z.string().min(15).max(320), anchor: z.string().min(1).max(200) })).max(5),
  concerns: z.array(z.string().min(5).max(240)).max(5),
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
}

const squash = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

/** Deterministic checks of a model reply. Returns the kept content and what was dropped. */
export function validateAssessment(a: AiAssessment, input: AssistInput, sent: string) {
  const text = squash(sent);
  const listed = new Set([...input.required, ...input.preferred]);
  const inCode = new Set(input.requirements.filter((r) => r.status === "evidenced_in_code").map((r) => r.skill));
  const anchors = new Set(["resume", ...input.repoFiles, ...input.criteria.map((c) => c.id)]);
  const dropped = { requirements: 0, quotes: 0, downgraded: 0, claims: 0, questions: 0 };
  const requirements = a.requirements.filter((r) => listed.has(r.skill) || (dropped.requirements++, false)).map((r) => {
    let quote = r.quote;
    if (quote && !text.includes(squash(quote))) { quote = null; dropped.quotes++; }
    let assessment = r.assessment;
    if (assessment === "evidenced" && !inCode.has(r.skill)) { assessment = quote ? "stated" : "related"; dropped.downgraded++; }
    if (assessment === "stated" && !quote) { assessment = "related"; dropped.downgraded++; }
    return { ...r, quote, assessment };
  });
  const claims = a.claims.filter((c) => claimIsGrounded(c.claim, sent) || (dropped.claims++, false));
  const questions = a.questions.filter((q) => anchors.has(q.anchor) || (dropped.questions++, false));
  return { output: { summary: a.summary, requirements, claims, questions, concerns: a.concerns }, validation: dropped };
}

export async function aiAssessment(input: AssistInput, opts: GenerateOptions = {}) {
  const resume = minimize(input.pages.map((p, i) => `--- page ${i + 1} ---\n${p}`).join("\n"), input.identity).slice(0, 14_000);
  const scorecard = input.criteria.map((c) => `${c.id} (${c.label}, max ${c.max}): ${c.status}${c.points !== null ? ` ${c.points}` : ""}. ${c.explanation}`).join("\n");
  const forensic = input.findings.slice(0, 10).map((f) => `${f.status}: ${f.claim}${f.files.length ? ` [${f.files.slice(0, 2).join(", ")}]` : ""}`).join("\n");
  const prompt = `Task: help a recruiter read this candidate's evidence. You do not score, rank or decide.
1. "summary": 2-4 neutral sentences explaining the deterministic scorecard below in plain language. Do not invent facts, scores or judgements of character.
2. "requirements": for each listed skill, "stated" with an exact quote copied from the resume, "related" for adjacent experience (explain in "note"), or "not_found". Use "evidenced" only if the forensic findings show it in code.
3. "claims": up to 8 checkable claims copied or lightly shortened from the resume, with kind and whether code could check them.
4. "questions": up to 5 interview questions, each with an anchor that is "resume", a file path from the forensic findings, or a criterion id.
5. "concerns": up to 5 gaps a reviewer should check, phrased as things to verify, never as accusations.
Required skills: ${input.required.join(", ") || "none"}. Preferred skills: ${input.preferred.join(", ") || "none"}.
Schema: {"summary": string, "requirements": [{"skill": string, "assessment": "evidenced"|"stated"|"related"|"not_found", "quote": string|null, "note": string}], "claims": [{"claim": string, "kind": "technical"|"quantitative"|"credential"|"other", "checkable": boolean}], "questions": [{"q": string, "anchor": string}], "concerns": string[]}

${wrapUntrusted("deterministic-scorecard", scorecard)}

${wrapUntrusted("forensic-findings", forensic || "No repository has been verified.")}

${wrapUntrusted("resume", resume)}`;
  const raw = await generate(prompt, { ...opts, maxOutputTokens: 2048 });
  if (!raw) return null;
  const parsed = parseModelJson(raw, AssessmentSchema);
  if (!parsed) return null;
  return { model: geminiModel(), ...validateAssessment(parsed, input, resume) };
}

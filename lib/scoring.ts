import type { Candidate, Rubric, Scorecard, PotentialLevel } from "./types";
import { PENDING_ITEMS, RubricError, validateRubric } from "./rubrics";

const clamp = (n: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, n));
const r1 = (n: number) => Math.round(n * 10) / 10;

export function consistencyScore(c: Candidate): number | null {
  const checked = c.claims.filter((x) => x.status !== "Unable to Verify");
  if (checked.length === 0) return null;
  let s = 0;
  for (const x of checked) s += x.status === "Supported" ? 1 : x.status === "Partially Supported" ? 0.5 : 0;
  return Math.round((s / checked.length) * 100);
}

function degree(t: string): { f: number; label: string } {
  if (/ph\.?d|doctorate/i.test(t)) return { f: 1, label: "Doctorate" };
  if (/m\.?\s?tech|m\.?\s?e\b|m\.?\s?sc|\bms\b|master|mba|net[ /-]?(qualified|jrf)|set qualified/i.test(t)) return { f: 0.8, label: "Postgraduate" };
  if (/b\.?\s?tech|b\.?\s?e\b|b\.?\s?sc|bachelor|bca/i.test(t)) return { f: 0.65, label: "Bachelor's" };
  if (/diploma|bootcamp|certificat/i.test(t)) return { f: 0.4, label: "Diploma / bootcamp" };
  return { f: 0.15, label: "No qualification detected" };
}

/** Work-experience years. Teaching years are excluded here; the faculty rubric reads them separately. */
function years(t: string): { years: number; intern: boolean } {
  let best = 0;
  for (const m of t.matchAll(/(\d+(?:\.\d+)?)\s*\+?\s*(?:years|yrs)([^.\n]{0,40})/gi)) {
    if (/teach|taught|lectur/i.test(m[2])) continue;
    const before = t.slice(Math.max(0, (m.index ?? 0) - 20), m.index);
    if (/teach|taught/i.test(before)) continue;
    best = Math.max(best, parseFloat(m[1]));
  }
  for (const m of t.matchAll(/(\d+)\s*months?/gi)) best = Math.max(best, parseInt(m[1], 10) / 12);
  return { years: best, intern: /intern/i.test(t) };
}

function skillMatch(c: Candidate, rubric: Rubric): { f: number; basis: string } {
  const ev = new Set(c.evidencedSkills);
  const cl = new Set(c.skills);
  // A skill inspected and not found in code earns less than one we simply cannot check.
  const claimedOnly = c.repoRuns.length > 0 ? 0.25 : 0.5;
  const score = (list: string[]) => (list.length === 0 ? null : list.reduce((a, s) => a + (ev.has(s) ? 1 : cl.has(s) ? claimedOnly : 0), 0) / list.length);
  const r = score(rubric.required);
  const p = score(rubric.preferred);
  const f = r === null ? p ?? 0 : p === null ? r : r * 0.8 + p * 0.2;
  const tag = (s: string) => `${s} ${ev.has(s) ? "(evidenced)" : cl.has(s) ? "(claimed only)" : "(absent)"}`;
  return { f, basis: [...rubric.required.slice(0, 5), ...rubric.preferred.slice(0, 2)].map(tag).join(", ") };
}

export function levelFor(total: number, confidence: number): PotentialLevel {
  if (confidence < 35) return "Insufficient Evidence";
  if (total >= 78) return confidence >= 60 ? "High Demonstrated Readiness" : "Strong Potential"; // "Demonstrated" needs checked evidence
  if (total >= 60) return "Strong Potential";
  if (total >= 42) return "Developing Potential";
  return "Limited Alignment";
}

/**
 * Scores one candidate against ONE vacancy rubric. Scores from different rubrics are never comparable.
 * Items awaiting a human (practical, viva, demo class, credential checks) are excluded, never guessed.
 */
export function scoreCandidate(c: Candidate, rubric: Rubric): Scorecard {
  const v = validateRubric(rubric);
  if (!v.ok) throw new RubricError(v.errors.join(" "));
  const text = c.resumeText;
  const checked = c.claims.filter((x) => x.status !== "Unable to Verify");
  const cons = consistencyScore(c);
  const breakdown: Scorecard["breakdown"] = [];
  let earned = 0;
  let assessable = 0;

  for (const it of rubric.items) {
    if (PENDING_ITEMS.has(it.id)) {
      breakdown.push({ id: it.id, label: it.label, score: 0, max: it.max, basis: "Needs a human assessment (task, interview or document check). Excluded from the total, not guessed." });
      continue;
    }
    let f = 0;
    let basis = "";
    switch (it.id) {
      case "technical_skills":
      case "specialization": {
        const m = skillMatch(c, rubric);
        f = m.f; basis = m.basis;
        break;
      }
      case "project_evidence": {
        if (checked.length === 0) { f = 0; basis = "No claim could be checked yet. Run the repository analysis."; break; }
        const count = (st: string) => checked.filter((x) => x.status === st).length;
        const avg = checked.reduce((a, x) => a + (x.status === "Supported" ? 1 : x.status === "Partially Supported" ? 0.5 : x.status === "Contradicted" ? -0.5 : 0), 0) / checked.length;
        f = clamp(avg) * clamp(0.5 + checked.length / 6);
        basis = `${count("Supported")} supported, ${count("Partially Supported")} partial, ${count("Not Found")} not found, ${count("Contradicted")} contradicted of ${checked.length} checkable claims`;
        break;
      }
      case "experience": {
        const y = years(text);
        const base = Math.max(y.years / 2, y.intern ? 0.6 : 0);
        // Experience statements are unverifiable, so they are discounted when the rest of the resume does not hold up.
        f = clamp(base) * (cons === null ? 0.8 : 0.4 + 0.6 * (cons / 100));
        basis = `${y.years ? `${r1(y.years)} year(s) stated` : y.intern ? "internship mentioned" : "none detected"}; discounted by claim-evidence consistency`;
        break;
      }
      case "education": {
        const d = degree(text);
        f = d.f; basis = d.label;
        break;
      }
      case "publications": {
        const n = (text.match(/\b(journal|conference|scopus|ieee|springer|elsevier|published|publication)/gi) ?? []).length;
        const count = parseInt(text.match(/(\d+)\s*(?:\+\s*)?(?:peer[- ]reviewed\s*)?(?:publications|papers|journal)/i)?.[1] ?? "0", 10);
        f = clamp(Math.max(count, n) / 8);
        basis = `${Math.max(count, n)} publication indicator(s) stated; not yet verified externally`;
        break;
      }
      case "teaching": {
        const m = text.match(/(\d+(?:\.\d+)?)\+?\s*years?[^.\n]{0,40}(teaching|lecturer|professor|faculty)/i);
        const y = m ? parseFloat(m[1]) : 0;
        f = clamp(y / 8);
        basis = y ? `${y} year(s) of teaching stated; needs experience letters` : "No teaching history detected";
        break;
      }
    }
    f = clamp(f);
    const score = Math.min(it.max, r1(f * it.max)); // maximum score enforcement
    breakdown.push({ id: it.id, label: it.label, score, max: it.max, basis });
    earned += score;
    assessable += it.max;
  }

  const totalMax = rubric.items.reduce((a, i) => a + i.max, 0);
  const total = Math.min(100, assessable ? Math.round((earned / assessable) * 100) : 0);
  const usesRepos = rubric.items.some((i) => i.id === "project_evidence");
  const coverageRatio = c.claims.length ? checked.length / c.claims.length : 0;
  const evidenceCoverage = rubric.kind === "faculty" ? coverageRatio : usesRepos ? clamp(checked.length / 4) : 0.6;
  const confidence = Math.round((assessable / totalMax) * 45 + evidenceCoverage * 55);
  return { total, potential: levelFor(total, confidence), confidence, consistency: usesRepos || rubric.kind === "faculty" ? cons : null, coverage: Math.round(coverageRatio * 100), breakdown };
}

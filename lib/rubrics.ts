import type { PresetId, Rubric } from "./types";
import { findSkills } from "./skills";

export const PRESET_LABELS: Record<PresetId, string> = {
  software: "Software Engineering",
  "data-ai": "Data and AI",
  business: "Business and Operations",
  placement: "Student Placement Readiness",
  faculty: "Faculty Recruitment",
};

const std = (o: { skills: number; proj: number; exp: number; edu: number }) => [
  { id: "technical_skills", label: "Technical skills", max: o.skills },
  { id: "project_evidence", label: "Verified project evidence", max: o.proj },
  { id: "experience", label: "Relevant experience", max: o.exp },
  { id: "education", label: "Education", max: o.edu },
  { id: "practical", label: "Practical assessment", max: 15 },
  { id: "understanding", label: "Technical understanding", max: 10 },
];

const PRESETS: Record<PresetId, Rubric> = {
  software: {
    kind: "role", preset: "software", title: "Software Engineer",
    required: ["React", "Node.js", "SQL", "REST APIs", "Testing"], preferred: ["TypeScript", "Docker", "Authentication", "AWS"],
    items: std({ skills: 25, proj: 25, exp: 15, edu: 10 }),
  },
  "data-ai": {
    kind: "role", preset: "data-ai", title: "Data / AI Engineer",
    required: ["Python", "Machine Learning", "Data Analysis", "SQL"], preferred: ["Deep Learning", "NLP", "Docker"],
    items: std({ skills: 25, proj: 25, exp: 15, edu: 10 }),
  },
  business: {
    kind: "role", preset: "business", title: "Business / Operations Associate",
    required: ["Communication", "Data Analysis"], preferred: ["SQL"],
    // GitHub verification is irrelevant here, so there is no project-evidence criterion.
    items: [
      { id: "technical_skills", label: "Role skills", max: 30 },
      { id: "experience", label: "Relevant experience", max: 30 },
      { id: "education", label: "Education", max: 15 },
      { id: "practical", label: "Practical assessment", max: 15 },
      { id: "understanding", label: "Role understanding", max: 10 },
    ],
  },
  placement: {
    kind: "role", preset: "placement", title: "Student Placement Readiness: Software Engineer",
    required: ["React", "Node.js", "SQL", "REST APIs", "Testing"], preferred: ["TypeScript", "Docker", "Authentication"],
    items: std({ skills: 25, proj: 30, exp: 10, edu: 10 }),
  },
  faculty: {
    kind: "faculty", preset: "faculty", title: "Assistant Professor, Computer Science (AI/ML)",
    required: ["Machine Learning", "Python", "Data Analysis"], preferred: ["Deep Learning", "NLP"],
    items: [
      { id: "education", label: "Academic qualifications", max: 25 },
      { id: "publications", label: "Publications and research", max: 20 },
      { id: "teaching", label: "Teaching history", max: 20 },
      { id: "specialization", label: "Subject specialization", max: 15 },
      { id: "demo_class", label: "Demonstration class", max: 10 },
      { id: "verification", label: "Credential verification", max: 10 },
    ],
  },
};

export const PENDING_ITEMS = new Set(["practical", "understanding", "demo_class", "verification"]);

export const presetRubric = (id: PresetId): Rubric => structuredClone(PRESETS[id]);

export class RubricError extends Error {}

export function validateRubric(r: Rubric): { ok: boolean; errors: string[]; total: number } {
  const errors: string[] = [];
  if (r.items.length === 0) errors.push("A rubric needs at least one criterion.");
  let total = 0;
  for (const i of r.items) {
    if (!Number.isInteger(i.max) || i.max < 0) errors.push(`"${i.label}" must be a whole number of 0 or more.`);
    total += Number.isFinite(i.max) ? i.max : 0;
  }
  if (total !== 100) errors.push(`Weights must total exactly 100 (currently ${total}).`);
  return { ok: errors.length === 0, errors, total };
}

const PREFERRED_MARK = /(preferred|nice to have|good to have|bonus|plus|desirable)/i;

/** Job Intelligence: split a JD into required vs preferred skills using section cues. */
export function parseJD(jd: string, base: Rubric): Rubric {
  let preferred = false;
  const req = new Set<string>();
  const pref = new Set<string>();
  for (const line of jd.split("\n")) {
    if (/^\s*(requirements?|required|must[- ]have|qualifications?|responsibilities)/i.test(line)) preferred = false;
    if (PREFERRED_MARK.test(line) && line.length < 80) preferred = true;
    const inlinePref = PREFERRED_MARK.test(line) && line.length >= 80;
    for (const s of findSkills(line)) (preferred || inlinePref ? pref : req).add(s);
  }
  for (const s of req) pref.delete(s);
  if (req.size === 0 && pref.size === 0) return base;
  return { ...structuredClone(base), required: [...req].slice(0, 8), preferred: [...pref].slice(0, 6) };
}

export function jdTitle(jd: string, fallback: string): string {
  const t = jd.split("\n").map((l) => l.trim()).find((l) => l.length > 3 && l.length < 80 && !/^(requirements?|nice to have)/i.test(l));
  return t ?? fallback;
}

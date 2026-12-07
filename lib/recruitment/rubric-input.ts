import { z } from "zod";
import { PRESET_IDS, validateRubric } from "@/lib/rubrics";
import { SKILLS } from "@/lib/skills";
import type { PresetId, Rubric } from "@/lib/types";

export const KNOWN_SKILLS = new Set(SKILLS.map((s) => s.name));

const SkillList = z.array(z.string().trim().min(1).max(40)).max(20);
const RubricInput = z.object({
  kind: z.enum(["role", "faculty"]),
  preset: z.enum(PRESET_IDS as [PresetId, ...PresetId[]]),
  title: z.string().trim().max(120),
  required: SkillList,
  preferred: SkillList,
  items: z.array(z.object({
    id: z.string().regex(/^[a-z0-9_]{1,40}$/),
    label: z.string().trim().min(1).max(80),
    max: z.number().int().min(0).max(100),
    assess: z.enum(["auto", "human"]),
  })).min(1).max(12),
});

/** Parses and validates a rubric submitted by the editor. Skills must be ones the engine can detect. */
export function parseRubricInput(raw: unknown): { rubric?: Rubric; error?: string } {
  let json: unknown;
  try { json = JSON.parse(String(raw ?? "")); } catch { return { error: "The rubric could not be read." }; }
  const p = RubricInput.safeParse(json);
  if (!p.success) return { error: "The rubric has invalid fields." };
  const unknown = [...p.data.required, ...p.data.preferred].filter((s) => !KNOWN_SKILLS.has(s));
  if (unknown.length) return { error: `The engine cannot detect these skills yet: ${unknown.join(", ")}. Pick skills from the list.` };
  const v = validateRubric(p.data);
  if (!v.ok) return { error: v.errors.join(" ") };
  return { rubric: p.data };
}

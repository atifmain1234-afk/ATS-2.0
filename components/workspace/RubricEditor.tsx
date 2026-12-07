"use client";
import { useMemo, useState } from "react";
import type { Rubric } from "@/lib/types";
import { AUTO_CRITERIA, PRESET_LABELS, presetRubric, validateRubric } from "@/lib/rubrics";
import type { PresetId } from "@/lib/types";

/**
 * Edits a rubric locally and submits it as JSON. The server validates it again and saves it as a new,
 * immutable version. Automatic criteria come from the engine; custom criteria are always human-assessed.
 */
export default function RubricEditor({ initial, skills, presets, readOnly }: { initial: Rubric; skills: string[]; presets: PresetId[]; readOnly?: boolean }) {
  const [r, setR] = useState<Rubric>(initial);
  const [newLabel, setNewLabel] = useState("");
  const check = useMemo(() => validateRubric(r), [r]);
  const setItem = (id: string, patch: Partial<Rubric["items"][number]>) => setR({ ...r, items: r.items.map((i) => (i.id === id ? { ...i, ...patch } : i)) });
  const addSkill = (k: "required" | "preferred", s: string) => s && !r[k].includes(s) && setR({ ...r, [k]: [...r[k], s], ...(k === "required" ? { preferred: r.preferred.filter((x) => x !== s) } : {}) });
  const removeSkill = (k: "required" | "preferred", s: string) => setR({ ...r, [k]: r[k].filter((x) => x !== s) });
  const addCustom = () => {
    const label = newLabel.trim();
    if (!label) return;
    let id = `custom_${label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 30) || "criterion"}`;
    while (r.items.some((i) => i.id === id)) id += "_x";
    setR({ ...r, items: [...r.items, { id, label, max: 0, assess: "human" }] });
    setNewLabel("");
  };
  const input = "rounded-lg border border-ink-600 bg-ink-950 px-2 py-1.5 text-sm text-white";

  return (
    <div className="grid gap-4">
      <input type="hidden" name="rubric" value={JSON.stringify(r)} />
      {!readOnly && (
        <label className="grid max-w-sm gap-1 text-xs text-neutral-400">Start from a preset (replaces the criteria below)
          <select className={input} value="" onChange={(e) => e.target.value && setR({ ...presetRubric(e.target.value as PresetId), title: r.title })}>
            <option value="">Choose a preset…</option>
            {presets.map((p) => <option key={p} value={p}>{PRESET_LABELS[p]}</option>)}
          </select>
        </label>
      )}
      <fieldset className="grid gap-2" disabled={readOnly}>
        <legend className="label mb-1">Criteria (weights must total exactly 100)</legend>
        {r.items.map((i) => (
          <div key={i.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-ink-700 px-3 py-2">
            <input aria-label="Criterion name" className={`${input} min-w-0 flex-1`} value={i.label} maxLength={80} onChange={(e) => setItem(i.id, { label: e.target.value })} />
            <span className="text-xs text-neutral-500">{i.assess === "human" || !AUTO_CRITERIA.has(i.id) ? "scored by a reviewer" : "scored from evidence"}</span>
            <input aria-label={`Weight for ${i.label}`} type="number" min={0} max={100} step={1} className={`${input} w-20 font-mono`} value={i.max}
              onChange={(e) => setItem(i.id, { max: Math.max(0, Math.min(100, Math.floor(Number(e.target.value) || 0))) })} />
            {!readOnly && r.items.length > 1 && <button type="button" className="text-xs text-neutral-400 hover:text-bad" onClick={() => setR({ ...r, items: r.items.filter((x) => x.id !== i.id) })}>Remove</button>}
          </div>
        ))}
        {!readOnly && r.items.length < 12 && (
          <div className="flex flex-wrap gap-2">
            <input aria-label="New criterion name" className={`${input} min-w-0 flex-1`} placeholder="Add a criterion scored by a reviewer, e.g. Panel interview" value={newLabel} maxLength={80} onChange={(e) => setNewLabel(e.target.value)} />
            <button type="button" className="btn" onClick={addCustom}>Add criterion</button>
          </div>
        )}
        <p className={`font-mono text-sm ${check.ok ? "text-ok" : "text-bad"}`} aria-live="polite">Total {check.total}/100{check.ok ? "" : ` · ${check.errors.join(" ")}`}</p>
      </fieldset>
      <div className="grid gap-3 sm:grid-cols-2">
        {(["required", "preferred"] as const).map((k) => (
          <div key={k} className="rounded-lg border border-ink-700 p-3">
            <p className="label mb-2">{k === "required" ? "Required skills" : "Preferred skills"}</p>
            <div className="flex flex-wrap gap-1.5">
              {r[k].map((s) => readOnly ? <span key={s} className="rounded-md border border-ink-600 px-2 py-0.5 text-xs text-neutral-200">{s}</span> :
                <button type="button" key={s} onClick={() => removeSkill(k, s)} aria-label={`Remove ${s}`} className="rounded-md border border-ink-600 px-2 py-0.5 text-xs text-neutral-200 hover:border-bad hover:text-bad">{s} ×</button>)}
              {r[k].length === 0 && <span className="text-xs text-neutral-500">None</span>}
            </div>
            {!readOnly && (
              <select aria-label={`Add ${k} skill`} className={`${input} mt-2 w-full`} value="" onChange={(e) => addSkill(k, e.target.value)}>
                <option value="">Add a skill…</option>
                {skills.filter((s) => !r.required.includes(s) && !r.preferred.includes(s)).map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            )}
          </div>
        ))}
      </div>
      <p className="text-xs text-neutral-500">Skills are limited to ones the engine can detect in resumes, so a missing match always means “not found”, never “not understood”.</p>
    </div>
  );
}

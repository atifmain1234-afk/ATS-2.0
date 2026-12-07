import { createClient } from "@/lib/supabase/server";
import { membershipRole } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { loadVacancy } from "@/lib/recruitment/queries";
import { presetRubric, presetsFor } from "@/lib/rubrics";
import { SKILLS } from "@/lib/skills";
import { saveRubric, updateVacancy } from "../../../recruitment-actions";
import ActionForm, { Submit } from "@/components/auth/ActionForm";
import { Field } from "@/components/auth/Field";
import RubricEditor from "@/components/workspace/RubricEditor";

export const dynamic = "force-dynamic";
export const metadata = { title: "Rubric · ATS 2.0" };

export default async function RubricPage({ params }: { params: Promise<{ orgId: string; vacancyId: string }> }) {
  const { orgId, vacancyId } = await params;
  const supabase = await createClient();
  const [role, vac] = await Promise.all([membershipRole(orgId), loadVacancy(supabase, orgId, vacancyId)]);
  const versions = await supabase.from("rubric_versions").select("id, version, created_at, rubric").eq("vacancy_id", vacancyId).order("version", { ascending: false });
  if (versions.error) throw new Error(`Could not load rubric history: ${versions.error.message}`);
  const manage = can(role, "vacancies.manage");
  const template = vac.template === "campus" ? "campus" : "corporate";
  return (
    <div className="space-y-6">
      <section className="panel p-5" aria-labelledby="rubric">
        <h2 id="rubric" className="text-sm font-semibold text-white">Evaluation rubric {vac.rubric ? `(version ${vac.rubric.version})` : ""}</h2>
        <p className="mt-1 text-xs text-neutral-500">Saving creates a new version. Existing evaluations keep the version they were made with; rankings use only the current version.</p>
        <div className="mt-4">
          {manage ? (
            <ActionForm action={saveRubric.bind(null, orgId, vacancyId)}>
              <RubricEditor initial={vac.rubric?.rubric ?? presetRubric(presetsFor(template)[0])} skills={SKILLS.map((s) => s.name)} presets={presetsFor(template)} />
              <Submit variant="primary">Save as new version</Submit>
            </ActionForm>
          ) : vac.rubric ? <RubricEditor initial={vac.rubric.rubric} skills={[]} presets={[]} readOnly /> : <p className="text-sm text-neutral-500">No rubric yet.</p>}
        </div>
      </section>

      {(versions.data ?? []).length > 1 && (
        <section className="panel p-5" aria-labelledby="history">
          <h2 id="history" className="text-sm font-semibold text-white">Version history</h2>
          <ul className="mt-3 divide-y divide-ink-800 text-sm">
            {(versions.data ?? []).map((v) => (
              <li key={v.id} className="flex flex-wrap gap-3 py-2 text-neutral-300">
                <span className="font-mono">v{v.version}</span>
                <span className="flex-1">{(v.rubric as { items: { label: string; max: number }[] }).items.map((i) => `${i.label} ${i.max}`).join(" · ")}</span>
                <span className="text-xs text-neutral-500">{new Date(v.created_at).toLocaleString()}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {manage && (
        <section className="panel p-5" aria-labelledby="details">
          <h2 id="details" className="text-sm font-semibold text-white">Details</h2>
          <div className="mt-3">
            <ActionForm action={updateVacancy.bind(null, orgId, vacancyId)}>
              <Field label="Title" name="title" defaultValue={vac.title} required minLength={2} maxLength={120} />
              <label className="grid gap-1 text-xs text-neutral-400">Description
                <textarea name="description" rows={6} maxLength={20000} defaultValue={vac.description} className="rounded-lg border border-ink-600 bg-ink-950 px-3 py-2 text-sm text-white" />
              </label>
              <label className="grid max-w-xs gap-1 text-xs text-neutral-400">Status
                <select name="status" defaultValue={vac.status} className="rounded-lg border border-ink-600 bg-ink-950 px-3 py-2 text-sm text-white">
                  <option value="open">Open</option><option value="archived">Archived (no new uploads)</option>
                </select>
              </label>
              <Submit>Save details</Submit>
            </ActionForm>
          </div>
        </section>
      )}
      {!manage && vac.description && <section className="panel whitespace-pre-wrap p-5 text-sm text-neutral-300">{vac.description}</section>}
    </div>
  );
}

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
export const metadata = { title: "Assessment criteria" };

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
        <h2 id="rubric" className="text-[15px] font-semibold text-fg">Assessment criteria {vac.rubric ? <span className="font-normal text-muted">version {vac.rubric.version}</span> : ""}</h2>
        <p className="mt-1 text-sm text-muted">Weights total 100. Saving creates a new version and re-assesses every candidate on it automatically; earlier results keep their version.</p>
        <div className="mt-4">
          {manage ? (
            <ActionForm action={saveRubric.bind(null, orgId, vacancyId)}>
              <RubricEditor initial={vac.rubric?.rubric ?? presetRubric(presetsFor(template)[0])} skills={SKILLS.map((s) => s.name)} presets={presetsFor(template)} />
              <Submit variant="primary">Save as new version</Submit>
            </ActionForm>
          ) : vac.rubric ? <RubricEditor initial={vac.rubric.rubric} skills={[]} presets={[]} readOnly /> : <p className="text-sm text-subtle">No rubric yet.</p>}
        </div>
      </section>

      {(versions.data ?? []).length > 1 && (
        <section className="panel p-5" aria-labelledby="history">
          <h2 id="history" className="text-[15px] font-semibold text-fg">Version history</h2>
          <ul className="mt-3 divide-y divide-line text-sm">
            {(versions.data ?? []).map((v) => (
              <li key={v.id} className="flex flex-wrap gap-3 py-2 text-fg-2">
                <span className="num font-medium text-fg">v{v.version}</span>
                <span className="flex-1">{(v.rubric as { items: { label: string; max: number }[] }).items.map((i) => `${i.label} ${i.max}`).join(", ")}</span>
                <span className="text-muted">{new Date(v.created_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {manage && (
        <section className="panel p-5" aria-labelledby="details">
          <h2 id="details" className="text-[15px] font-semibold text-fg">Details</h2>
          <div className="mt-3">
            <ActionForm action={updateVacancy.bind(null, orgId, vacancyId)}>
              <Field label="Title" name="title" defaultValue={vac.title} required minLength={2} maxLength={120} />
              <label className="grid gap-1.5 text-sm font-medium text-fg">Description
                <textarea name="description" rows={6} maxLength={20000} defaultValue={vac.description} className="input font-normal" />
              </label>
              <label className="grid max-w-xs gap-1.5 text-sm font-medium text-fg">Status
                <select name="status" defaultValue={vac.status} className="input font-normal">
                  <option value="open">Open</option><option value="archived">Archived (no new uploads)</option>
                </select>
              </label>
              <Submit>Save details</Submit>
            </ActionForm>
          </div>
        </section>
      )}
      {!manage && vac.description && <section className="panel whitespace-pre-wrap p-5 text-sm text-fg-2">{vac.description}</section>}
    </div>
  );
}

import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { membershipRole } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { PRESET_LABELS, presetRubric, presetsFor } from "@/lib/rubrics";
import { vocab } from "@/lib/recruitment/labels";
import { createVacancy } from "../../recruitment-actions";
import ActionForm, { Submit } from "@/components/auth/ActionForm";
import { Field } from "@/components/auth/Field";
import { PageHeader } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "New vacancy" };

export default async function NewVacancy({ params }: { params: Promise<{ orgId: string }> }) {
  const { orgId } = await params;
  if (!can(await membershipRole(orgId), "vacancies.manage")) notFound();
  const supabase = await createClient();
  const { data: org } = await supabase.from("organizations").select("template").eq("id", orgId).single();
  const template = org?.template === "campus" ? "campus" : "corporate";
  const v = vocab(template);
  const presets = presetsFor(template);
  return (
    <div className="max-w-3xl space-y-6">
      <PageHeader title={v.newVacancy} meta={<Link href={`/orgs/${orgId}/vacancies`} className="hover:text-fg">{v.vacancies}</Link>}
        description="Choose a set of assessment criteria to start from. You can adjust the criteria after creating it." />
      <div className="panel p-6">
        <ActionForm action={createVacancy.bind(null, orgId)}>
          <Field label="Title" name="title" required minLength={2} maxLength={120} placeholder={template === "campus" ? "Placement drive: Software Engineer" : "Backend Engineer"} />
          <fieldset className="grid gap-2">
            <legend className="mb-1 text-sm font-medium text-fg">Assessment criteria</legend>
            {presets.map((p, i) => {
              const r = presetRubric(p);
              return (
                <label key={p} className="flex cursor-pointer gap-3 rounded-md border border-line p-3 has-[:checked]:border-accent has-[:checked]:bg-accent-soft/40">
                  <input type="radio" name="preset" value={p} defaultChecked={i === 0} className="mt-1 accent-[rgb(var(--accent))]" />
                  <span className="min-w-0">
                    <span className="block text-sm font-medium text-fg">{PRESET_LABELS[p]}</span>
                    <span className="mt-0.5 block text-sm text-muted">{r.items.map((it) => `${it.label} ${it.max}`).join(", ")}. Total 100.</span>
                  </span>
                </label>
              );
            })}
          </fieldset>
          <label className="grid gap-1.5 text-sm font-medium text-fg">Description <span className="font-normal text-muted">Optional. Skills named under requirements and nice-to-haves become the required and preferred skills.</span>
            <textarea name="description" rows={6} maxLength={20000} placeholder={"Requirements: Python, SQL, REST APIs\nNice to have: Docker, Machine Learning"} className="input font-normal" />
          </label>
          <Submit variant="primary">Create {v.vacancy}</Submit>
        </ActionForm>
      </div>
    </div>
  );
}

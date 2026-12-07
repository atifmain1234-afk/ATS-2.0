import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { membershipRole } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { PRESET_LABELS, presetsFor } from "@/lib/rubrics";
import { vocab } from "@/lib/recruitment/labels";
import { createVacancy } from "./recruitment-actions";
import ActionForm, { Submit } from "@/components/auth/ActionForm";
import { Field } from "@/components/auth/Field";

export const dynamic = "force-dynamic";
export const metadata = { title: "Recruitment · ATS 2.0" };

type Vac = { id: string; title: string; status: string; created_at: string; current_rubric_version_id: string | null };

export default async function Dashboard({ params }: { params: Promise<{ orgId: string }> }) {
  const { orgId } = await params;
  const role = await membershipRole(orgId); // layout already enforced membership
  const supabase = await createClient();
  const [org, vacs, apps, cands, decs, docs] = await Promise.all([
    supabase.from("organizations").select("template").eq("id", orgId).single(),
    supabase.from("vacancies").select("id, title, status, created_at, current_rubric_version_id").eq("organization_id", orgId).order("created_at", { ascending: false }).limit(200),
    supabase.from("applications").select("vacancy_id, status").eq("organization_id", orgId).limit(5000),
    supabase.from("candidates").select("id", { count: "exact", head: true }).eq("organization_id", orgId),
    supabase.from("hiring_decisions").select("id", { count: "exact", head: true }).eq("organization_id", orgId),
    supabase.from("candidate_documents").select("status").eq("organization_id", orgId).in("status", ["needs_review", "failed", "awaiting_upload"]).limit(1000),
  ]);
  // Until the recruitment migration is applied, the workspace says so instead of failing.
  if ([vacs, apps, cands, decs, docs].some((r) => r.error && /PGRST205|42P01/.test(r.error.code ?? ""))) {
    return <p className="rounded-lg border border-warn/40 bg-warn/10 px-4 py-3 text-sm text-warn">Recruitment features are installed but the database update for them has not been applied yet. Members, invitations and settings work as before under “Team and settings”.</p>;
  }
  for (const r of [org, vacs, apps, cands, decs, docs]) if (r.error) throw new Error(`Could not load the workspace: ${r.error.message}`);
  const v = vocab(org.data?.template ?? "corporate");
  const vacancies = (vacs.data ?? []) as Vac[];
  const byVac = new Map<string, { total: number; decided: number }>();
  for (const a of apps.data ?? []) {
    const x = byVac.get(a.vacancy_id) ?? { total: 0, decided: 0 };
    x.total++; if (a.status !== "new") x.decided++;
    byVac.set(a.vacancy_id, x);
  }
  const attention = (docs.data ?? []).length;
  const stats = [
    { label: `Open ${v.vacancies.toLowerCase()}`, value: vacancies.filter((x) => x.status === "open").length },
    { label: "Candidates", value: cands.count ?? 0 },
    { label: "Applications", value: apps.data?.length ?? 0 },
    { label: "Decisions recorded", value: decs.count ?? 0 },
  ];
  return (
    <div className="space-y-6">
      <section className="grid gap-3 sm:grid-cols-4" aria-label="Workspace summary">
        {stats.map((s) => <div key={s.label} className="panel p-4"><p className="label">{s.label}</p><p className="mt-1 font-mono text-2xl text-white">{s.value}</p></div>)}
      </section>
      {attention > 0 && <p className="rounded-lg border border-warn/40 bg-warn/10 px-4 py-3 text-sm text-warn">{attention} resume(s) need attention (review, retry or upload). Open the {v.vacancy} to see them.</p>}

      <section className="panel p-5" aria-labelledby="vacs">
        <h2 id="vacs" className="text-sm font-semibold text-white">{v.vacancies}</h2>
        {vacancies.length === 0 ? <p className="mt-2 text-sm text-neutral-500">None yet.{can(role, "vacancies.manage") ? ` Create the first ${v.vacancy} below.` : ""}</p> : (
          <ul className="mt-3 divide-y divide-ink-800">
            {vacancies.map((x) => {
              const n = byVac.get(x.id) ?? { total: 0, decided: 0 };
              return (
                <li key={x.id} className="flex flex-wrap items-center gap-3 py-3 text-sm">
                  <Link href={`/orgs/${orgId}/vacancies/${x.id}`} className="min-w-0 flex-1 truncate font-medium text-white hover:underline">{x.title}</Link>
                  {x.status === "archived" && <span className="rounded-md border border-ink-600 px-2 py-0.5 text-xs text-neutral-400">Archived</span>}
                  <span className="text-xs text-neutral-400">{n.total} candidate(s) · {n.decided} with a decision</span>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {can(role, "vacancies.manage") && (
        <section className="panel p-5" aria-labelledby="newvac">
          <h2 id="newvac" className="text-sm font-semibold text-white">{v.newVacancy}</h2>
          <p className="mt-1 text-xs text-neutral-500">Starts with a 100-point rubric preset. If the description names skills, they become the required and preferred skills. You can edit the rubric afterwards; every change is saved as a new version.</p>
          <div className="mt-4">
            <ActionForm action={createVacancy.bind(null, orgId)}>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Title" name="title" required minLength={2} maxLength={120} placeholder={org.data?.template === "campus" ? "Placement drive: Software Engineer" : "Backend Engineer"} />
                <label className="grid gap-1 text-xs text-neutral-400">Rubric preset
                  <select name="preset" defaultValue={presetsFor(org.data?.template === "campus" ? "campus" : "corporate")[0]} className="rounded-lg border border-ink-600 bg-ink-950 px-3 py-2 text-sm text-white">
                    {presetsFor(org.data?.template === "campus" ? "campus" : "corporate").map((p) => <option key={p} value={p}>{PRESET_LABELS[p]}</option>)}
                  </select>
                </label>
              </div>
              <label className="grid gap-1 text-xs text-neutral-400">Description (optional)
                <textarea name="description" rows={5} maxLength={20000} placeholder={"Requirements: React, Node.js, SQL\nNice to have: Docker"} className="rounded-lg border border-ink-600 bg-ink-950 px-3 py-2 text-sm text-white" />
              </label>
              <Submit variant="primary">Create {v.vacancy}</Submit>
            </ActionForm>
          </div>
        </section>
      )}
    </div>
  );
}

import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { cohortStats, pct, type CohortMember } from "@/lib/engine/cohort";
import { MIN_RANK_COVERAGE } from "@/lib/engine/compare";
import type { StoredEvaluation } from "@/lib/recruitment/service";
import type { Rubric } from "@/lib/types";
import { vocab } from "@/lib/recruitment/labels";
import { CREDITED } from "@/lib/claims";
import { relationOf } from "@/lib/forensics/service";
import { EmptyState, PageHeader } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Insights" };

const LEVELS = ["High Demonstrated Readiness", "Strong Potential", "Developing Potential", "Limited Alignment", "Insufficient Evidence"];

export default async function Insights({ params, searchParams }: { params: Promise<{ orgId: string }>; searchParams: Promise<{ vacancy?: string }> }) {
  const { orgId } = await params;
  const sp = await searchParams;
  const supabase = await createClient();
  const [org, vacs] = await Promise.all([
    supabase.from("organizations").select("template").eq("id", orgId).single(),
    supabase.from("vacancies").select("id, title, current_rubric_version_id").eq("organization_id", orgId).order("created_at", { ascending: false }).limit(200),
  ]);
  if (org.error || vacs.error) throw new Error(`Could not load insights: ${(org.error ?? vacs.error)!.message}`);
  const campus = org.data.template === "campus";
  const list = vacs.data ?? [];
  const vac = list.find((v) => v.id === sp.vacancy) ?? list[0];
  const v = vocab(org.data.template);
  if (!vac) return <div className="space-y-6"><PageHeader title={v.insights} /><EmptyState title={`Create a ${v.vacancy} first`}>Insights appear once candidates are assessed.</EmptyState></div>;

  const [rv, apps, evals] = await Promise.all([
    supabase.from("rubric_versions").select("rubric, version").eq("id", vac.current_rubric_version_id).single(),
    supabase.from("applications").select("id, candidate_id").eq("vacancy_id", vac.id).limit(2000),
    supabase.from("evaluations").select("application_id, result").eq("vacancy_id", vac.id).eq("rubric_version_id", vac.current_rubric_version_id).eq("signed", true).order("created_at", { ascending: false }).limit(5000),
  ]);
  for (const r of [rv, apps, evals]) if (r.error) throw new Error(`Could not load insights: ${r.error.message}`);
  const cands = (apps.data ?? []).map((a) => a.candidate_id);
  const inspectedRes = cands.length ? await supabase.from("repository_verifications").select("candidate_id, context").eq("status", "completed").in("candidate_id", cands) : { data: [], error: null };
  if (inspectedRes.error) throw new Error(`Could not load insights: ${inspectedRes.error.message}`);
  // Only repositories credited as the candidate's own work count as observed skills.
  const inspected = new Set((inspectedRes.data ?? []).filter((x) => CREDITED.includes(relationOf(x as { context: Record<string, unknown> }))).map((x) => x.candidate_id));
  const latest = new Map<string, StoredEvaluation>();
  for (const e of evals.data ?? []) if (!latest.has(e.application_id)) latest.set(e.application_id, e.result as StoredEvaluation);
  const members: CohortMember[] = (apps.data ?? []).flatMap((a) => {
    const e = latest.get(a.id);
    return e ? [{ inspected: inspected.has(a.candidate_id), normalised: e.normalised, coverage: e.coverage, potential: e.potential, requirements: e.requirements }] : [];
  });
  const rubric = rv.data!.rubric as Rubric;
  const s = cohortStats(members, rubric.required, rubric.preferred);
  const bar = (n: number | null) => <div className="h-1.5 w-28 overflow-hidden rounded-full bg-sunken"><div className="h-full bg-accent" style={{ width: `${n ?? 0}%` }} /></div>;

  return (
    <div className="space-y-6">
      <PageHeader title={v.insights} description={campus ? "Placement readiness and skill gaps across a cohort, from stored assessments." : "Readiness and skill coverage across a vacancy's candidates, from stored assessments."} />
      <form method="get" className="flex flex-wrap items-end gap-3">
        <label className="grid gap-1.5 text-sm font-medium text-fg">{v.Vacancy}
          <select name="vacancy" defaultValue={vac.id} className="input w-72 font-normal">{list.map((v) => <option key={v.id} value={v.id}>{v.title}</option>)}</select></label>
        <button className="btn" type="submit">Show</button>
        <Link className="btn" href={`/orgs/${orgId}/vacancies/${vac.id}`}>Open candidates</Link>
      </form>
      <section className="panel p-5" aria-labelledby="ready">
        <h2 id="ready" className="text-sm font-semibold text-fg">{campus ? "Placement readiness" : "Readiness distribution"} · rubric v{rv.data!.version}</h2>
        <p className="mt-1 text-xs text-subtle">{s.total} evaluated candidate(s); {s.notRanked} not counted because less than {MIN_RANK_COVERAGE}% of the rubric could be assessed. Levels describe available evidence, not ability.</p>
        <dl className="mt-3 grid grid-cols-2 overflow-hidden rounded-md border border-line sm:grid-cols-5">{LEVELS.map((l, i) => <div key={l} className={`px-3 py-2.5 ${i ? "border-l border-line" : ""}`}><dt className="text-sm text-muted">{l}</dt><dd className="num text-xl font-semibold text-fg">{s.readiness[l] ?? 0}</dd></div>)}</dl>
      </section>
      <section className="panel p-5" aria-labelledby="gaps">
        <h2 id="gaps" className="text-sm font-semibold text-fg">{campus ? "Cohort skill gaps" : "Skill coverage in the pipeline"}</h2>
        <p className="mt-1 text-xs text-subtle">“Stated” counts only resumes that could be read. “Observed in inspected repositories” counts only candidates whose repositories were verified; candidates without inspected code are left out of that figure, not counted as lacking the skill. Neither is a proficiency measure.</p>
        <table className="mt-3 w-full text-sm"><thead><tr className="text-left text-xs text-subtle"><th className="py-2 font-normal">Skill</th><th className="py-2 font-normal">Stated in resumes</th><th className="py-2 font-normal">Observed in inspected repositories</th></tr></thead>
          <tbody className="divide-y divide-line">{s.gaps.map((g) => {
            const a = pct(g.stated, g.readable), b = pct(g.observed, g.inspected);
            return (
              <tr key={`${g.kind}-${g.skill}`}><td className="py-2 text-fg">{g.skill} <span className="text-xs text-subtle">{g.kind}</span>{a !== null && a < 50 && <span className="ml-2 text-xs text-warn">gap</span>}</td>
                <td className="py-2"><div className="flex items-center gap-2">{bar(a)}<span className="font-mono text-xs text-fg-2">{a === null ? "n/a" : `${a}%`} ({g.stated}/{g.readable})</span></div></td>
                <td className="py-2"><div className="flex items-center gap-2">{bar(b)}<span className="font-mono text-xs text-fg-2">{b === null ? "no repositories inspected" : `${b}% (${g.observed}/${g.inspected})`}</span></div></td></tr>);
          })}</tbody></table>
      </section>
    </div>
  );
}

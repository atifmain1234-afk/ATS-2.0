import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { UUID_RE } from "@/lib/auth/session";
import { loadVacancy } from "@/lib/recruitment/queries";
import { STATUS_LABEL } from "@/lib/recruitment/labels";
import type { StoredEvaluation } from "@/lib/recruitment/service";
import { LevelBadge } from "@/components/ui";
import { COVERAGE_SPREAD_WARNING, MIN_RANK_COVERAGE, coverageSpread, isRankable, likeForLike } from "@/lib/engine/compare";

export const dynamic = "force-dynamic";
export const metadata = { title: "Compare · ATS 2.0" };

const REQ_SHORT = { evidenced_in_code: "code", stated: "stated", manual: "manual", not_found: "—", unreadable: "?" } as const;

export default async function Compare({ params, searchParams }: { params: Promise<{ orgId: string; vacancyId: string }>; searchParams: Promise<{ id?: string | string[] }> }) {
  const { orgId, vacancyId } = await params;
  const raw = (await searchParams).id;
  const ids = [...new Set((Array.isArray(raw) ? raw : raw ? [raw] : []).filter((x) => UUID_RE.test(x)))].slice(0, 4);
  const base = `/orgs/${orgId}/vacancies/${vacancyId}`;
  const supabase = await createClient();
  const vac = await loadVacancy(supabase, orgId, vacancyId);
  if (ids.length < 2) return <p className="panel p-5 text-sm text-neutral-300">Select two to four ranked candidates on the <Link className="underline" href={base}>candidates page</Link> to compare them.</p>;

  const apps = await supabase.from("applications").select("id, candidate_id, status").eq("vacancy_id", vacancyId).eq("organization_id", orgId).in("id", ids);
  if (apps.error) throw new Error(`Could not load candidates: ${apps.error.message}`);
  const [cands, evals] = await Promise.all([
    supabase.from("candidates").select("id, full_name").in("id", (apps.data ?? []).map((a) => a.candidate_id)),
    vac.rubric ? supabase.from("evaluations").select("application_id, created_at, result").eq("vacancy_id", vacancyId).eq("rubric_version_id", vac.rubric.id).eq("signed", true).in("application_id", ids).order("created_at", { ascending: false }) : Promise.resolve({ data: [], error: null }),
  ]);
  if (cands.error || evals.error) throw new Error(`Could not load comparison: ${(cands.error ?? evals.error)!.message}`);
  const name = new Map((cands.data ?? []).map((c) => [c.id, c.full_name as string]));
  const latest = new Map<string, StoredEvaluation>();
  for (const e of evals.data ?? []) if (!latest.has(e.application_id)) latest.set(e.application_id, e.result as StoredEvaluation);

  // Only evaluations on the same (current) rubric version are comparable.
  const cols = (apps.data ?? []).map((a) => ({ id: a.id, name: name.get(a.candidate_id) ?? "Unknown", status: a.status, ev: latest.get(a.id) ?? null }));
  const comparable = cols.filter((c) => isRankable(c.ev));
  const excluded = cols.filter((c) => !isRankable(c.ev));
  const like = likeForLike(comparable.map((c) => c.ev!.criteria));
  const spread = coverageSpread(comparable.map((c) => c.ev!.coverage));
  const criteria = vac.rubric?.rubric.items ?? [];
  const skills = [...(vac.rubric?.rubric.required ?? []).map((s) => ({ s, k: "required" })), ...(vac.rubric?.rubric.preferred ?? []).map((s) => ({ s, k: "preferred" }))];

  return (
    <div className="space-y-5">
      <p className="text-sm text-neutral-400">Comparing on rubric version {vac.rubric?.version}. Comparison informs a human decision; it does not make one. <Link className="underline" href={base}>Back to candidates</Link></p>
      {excluded.length > 0 && <p className="rounded-lg border border-warn/40 bg-warn/10 px-4 py-3 text-sm text-warn">Not comparable: {excluded.map((c) => c.name).join(", ")}. Comparison needs an evaluation on version {vac.rubric?.version} covering at least {MIN_RANK_COVERAGE}% of the rubric.</p>}
      {comparable.length >= 2 && spread > COVERAGE_SPREAD_WARNING && <p className="rounded-lg border border-warn/40 bg-warn/10 px-4 py-3 text-sm text-warn">Coverage differs by {spread} points between these candidates, so their headline scores rest on different evidence. Use the like-for-like row and the criterion rows.</p>}
      {comparable.length >= 2 && (
        <div className="panel overflow-x-auto p-4">
          <table className="w-full min-w-[640px] text-sm">
            <thead><tr><th className="py-2 text-left text-xs font-normal text-neutral-500">Criterion</th>
              {comparable.map((c) => <th key={c.id} className="py-2 text-left"><Link href={`${base}/candidates/${c.id}`} className="font-medium text-white hover:underline">{c.name}</Link></th>)}</tr></thead>
            <tbody className="divide-y divide-ink-800">
              <tr><td className="py-2 text-neutral-400">Score</td>{comparable.map((c) => <td key={c.id} className="py-2 font-mono text-xl text-white">{c.ev!.normalised}</td>)}</tr>
              <tr><td className="py-2 text-neutral-400">Points (awarded / assessable)</td>{comparable.map((c) => <td key={c.id} className="py-2 font-mono text-neutral-300">{c.ev!.awarded}/{c.ev!.assessable}</td>)}</tr>
              <tr><td className="py-2 text-neutral-400">Coverage</td>{comparable.map((c) => <td key={c.id} className="py-2 font-mono text-neutral-300">{c.ev!.coverage}%</td>)}</tr>
              <tr><td className="py-2 text-neutral-400">Like-for-like score<span className="block text-xs text-neutral-500">{like.assessable ? `on the ${like.assessable} points assessed for everyone` : "no criterion was assessed for everyone"}</span></td>{comparable.map((c, i) => <td key={c.id} className="py-2 font-mono text-neutral-200">{like.scores[i] ?? "—"}</td>)}</tr>
              <tr><td className="py-2 text-neutral-400">Readiness</td>{comparable.map((c) => <td key={c.id} className="py-2"><LevelBadge l={c.ev!.potential} /></td>)}</tr>
              <tr><td className="py-2 text-neutral-400">Status</td>{comparable.map((c) => <td key={c.id} className="py-2 text-neutral-300">{STATUS_LABEL[c.status] ?? c.status}</td>)}</tr>
              {criteria.map((it) => (
                <tr key={it.id}><td className="py-2 text-neutral-300">{it.label} <span className="text-xs text-neutral-500">/{it.max}</span></td>
                  {comparable.map((c) => { const x = c.ev!.criteria.find((y) => y.id === it.id); return (
                    <td key={c.id} className="py-2 font-mono text-neutral-200">{!x ? "—" : x.status === "scored" ? x.points : <span className="font-sans text-xs text-neutral-500">{x.status === "pending" ? "pending" : "not available"}</span>}</td>); })}
                </tr>
              ))}
              {skills.map(({ s, k }) => (
                <tr key={`${k}-${s}`}><td className="py-2 text-xs text-neutral-400">{s} <span className="text-neutral-600">{k}</span></td>
                  {comparable.map((c) => { const m = c.ev!.requirements.find((r) => r.skill === s); return <td key={c.id} className="py-2 text-xs text-neutral-300">{m ? REQ_SHORT[m.status] : "—"}</td>; })}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-3 text-xs text-neutral-500">Skill rows: “code” evidenced in repository code, “stated” in the resume, “manual” entered by a recruiter, “—” not found, “?” no readable text.</p>
        </div>
      )}
    </div>
  );
}

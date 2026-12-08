import "server-only";
import { notFound } from "next/navigation";
import type { CriterionResult } from "@/lib/engine/evaluate";
import type { createClient } from "@/lib/supabase/server";
import type { PotentialLevel, Rubric } from "@/lib/types";
import type { StoredEvaluation } from "./service";
import { byRank, isRankable } from "@/lib/engine/compare";

type DB = Awaited<ReturnType<typeof createClient>>;

const fail = (what: string, e: { message: string }) => { throw new Error(`Could not load ${what}: ${e.message}`); };

export interface VacancyView {
  id: string; title: string; description: string; status: string; created_at: string;
  rubric: { id: string; version: number; rubric: Rubric; created_at: string } | null;
  template: string;
}

/** A vacancy of this organization (RLS also enforces membership); 404 otherwise. */
export async function loadVacancy(db: DB, orgId: string, vacancyId: string): Promise<VacancyView> {
  const [v, o] = await Promise.all([
    db.from("vacancies").select("id, title, description, status, created_at, current_rubric_version_id").eq("id", vacancyId).eq("organization_id", orgId).maybeSingle(),
    db.from("organizations").select("template").eq("id", orgId).single(),
  ]);
  if (v.error) fail("vacancy", v.error);
  if (o.error) fail("organization", o.error);
  if (!v.data) notFound();
  let rubric: VacancyView["rubric"] = null;
  if (v.data.current_rubric_version_id) {
    const r = await db.from("rubric_versions").select("id, version, rubric, created_at").eq("id", v.data.current_rubric_version_id).single();
    if (r.error) fail("rubric", r.error);
    rubric = r.data as VacancyView["rubric"];
  }
  return { ...v.data, rubric, template: o.data?.template ?? "corporate" } as VacancyView;
}

export interface EvalSummary {
  id: string; application_id: string; rubric_version_id: string; awarded: number; assessable: number;
  normalised: number | null; coverage: number; created_at: string; potential: PotentialLevel; confidence: number;
  /** Criterion results (for the comparison table), provisional flag and unassessed criteria. */
  criteria: CriterionResult[]; provisional: boolean; missing: string[];
}

export interface RankingRow {
  applicationId: string; candidateId: string; name: string; email: string | null; status: string;
  current: EvalSummary | null; olderVersionOnly: boolean; documentStatus: string | null;
}

/**
 * Applications of a vacancy with their latest evaluation on the CURRENT rubric version.
 * Evaluations on other versions are never mixed into the ranking.
 */
export async function loadRanking(db: DB, vacancyId: string, rubricVersionId: string | null): Promise<RankingRow[]> {
  const apps = await db.from("applications").select("id, candidate_id, status, document_id").eq("vacancy_id", vacancyId).order("created_at").limit(1000);
  if (apps.error) fail("applications", apps.error);
  const list = apps.data ?? [];
  if (!list.length) return [];
  const [cands, evals, docs] = await Promise.all([
    db.from("candidates").select("id, full_name, email").in("id", [...new Set(list.map((a) => a.candidate_id))]),
    db.from("evaluations").select("id, application_id, rubric_version_id, awarded, assessable, normalised, coverage, created_at, signed, potential:result->>potential, confidence:result->>confidence, criteria:result->criteria, provisional:result->provisional, missing:result->missingCriteria")
      .eq("vacancy_id", vacancyId).order("created_at", { ascending: false }).limit(5000),
    db.from("candidate_documents").select("id, status").in("id", list.map((a) => a.document_id).filter(Boolean)),
  ]);
  for (const r of [cands, evals, docs]) if (r.error) fail("ranking", r.error);
  const name = new Map((cands.data ?? []).map((c) => [c.id, c]));
  const docStatus = new Map((docs.data ?? []).map((d) => [d.id, d.status as string]));
  const latest = new Map<string, EvalSummary>();
  const anyEval = new Set<string>();
  for (const e of (evals.data ?? []) as unknown as (EvalSummary & { confidence: string; signed: boolean })[]) {
    if (!e.signed) continue; // only results recorded through the signed, validated path count
    anyEval.add(e.application_id);
    if (e.rubric_version_id === rubricVersionId && !latest.has(e.application_id)) {
      const criteria = Array.isArray(e.criteria) ? e.criteria : [];
      latest.set(e.application_id, { ...e, awarded: Number(e.awarded), normalised: e.normalised === null ? null : Number(e.normalised), confidence: Number(e.confidence),
        criteria, provisional: typeof e.provisional === "boolean" ? e.provisional : criteria.some((c) => c.status !== "scored"), missing: Array.isArray(e.missing) ? e.missing : criteria.filter((c) => c.status !== "scored").map((c) => c.label) });
    }
  }
  const rows = list.map((a): RankingRow => ({
    applicationId: a.id, candidateId: a.candidate_id, name: name.get(a.candidate_id)?.full_name ?? "Unknown", email: name.get(a.candidate_id)?.email ?? null,
    status: a.status, current: latest.get(a.id) ?? null, olderVersionOnly: !latest.has(a.id) && anyEval.has(a.id),
    documentStatus: a.document_id ? docStatus.get(a.document_id) ?? null : null,
  }));
  // Ranked candidates first (enough coverage, by score then coverage); the rest after, never ranked as zero.
  return rows.sort((x, y) => {
    const rx = isRankable(x.current), ry = isRankable(y.current);
    if (rx !== ry) return rx ? -1 : 1;
    return (rx ? byRank(x.current!, y.current!) : 0) || x.name.localeCompare(y.name);
  });
}

export async function loadEvaluation(db: DB, id: string): Promise<StoredEvaluation & { id: string; created_at: string; rubric_version_id: string }> {
  const r = await db.from("evaluations").select("id, created_at, rubric_version_id, result").eq("id", id).single();
  if (r.error) fail("evaluation", r.error);
  return { ...(r.data!.result as StoredEvaluation), id: r.data!.id, created_at: r.data!.created_at, rubric_version_id: r.data!.rubric_version_id };
}

export const PAGE_SIZE = 25;

/** Organization-wide candidate search with filters and pagination (RLS-scoped). */
export async function searchCandidates(db: DB, orgId: string, f: { q?: string; status?: string; vacancyId?: string; page?: number }) {
  const page = Math.max(0, Math.min(1000, f.page ?? 0));
  let ids: string[] | null = null;
  if (f.status || f.vacancyId) {
    let a = db.from("applications").select("candidate_id").eq("organization_id", orgId).limit(5000);
    if (f.status) a = a.eq("status", f.status);
    if (f.vacancyId) a = a.eq("vacancy_id", f.vacancyId);
    const r = await a;
    if (r.error) fail("applications", r.error);
    ids = [...new Set((r.data ?? []).map((x) => x.candidate_id as string))];
    if (!ids.length) return { rows: [], total: 0, page };
  }
  let c = db.from("candidates").select("id, full_name, email, created_at, corrected_at", { count: "exact" }).eq("organization_id", orgId);
  // Strip PostgREST filter syntax characters so the search term can only ever be a search term.
  const q = (f.q ?? "").replace(/[,()%*\\:."']/g, " ").trim().slice(0, 60);
  if (q) c = c.or(`full_name.ilike.*${q}*,email_norm.ilike.*${q.toLowerCase()}*`);
  if (ids) c = c.in("id", ids);
  const res = await c.order("created_at", { ascending: false }).range(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE - 1);
  if (res.error) fail("candidates", res.error);
  const list = res.data ?? [];
  const apps = list.length ? await db.from("applications").select("id, candidate_id, vacancy_id, status").in("candidate_id", list.map((x) => x.id)) : { data: [], error: null };
  if (apps.error) fail("applications", apps.error);
  const vacs = apps.data?.length ? await db.from("vacancies").select("id, title").in("id", [...new Set(apps.data.map((a) => a.vacancy_id))]) : { data: [], error: null };
  if (vacs.error) fail("vacancies", vacs.error);
  const title = new Map((vacs.data ?? []).map((v) => [v.id, v.title as string]));
  return {
    page, total: res.count ?? 0,
    rows: list.map((c) => ({ ...c, applications: (apps.data ?? []).filter((a) => a.candidate_id === c.id).map((a) => ({ id: a.id as string, vacancyId: a.vacancy_id as string, vacancy: title.get(a.vacancy_id) ?? "", status: a.status as string })) })),
  };
}

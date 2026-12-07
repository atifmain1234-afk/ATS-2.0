import "server-only";
import { notFound } from "next/navigation";
import type { createClient } from "@/lib/supabase/server";
import type { PotentialLevel, Rubric } from "@/lib/types";
import type { StoredEvaluation } from "./service";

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
    db.from("evaluations").select("id, application_id, rubric_version_id, awarded, assessable, normalised, coverage, created_at, potential:result->>potential, confidence:result->>confidence")
      .eq("vacancy_id", vacancyId).order("created_at", { ascending: false }).limit(5000),
    db.from("candidate_documents").select("id, status").in("id", list.map((a) => a.document_id).filter(Boolean)),
  ]);
  for (const r of [cands, evals, docs]) if (r.error) fail("ranking", r.error);
  const name = new Map((cands.data ?? []).map((c) => [c.id, c]));
  const docStatus = new Map((docs.data ?? []).map((d) => [d.id, d.status as string]));
  const latest = new Map<string, EvalSummary>();
  const anyEval = new Set<string>();
  for (const e of (evals.data ?? []) as unknown as (EvalSummary & { confidence: string })[]) {
    anyEval.add(e.application_id);
    if (e.rubric_version_id === rubricVersionId && !latest.has(e.application_id)) {
      latest.set(e.application_id, { ...e, awarded: Number(e.awarded), normalised: e.normalised === null ? null : Number(e.normalised), confidence: Number(e.confidence) });
    }
  }
  const rows = list.map((a): RankingRow => ({
    applicationId: a.id, candidateId: a.candidate_id, name: name.get(a.candidate_id)?.full_name ?? "Unknown", email: name.get(a.candidate_id)?.email ?? null,
    status: a.status, current: latest.get(a.id) ?? null, olderVersionOnly: !latest.has(a.id) && anyEval.has(a.id),
    documentStatus: a.document_id ? docStatus.get(a.document_id) ?? null : null,
  }));
  // Ranked by normalised score; candidates with nothing assessable come last (not ranked as zero).
  return rows.sort((x, y) => (y.current?.normalised ?? -1) - (x.current?.normalised ?? -1) || x.name.localeCompare(y.name));
}

export async function loadEvaluation(db: DB, id: string): Promise<StoredEvaluation & { id: string; created_at: string; rubric_version_id: string }> {
  const r = await db.from("evaluations").select("id, created_at, rubric_version_id, result").eq("id", id).single();
  if (r.error) fail("evaluation", r.error);
  return { ...(r.data!.result as StoredEvaluation), id: r.data!.id, created_at: r.data!.created_at, rubric_version_id: r.data!.rubric_version_id };
}

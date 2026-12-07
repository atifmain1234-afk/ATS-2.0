import { createHmac, randomUUID } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { as } from "./harness";

type Item = { id: string; max: number; assess: string };
export const signingKeyOf = async (db: PGlite) =>
  (await db.query<{ value: string }>("select value from private.app_secrets where name = 'evaluation_signing_key'")).rows[0].value;

/**
 * Builds a structurally valid result for the application's CURRENT rubric (auto criteria not available, human
 * criteria = latest reviewer score or pending), lets a test tamper with it, signs it and records it as `who`.
 */
export async function signedEval(db: PGlite, who: { id: string }, app: string, o: {
  rubricVersionId?: string; mutate?: (r: Record<string, unknown>) => void; key?: string; actor?: string; issuedAt?: number; nonce?: string;
  tamperPayload?: (p: string) => string;
} = {}) {
  const cur = (await db.query<{ rv: string; rubric: { items: Item[] } }>(
    "select v.current_rubric_version_id rv, r.rubric from public.applications a join public.vacancies v on v.id = a.vacancy_id join public.rubric_versions r on r.id = v.current_rubric_version_id where a.id = $1", [app])).rows[0];
  const rv = o.rubricVersionId ?? cur.rv;
  const criteria = [];
  let awarded = 0, assessable = 0;
  for (const it of cur.rubric.items) {
    const h = it.assess === "human"
      ? (await db.query<{ points: string }>("select points from public.criterion_assessments where application_id = $1 and rubric_version_id = $2 and criterion_id = $3 order by assessed_at desc, id desc limit 1", [app, rv, it.id])).rows[0]
      : undefined;
    if (h) { const p = Math.min(it.max, Math.round(Number(h.points) * 10) / 10); awarded += p; assessable += it.max; criteria.push({ id: it.id, max: it.max, assess: it.assess, status: "scored", points: p }); }
    else criteria.push({ id: it.id, max: it.max, assess: it.assess, status: it.assess === "human" ? "pending" : "not_available", points: null });
  }
  const result: Record<string, unknown> = { criteria, awarded, assessable, coverage: assessable, normalised: assessable ? Math.round((awarded / assessable) * 1000) / 10 : null };
  o.mutate?.(result);
  let payload = JSON.stringify({ v: 1, kind: "evaluation", actor: o.actor ?? who.id, issued_at: o.issuedAt ?? Date.now(), nonce: o.nonce ?? randomUUID(),
    application_id: app, rubric_version_id: rv, engine_version: "test", inputs_hash: "a".repeat(64), result });
  const sig = createHmac("sha256", o.key ?? (await signingKeyOf(db))).update(payload, "utf8").digest("hex");
  if (o.tamperPayload) payload = o.tamperPayload(payload);
  return as<{ id: string }>(db, who, "select public.record_evaluation($1, $2) as id", [payload, sig]);
}

/** Signs any payload kind and calls the matching record_* function as `who`. */
export async function signedRecord(db: PGlite, who: { id: string }, fn: "record_verification" | "record_ai_insight", kind: string, body: Record<string, unknown>, o: { key?: string; actor?: string } = {}) {
  const payload = JSON.stringify({ v: 1, kind, actor: o.actor ?? who.id, issued_at: Date.now(), nonce: randomUUID(), ...body });
  const sig = createHmac("sha256", o.key ?? (await signingKeyOf(db))).update(payload, "utf8").digest("hex");
  return as<{ id: string }>(db, who, `select public.${fn}($1, $2) as id`, [payload, sig]);
}

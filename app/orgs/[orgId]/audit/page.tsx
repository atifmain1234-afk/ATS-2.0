import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { membershipRole } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Audit history · ATS 2.0" };

const LABEL: Record<string, string> = {
  vacancies: "Vacancy", rubric_versions: "Rubric version", candidates: "Candidate", candidate_documents: "Resume document", applications: "Application",
  evaluations: "Evaluation", criterion_assessments: "Reviewer score", hiring_decisions: "Hiring decision", repository_verifications: "Repository verification",
  ai_insights: "AI notes", organization_members: "Membership", organization_invites: "Invitation",
};

export default async function Audit({ params, searchParams }: { params: Promise<{ orgId: string }>; searchParams: Promise<{ before?: string }> }) {
  const { orgId } = await params;
  if (!can(await membershipRole(orgId), "audit.view")) notFound();
  const before = parseInt((await searchParams).before ?? "", 10);
  const supabase = await createClient();
  let q = supabase.from("audit_events").select("id, actor, action, entity, entity_id, detail, at").eq("organization_id", orgId).order("id", { ascending: false }).limit(50);
  if (Number.isFinite(before)) q = q.lt("id", before);
  const [ev, members] = await Promise.all([q, supabase.from("organization_members").select("user_id, email").eq("organization_id", orgId)]);
  if (ev.error || members.error) throw new Error(`Could not load audit history: ${(ev.error ?? members.error)!.message}`);
  const who = new Map((members.data ?? []).map((m) => [m.user_id, m.email as string | null]));
  const rows = ev.data ?? [];
  return (
    <section className="panel p-5" aria-labelledby="audit">
      <h2 id="audit" className="text-sm font-semibold text-white">Audit history</h2>
      <p className="mt-1 text-xs text-neutral-500">Recorded by the database for every change, including direct API calls. Owners and admins only. Entries hold identifiers and states, not candidate personal data.</p>
      <ul className="mt-3 divide-y divide-ink-800 text-sm">
        {rows.map((e) => (
          <li key={e.id} className="flex flex-wrap gap-3 py-2">
            <span className="w-44 shrink-0 text-xs text-neutral-500">{new Date(e.at).toLocaleString()}</span>
            <span className="text-neutral-200">{LABEL[e.entity] ?? e.entity} · {e.action}</span>
            <span className="flex-1 truncate font-mono text-[11px] text-neutral-500">{Object.entries(e.detail as Record<string, unknown>).filter(([, v]) => v !== null && v !== undefined).map(([k, v]) => `${k}=${Array.isArray(v) ? v.join("|") : String(v)}`).join(" ")}</span>
            <span className="text-xs text-neutral-400">{e.actor ? who.get(e.actor) ?? "Former member" : "System"}</span>
          </li>
        ))}
        {rows.length === 0 && <li className="py-3 text-neutral-500">No events{Number.isFinite(before) ? " before this point" : " yet"}.</li>}
      </ul>
      {rows.length === 50 && <Link className="btn mt-4" href={`?before=${rows[rows.length - 1].id}`}>Older</Link>}
    </section>
  );
}

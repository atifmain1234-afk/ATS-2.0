import { NextResponse } from "next/server";
import { authorize, AuthzError, UUID_RE } from "@/lib/auth/session";
import { loadRanking } from "@/lib/recruitment/queries";
import { STATUS_LABEL } from "@/lib/recruitment/labels";
import { toCsv } from "@/lib/recruitment/export";
import { isRankable } from "@/lib/engine/compare";

export const dynamic = "force-dynamic";

/** Vacancy report export (CSV or JSON). Export rights are checked on the server; every export is logged. */
export async function GET(req: Request, { params }: { params: Promise<{ orgId: string; vacancyId: string }> }) {
  const { orgId, vacancyId } = await params;
  const format = new URL(req.url).searchParams.get("format") === "json" ? "json" : "csv";
  const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
  if (!UUID_RE.test(orgId) || !UUID_RE.test(vacancyId)) return new NextResponse("Not found", { status: 404, headers });
  try {
    const { supabase } = await authorize(orgId, "reports.export");
    const vac = await supabase.from("vacancies").select("title, current_rubric_version_id").eq("id", vacancyId).eq("organization_id", orgId).maybeSingle();
    if (vac.error) throw vac.error;
    if (!vac.data) return new NextResponse("Not found", { status: 404, headers });
    const rows = await loadRanking(supabase, vacancyId, vac.data.current_rubric_version_id);
    const decisions = await supabase.from("hiring_decisions").select("application_id, decision, reason, decided_by_email, decided_at")
      .in("application_id", rows.map((r) => r.applicationId).concat(["00000000-0000-4000-8000-000000000000"])).order("decided_at", { ascending: false });
    if (decisions.error) throw decisions.error;
    const last = new Map<string, { reason: string; decided_by_email: string | null; decided_at: string }>();
    for (const d of decisions.data ?? []) if (!last.has(d.application_id)) last.set(d.application_id, d);
    const { error: logErr } = await supabase.rpc("log_export", { p_org: orgId, p_vacancy: vacancyId, p_format: format });
    if (logErr) throw logErr;
    let rank = 0;
    const out = rows.map((r) => ({
      rank: isRankable(r.current) ? ++rank : "", candidate: r.name, email: r.email ?? "", status: STATUS_LABEL[r.status] ?? r.status,
      score: r.current?.normalised ?? "", coverage_pct: r.current?.coverage ?? "", awarded: r.current?.awarded ?? "", assessable: r.current?.assessable ?? "",
      readiness: r.current?.potential ?? "", ranked: isRankable(r.current) ? "yes" : "no (insufficient coverage or not evaluated)",
      last_decision_reason: last.get(r.applicationId)?.reason ?? "", decided_by: last.get(r.applicationId)?.decided_by_email ?? "", decided_at: last.get(r.applicationId)?.decided_at ?? "",
    }));
    const name = `${vac.data.title.replace(/[^A-Za-z0-9 _-]+/g, "").trim().replace(/\s+/g, "-").slice(0, 60) || "vacancy"}-report.${format}`;
    if (format === "json") return NextResponse.json({ vacancy: vac.data.title, exported_at: new Date().toISOString(), note: "Scores inform human decisions; coverage shows how much of the rubric was assessed.", rows: out }, { headers: { ...headers, "Content-Disposition": `attachment; filename="${name}"` } });
    return new NextResponse(toCsv(out, Object.keys(out[0] ?? { rank: "" })), { headers: { ...headers, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${name}"` } });
  } catch (e) {
    if (e instanceof AuthzError) return new NextResponse("Not found", { status: 404, headers });
    console.error("[export]", (e as Error).message);
    return new NextResponse("Something went wrong", { status: 500, headers });
  }
}

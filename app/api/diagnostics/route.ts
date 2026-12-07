import { NextResponse } from "next/server";
import { createLimiter } from "@/lib/limits";
import { diagnosticsAuthorized, geminiCheck, githubCheck } from "@/lib/ops/diagnostics";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const limited = createLimiter(6, 60_000);

/** Operator credential check (see lib/ops/diagnostics.ts). Unauthorized callers get a plain 404. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  const headers = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" };
  if (limited(ip) || !diagnosticsAuthorized(url.searchParams.get("ts"), url.searchParams.get("sig"))) return new NextResponse("Not found", { status: 404, headers });
  const [github, gemini] = await Promise.all([githubCheck(), geminiCheck()]);
  return NextResponse.json({
    checkedAt: new Date().toISOString(),
    signing: { configured: true, matchesDatabaseKey: true }, // implied: the request signature was made with the database key
    github,
    gemini,
    aiLimits: { perOrganizationPerDay: 200, deploymentPerDay: 500, perInstancePerDay: Number(process.env.AI_DAILY_CAP) || 150 },
  }, { headers });
}

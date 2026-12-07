import { NextResponse } from "next/server";
import { extractClaimsSmart, aiEnabled } from "@/lib/ai";
import { createLimiter } from "@/lib/limits";
import { guardLiveApi, parseBody } from "@/lib/auth/api";

export const runtime = "nodejs";
const limited = createLimiter(20, 60_000);

export async function POST(req: Request) {
  const g = await guardLiveApi(req);
  if (!g.ok) return g.res;
  if (limited(g.key)) return NextResponse.json({ error: "Too many requests. Wait a minute and retry." }, { status: 429 });
  const raw = await parseBody(req, 64_000);
  if (!raw.ok) return raw.res;
  const body = (raw.json ?? {}) as { resumeText?: unknown };
  if (typeof body.resumeText !== "string" || !body.resumeText.trim()) return NextResponse.json({ error: "resumeText is required." }, { status: 400 });
  const r = await extractClaimsSmart(body.resumeText.slice(0, 30_000));
  return NextResponse.json({ ...r, aiConfigured: aiEnabled() });
}

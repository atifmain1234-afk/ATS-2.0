import { NextResponse } from "next/server";
import { z } from "zod";
import { snapshotRepo, RepoError, parseRepoUrl } from "@/lib/github";
import { analyze } from "@/lib/verify";
import { questionsSmart } from "@/lib/ai";
import { createLimiter } from "@/lib/limits";
import { guardLiveApi, parseBody } from "@/lib/auth/api";

export const runtime = "nodejs";
export const maxDuration = 30;
const limited = createLimiter(12, 60_000);

const Body = z.object({
  repoUrl: z.string().max(200),
  claims: z.array(z.string().min(5).max(260)).min(1).max(10),
});

/** One repository per request, by design: keeps each call inside serverless limits. */
export async function POST(req: Request) {
  const g = await guardLiveApi(req);
  if (!g.ok) return g.res;
  if (limited(g.key)) return NextResponse.json({ error: "Too many requests. Wait a minute and retry." }, { status: 429 });

  const body = await parseBody(req, 16_000);
  if (!body.ok) return body.res;
  const parsed = Body.safeParse(body.json);
  if (!parsed.success) return NextResponse.json({ error: "Provide one repoUrl and 1-10 claims." }, { status: 400 });
  const { repoUrl, claims } = parsed.data;
  const target = parseRepoUrl(repoUrl);
  if (!target) return NextResponse.json({ error: "Only https://github.com/<owner>/<repo> URLs are accepted." }, { status: 400 });
  const canonical = `https://github.com/${target.owner}/${target.repo}`;

  try {
    const snap = await snapshotRepo(canonical);
    const base = analyze(claims, [snap]);
    const q = await questionsSmart(base.questions, snap.tree, base.claims);
    return NextResponse.json({
      ...base,
      questions: q.questions,
      run: {
        repoUrl: canonical, at: new Date().toISOString(), filesInTree: snap.tree.length, filesInspected: snap.filesInspected,
        commits: snap.commits, truncated: snap.truncated, ai: q.source,
      },
    });
  } catch (e) {
    const err = e as RepoError;
    const status = err.code === "not_found" ? 404 : err.code === "rate_limited" ? 429 : err.code === "invalid" ? 400 : 502;
    return NextResponse.json({ error: err.message || "Repository analysis failed.", code: err.code ?? "failed" }, { status });
  }
}

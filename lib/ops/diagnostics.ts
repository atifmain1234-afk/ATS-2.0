import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { geminiModel } from "@/lib/ai";

/**
 * Low-cost credential checks for operators. Access needs a 5-minute HMAC of "ats-diagnostics:<ts>" made with
 * EVALUATION_SIGNING_KEY; operators compute it in the database (which holds the same key), so a successful call
 * also proves the server and database keys match. Responses carry statuses only, never secret values.
 */
export function diagnosticsAuthorized(ts: string | null, sig: string | null, now = Date.now()): boolean {
  const key = process.env.EVALUATION_SIGNING_KEY?.trim();
  if (!key || key.length < 32 || !ts || !sig || !/^\d{13}$/.test(ts) || !/^[0-9a-f]{64}$/.test(sig)) return false;
  if (Math.abs(now - Number(ts)) > 5 * 60_000) return false;
  const want = Buffer.from(createHmac("sha256", key).update(`ats-diagnostics:${ts}`, "utf8").digest("hex"));
  return timingSafeEqual(want, Buffer.from(sig));
}

/** Strips anything that looks like a credential from provider messages. */
export const sanitize = (s: unknown) => String(s ?? "").replace(/(AIza[0-9A-Za-z_-]{20,}|gh[pousr]_[0-9A-Za-z]{20,}|github_pat_[0-9A-Za-z_]{20,}|key=[^&\s]+)/g, "[redacted]").slice(0, 200);

async function timed(url: string, init: RequestInit = {}) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 10_000);
  const started = Date.now();
  try {
    const res = await fetch(url, { ...init, signal: ctl.signal, cache: "no-store", redirect: "error" });
    return { res, ms: Date.now() - started };
  } finally { clearTimeout(t); }
}

export async function githubCheck() {
  const token = process.env.GITHUB_TOKEN?.trim();
  const headers: Record<string, string> = { "User-Agent": "ats-2-0-diagnostics", Accept: "application/vnd.github+json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  try {
    const rl = await timed("https://api.github.com/rate_limit", { headers });
    const rlJson = rl.res.ok ? ((await rl.res.json()) as { resources?: { core?: { limit: number; remaining: number; reset: number } } }) : null;
    const scopes = rl.res.headers.get("x-oauth-scopes");
    const repo = await timed("https://api.github.com/repos/octocat/Hello-World", { headers });
    const repoJson = repo.res.ok ? ((await repo.res.json()) as { default_branch?: string; private?: boolean }) : null;
    const commits = await timed(`https://api.github.com/repos/octocat/Hello-World/commits?per_page=1&sha=${encodeURIComponent(repoJson?.default_branch ?? "master")}`, { headers });
    const commitJson = commits.res.ok ? ((await commits.res.json()) as { sha?: string }[]) : null;
    const core = rlJson?.resources?.core;
    return {
      tokenConfigured: !!token,
      authentication: !token ? "not configured (unauthenticated requests)" : rl.res.status === 401 ? "invalid token" : core && core.limit > 60 ? "authenticated" : "token not accepted",
      rateLimit: core ? { limit: core.limit, remaining: core.remaining, resetsAt: new Date(core.reset * 1000).toISOString() } : { status: rl.res.status },
      tokenType: !token ? null : scopes !== null ? "classic" : "fine-grained",
      // Classic tokens list their scopes; the app needs none (public read only). Fine-grained permissions are not exposed by the API.
      classicScopes: scopes === null ? null : scopes.split(",").map((s) => s.trim()).filter(Boolean),
      writeScopesPresent: scopes === null ? null : /(^|,\s*)(repo|public_repo|write:|admin:|delete_repo|workflow)/.test(scopes),
      publicRepository: { status: repo.res.status, metadata: !!repoJson?.default_branch && repoJson.private === false },
      commitRetrieval: { status: commits.res.status, pinnedSha: /^[0-9a-f]{40}$/.test(commitJson?.[0]?.sha ?? "") },
      appUsesOnlyGetRequests: true,
    };
  } catch (e) {
    return { tokenConfigured: !!token, error: sanitize((e as Error).message) };
  }
}

export async function geminiCheck() {
  const key = process.env.GEMINI_API_KEY?.trim();
  const model = geminiModel();
  if (!key) return { keyConfigured: false, model };
  const headers = { "Content-Type": "application/json", "x-goog-api-key": key };
  const err = async (r: Response) => {
    const j = (await r.json().catch(() => null)) as { error?: { status?: string; message?: string } } | null;
    return { httpStatus: r.status, status: j?.error?.status ?? null, message: sanitize(j?.error?.message) };
  };
  try {
    const info = await timed(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}`, { headers });
    const infoJson = info.res.ok ? ((await info.res.json()) as { supportedGenerationMethods?: string[]; inputTokenLimit?: number; outputTokenLimit?: number }) : null;
    const modelInfo = info.res.ok
      ? { available: true, generateContent: !!infoJson?.supportedGenerationMethods?.includes("generateContent"), inputTokenLimit: infoJson?.inputTokenLimit ?? null }
      : { available: false, ...(await err(info.res)) };
    const gen = await timed(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: "POST", headers,
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: 'Reply with this JSON exactly: {"ok": true, "word": "ready"}' }] }],
        generationConfig: { responseMimeType: "application/json", temperature: 0, maxOutputTokens: 32 },
      }),
    });
    let generation: Record<string, unknown>;
    if (gen.res.ok) {
      const j = (await gen.res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[]; usageMetadata?: { totalTokenCount?: number } };
      const text = j.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
      let parsed = false;
      try { parsed = z.object({ ok: z.literal(true), word: z.string() }).safeParse(JSON.parse(text)).success; } catch { parsed = false; }
      generation = { status: 200, schemaValid: parsed, latencyMs: gen.ms, tokens: j.usageMetadata?.totalTokenCount ?? null };
    } else generation = { ...(await err(gen.res)), latencyMs: gen.ms };
    return { keyConfigured: true, model, modelInfo, generation };
  } catch (e) {
    return { keyConfigured: true, model, error: sanitize((e as Error).message) };
  }
}

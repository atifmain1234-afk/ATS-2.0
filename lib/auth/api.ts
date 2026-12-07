import "server-only";
import { NextResponse } from "next/server";
import { authConfigured } from "@/lib/supabase/env";
import { createClient } from "@/lib/supabase/server";

export type Guard = { ok: true; key: string; userId: string | null } | { ok: false; res: NextResponse };

function clientIp(req: Request): string {
  // On Vercel these headers are set by the platform. Elsewhere they are only a best-effort key.
  return req.headers.get("x-real-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "anon";
}

/**
 * Live analysis spends the server's GitHub and Gemini quota, so it requires a signed-in user whenever
 * Supabase is configured. A deployment without Supabase (demo-only) keeps the routes open, IP rate-limited.
 */
export async function guardLiveApi(req: Request): Promise<Guard> {
  if (!authConfigured()) return { ok: true, key: `ip:${clientIp(req)}`, userId: null };
  try {
    const supabase = await createClient();
    const { data, error } = await supabase.auth.getClaims();
    if (!error && data?.claims?.sub) return { ok: true, key: `user:${data.claims.sub}`, userId: data.claims.sub };
  } catch (e) {
    console.error("[guardLiveApi]", (e as Error).message);
  }
  return { ok: false, res: NextResponse.json({ error: "Sign in to run live analysis. The sample batch works without an account." }, { status: 401 }) };
}

export class BodyTooLarge extends Error {}

/** Reads a JSON body without ever buffering more than `maxBytes`. */
export async function readJsonLimited(req: Request, maxBytes: number): Promise<unknown> {
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (declared > maxBytes) throw new BodyTooLarge();
  if (!req.body) return JSON.parse("");
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new BodyTooLarge();
    }
    chunks.push(value);
  }
  const buf = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) { buf.set(c, off); off += c.byteLength; }
  return JSON.parse(new TextDecoder().decode(buf));
}

export async function parseBody(req: Request, maxBytes: number): Promise<{ ok: true; json: unknown } | { ok: false; res: NextResponse }> {
  try {
    return { ok: true, json: await readJsonLimited(req, maxBytes) };
  } catch (e) {
    if (e instanceof BodyTooLarge) return { ok: false, res: NextResponse.json({ error: "Request body is too large." }, { status: 413 }) };
    return { ok: false, res: NextResponse.json({ error: "Invalid JSON." }, { status: 400 }) };
  }
}

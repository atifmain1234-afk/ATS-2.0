import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const getClaims = vi.fn();
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ auth: { getClaims } }) }));

import { POST as verify } from "@/app/api/verify/route";
import { POST as extract } from "@/app/api/extract/route";

const VALID = { repoUrl: "https://github.com/o/r", claims: ["Built a REST API with Express"] };
const post = (body: unknown, headers: Record<string, string> = {}) =>
  new Request("http://localhost/api/verify", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });

let fetchSpy: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchSpy = vi.fn(async () => new Response("", { status: 404 }));
  vi.stubGlobal("fetch", fetchSpy);
  getClaims.mockReset();
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("live-analysis API when organization accounts are enabled", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_x");
  });

  it("rejects signed-out callers with 401 and never contacts GitHub", async () => {
    getClaims.mockResolvedValue({ data: null, error: { message: "no session" } });
    const r = await verify(post(VALID, { "x-forwarded-for": "1.2.3.4" }));
    expect(r.status).toBe(401);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect((await extract(post({ resumeText: "Built things" }))).status).toBe(401);
  });
  it("fails closed when the auth service errors", async () => {
    getClaims.mockRejectedValue(new Error("network down"));
    expect((await verify(post(VALID))).status).toBe(401);
  });
  it("rejects an oversized body by Content-Length without reading it", async () => {
    getClaims.mockResolvedValue({ data: { claims: { sub: "u1" } }, error: null });
    expect((await verify(post(VALID, { "content-length": "999999" }))).status).toBe(413);
  });
  it("rejects an oversized streamed body even without Content-Length", async () => {
    getClaims.mockResolvedValue({ data: { claims: { sub: "u2" } }, error: null });
    const big = new TextEncoder().encode(JSON.stringify({ ...VALID, pad: "x".repeat(40_000) }));
    const stream = new ReadableStream({ start(c) { for (let i = 0; i < big.length; i += 4096) c.enqueue(big.slice(i, i + 4096)); c.close(); } });
    const req = new Request("http://localhost/api/verify", { method: "POST", body: stream, duplex: "half" } as RequestInit);
    expect((await verify(req)).status).toBe(413);
  });
  it("rejects invalid JSON and non-GitHub URLs from signed-in users", async () => {
    getClaims.mockResolvedValue({ data: { claims: { sub: "u3" } }, error: null });
    expect((await verify(post("{not json"))).status).toBe(400);
    expect((await verify(post({ ...VALID, repoUrl: "https://169.254.169.254/a/b" }))).status).toBe(400);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
  it("lets a signed-in user through to analysis (GitHub 404 is reported honestly)", async () => {
    getClaims.mockResolvedValue({ data: { claims: { sub: "u4" } }, error: null });
    const r = await verify(post(VALID));
    expect(r.status).toBe(404);
    expect(fetchSpy).toHaveBeenCalled();
  });
});

describe("live-analysis API in demo-only deployments (no Supabase configured)", () => {
  it("stays usable without sign-in, still validating input", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "");
    expect((await verify(post({ ...VALID, repoUrl: "http://evil" }))).status).toBe(400);
    expect(getClaims).not.toHaveBeenCalled();
  });
});

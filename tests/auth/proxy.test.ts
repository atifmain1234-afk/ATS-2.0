import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

const getClaims = vi.fn();
vi.mock("@supabase/ssr", () => ({ createServerClient: () => ({ auth: { getClaims } }) }));
import { updateSession } from "@/lib/supabase/proxy";

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_x");
  getClaims.mockReset();
});
afterEach(() => vi.unstubAllEnvs());

describe("proxy route protection", () => {
  it("redirects signed-out users from organization pages to login, keeping a safe next path", async () => {
    getClaims.mockResolvedValue({ data: null, error: { message: "none" } });
    const r = await updateSession(new NextRequest("http://localhost/orgs/abc?tab=members"));
    expect(r.status).toBe(307);
    const loc = new URL(r.headers.get("location")!);
    expect(loc.pathname).toBe("/login");
    expect(loc.searchParams.get("next")).toBe("/orgs/abc?tab=members");
  });
  it("protects invite links too", async () => {
    getClaims.mockResolvedValue({ data: null, error: null });
    expect((await updateSession(new NextRequest("http://localhost/invite/tok"))).status).toBe(307);
  });
  it("fails closed when the auth check throws", async () => {
    getClaims.mockRejectedValue(new Error("down"));
    expect((await updateSession(new NextRequest("http://localhost/orgs"))).status).toBe(307);
  });
  it("lets signed-in users through", async () => {
    getClaims.mockResolvedValue({ data: { claims: { sub: "u1" } }, error: null });
    expect((await updateSession(new NextRequest("http://localhost/orgs"))).status).toBe(200);
  });
  it("never blocks the public demo", async () => {
    getClaims.mockResolvedValue({ data: null, error: null });
    expect((await updateSession(new NextRequest("http://localhost/"))).status).toBe(200);
  });
  it("passes everything through when Supabase is not configured (pages then show setup instructions)", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    expect((await updateSession(new NextRequest("http://localhost/orgs"))).status).toBe(200);
    expect(getClaims).not.toHaveBeenCalled();
  });
});

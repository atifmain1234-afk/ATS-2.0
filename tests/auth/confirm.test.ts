import { describe, it, expect, vi, beforeEach } from "vitest";
import { afterExchange, afterVerify, decideConfirm, linkErrorPath } from "@/lib/auth/confirm";

const qs = (s: string) => new URLSearchParams(s);

describe("email link decisions (ATS-018)", () => {
  it("token_hash links go to a confirmation page first, so mail scanners cannot consume the token", () => {
    expect(decideConfirm(qs("token_hash=abc123def&type=email&next=/orgs"))).toEqual({ kind: "interstitial", tokenHash: "abc123def", type: "email", next: "/orgs" });
  });
  it("recovery token_hash links default to the reset page", () => {
    const d = decideConfirm(qs("token_hash=abc123def&type=recovery"));
    expect(d).toMatchObject({ kind: "interstitial", type: "recovery", next: "/reset-password" });
  });
  it("cross-device: a failed code exchange still tells the person their email is confirmed", () => {
    const d = decideConfirm(qs("code=0b5d7f1c-aaaa&next=/orgs"));
    expect(d.kind).toBe("exchange");
    expect(afterExchange(false, d as { next: string; flow: "signup" })).toBe("/login?notice=confirmed");
  });
  it("same device: a successful exchange continues to the requested page", () => {
    const d = decideConfirm(qs("code=0b5d7f1c-aaaa&next=/orgs/123")) as { next: string; flow: "signup" };
    expect(afterExchange(true, d)).toBe("/orgs/123");
  });
  it("recovery on another device asks for a link on the same device", () => {
    const d = decideConfirm(qs("code=0b5d7f1c-aaaa&flow=recovery")) as { next: string; flow: "recovery" };
    expect(afterExchange(false, d)).toBe("/forgot-password?e=other_device");
  });
  it("used or expired links get an accurate message, not 'invalid'", () => {
    expect(decideConfirm(qs("error=access_denied&error_code=otp_expired"))).toEqual({ kind: "link_error", flow: "signup" });
    expect(linkErrorPath("signup")).toBe("/login?notice=link_used");
    expect(linkErrorPath("recovery")).toBe("/forgot-password?e=expired");
  });
  it("rejects unknown types, malformed tokens and open redirects", () => {
    expect(decideConfirm(qs("token_hash=abc123def&type=evil")).kind).toBe("link_error");
    expect(decideConfirm(qs("token_hash=<script>&type=email")).kind).toBe("link_error");
    expect((decideConfirm(qs("token_hash=abc123def&type=email&next=//evil.com")) as { next: string }).next).toBe("/orgs");
    expect((decideConfirm(qs("code=abcdef12&next=https://evil.com")) as { next: string }).next).toBe("/orgs");
  });
  it("after verifying, recovery goes to the reset page and other types to next", () => {
    expect(afterVerify("recovery", "/orgs")).toBe("/reset-password");
    expect(afterVerify("email", "/orgs/1")).toBe("/orgs/1");
  });
});

const exchange = vi.fn();
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ auth: { exchangeCodeForSession: exchange } }) }));

describe("/auth/confirm route", () => {
  beforeEach(() => exchange.mockReset());
  const call = async (q: string) => {
    const { GET } = await import("@/app/auth/confirm/route");
    const { NextRequest } = await import("next/server");
    const res = await GET(new NextRequest(`https://ats.example/auth/confirm?${q}`));
    return { location: new URL(res.headers.get("location")!), referrer: res.headers.get("referrer-policy") };
  };
  it("phone without the PKCE verifier: confirmed, sign in (no 'invalid link')", async () => {
    exchange.mockResolvedValue({ error: { message: "code verifier not found" } });
    const r = await call("code=0b5d7f1c-aaaa&next=%2Forgs");
    expect(r.location.pathname + r.location.search).toBe("/login?notice=confirmed");
    expect(r.referrer).toBe("no-referrer");
  });
  it("same device: session established and redirected", async () => {
    exchange.mockResolvedValue({ error: null });
    const r = await call("code=0b5d7f1c-aaaa&next=%2Forgs");
    expect(r.location.pathname).toBe("/orgs");
  });
  it("token_hash link never calls Supabase on GET", async () => {
    const r = await call("token_hash=abc123def&type=signup&next=%2Forgs");
    expect(r.location.pathname).toBe("/auth/verify");
    expect(r.location.searchParams.get("token_hash")).toBe("abc123def");
    expect(exchange).not.toHaveBeenCalled();
  });
});

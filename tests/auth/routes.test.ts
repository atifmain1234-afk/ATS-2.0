import { describe, it, expect } from "vitest";
import { safeNextPath, isProtectedPath } from "@/lib/auth/routes";
import { newInviteToken, hashInviteToken, isWellFormedToken } from "@/lib/auth/invite-token";

describe("post-login redirect (open-redirect protection)", () => {
  it.each(["/orgs", "/orgs/abc?tab=members", "/invite/xyz"])("keeps same-site path %s", (p) => expect(safeNextPath(p)).toBe(p));
  it.each(["https://evil.com", "//evil.com", "/\\evil.com", "javascript:alert(1)", "evil.com", "", "/%0d%0aSet-Cookie:x", "/\u0000x"])("rejects %s", (p) => {
    const r = safeNextPath(p);
    expect(r === "/orgs" || (r.startsWith("/") && !r.startsWith("//"))).toBe(true);
    expect(r).not.toMatch(/evil|javascript/);
  });
});

describe("protected routes", () => {
  it("protects organization and invite pages, not the public demo or auth pages", () => {
    expect(isProtectedPath("/orgs")).toBe(true);
    expect(isProtectedPath("/orgs/123")).toBe(true);
    expect(isProtectedPath("/invite/tok")).toBe(true);
    for (const p of ["/", "/login", "/signup", "/auth/confirm", "/api/verify", "/orgsx"]) expect(isProtectedPath(p), p).toBe(false);
  });
});

describe("invite tokens", () => {
  it("are 256-bit, URL-safe, and only their hash is derived for storage", () => {
    const { token, hash } = newInviteToken();
    expect(isWellFormedToken(token)).toBe(true);
    expect(token).toHaveLength(43);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hashInviteToken(token)).toBe(hash);
    expect(newInviteToken().token).not.toBe(token);
  });
  it.each(["short", "has space in it and is long enough........", "<script>alert(1)</script>xxxxxxxxxxxxxxxxxxxx"])("rejects malformed token %s", (t) => expect(isWellFormedToken(t)).toBe(false));
});

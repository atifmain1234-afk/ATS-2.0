import { describe, it, expect, afterEach, vi } from "vitest";
import { supabaseEnv } from "@/lib/supabase/env";

afterEach(() => vi.unstubAllEnvs());
const jwt = (role: string) => `e30.${Buffer.from(JSON.stringify({ role })).toString("base64url")}.sig`;

describe("Supabase environment", () => {
  it("is off when variables are missing (demo-only mode)", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "");
    expect(supabaseEnv()).toBeNull();
  });
  it("accepts an https URL with a publishable key", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_123");
    expect(supabaseEnv()).toEqual({ url: "https://abc.supabase.co", key: "sb_publishable_123" });
  });
  it("rejects a non-https remote URL", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://abc.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_123");
    expect(supabaseEnv()).toBeNull();
  });
  it.each([["sb_secret_abc"], [jwt("service_role")]])("refuses to run with a secret key in a public variable (%s)", (k) => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", k);
    expect(() => supabaseEnv()).toThrow(/SECRET|service-role/);
  });
  it("accepts a legacy anon JWT", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", jwt("anon"));
    expect(supabaseEnv()?.key).toBe(jwt("anon"));
  });
});

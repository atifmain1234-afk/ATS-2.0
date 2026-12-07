import { describe, it, expect, afterEach } from "vitest";
import { createHmac } from "node:crypto";
import { diagnosticsAuthorized, sanitize } from "@/lib/ops/diagnostics";

const KEY = "k".repeat(64);
const sign = (ts: string, key = KEY) => createHmac("sha256", key).update(`ats-diagnostics:${ts}`).digest("hex");
afterEach(() => { delete process.env.EVALUATION_SIGNING_KEY; });

describe("diagnostics access", () => {
  it("accepts only a fresh signature made with the signing key", () => {
    process.env.EVALUATION_SIGNING_KEY = KEY;
    const ts = String(Date.now());
    expect(diagnosticsAuthorized(ts, sign(ts))).toBe(true);
    expect(diagnosticsAuthorized(ts, sign(ts, "x".repeat(64)))).toBe(false);
    const old = String(Date.now() - 6 * 60_000);
    expect(diagnosticsAuthorized(old, sign(old))).toBe(false);
    expect(diagnosticsAuthorized(ts, "zz")).toBe(false);
    delete process.env.EVALUATION_SIGNING_KEY;
    expect(diagnosticsAuthorized(ts, sign(ts))).toBe(false);
  });
  it("never echoes credentials from provider errors", () => {
    expect(sanitize("bad key AIzaSyA1234567890abcdefghijklmnop and ghp_abcdefghijklmnopqrstuvwxyz123456")).not.toMatch(/AIza|ghp_/);
  });
});

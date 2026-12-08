import type { EmailOtpType } from "@supabase/supabase-js";
import { safeNextPath } from "@/lib/auth/routes";

/**
 * Email-link handling, kept pure so it can be tested without a browser.
 *
 * Two link formats reach /auth/confirm:
 *  1. token_hash links (recommended template). Verified server-side with verifyOtp, which works on any device.
 *     The link first opens a confirmation page with a button (a POST), because mail scanners such as Gmail's
 *     open every link with GET and would otherwise consume the one-time token before the person clicks.
 *  2. ?code= links (Supabase's default template). Supabase has ALREADY verified the email before redirecting
 *     here; the code can only be exchanged for a session on the device that started sign-up (PKCE). On another
 *     device the exchange fails, but the address is confirmed, so the person is told to sign in, not that the
 *     link is invalid.
 */
export const OTP_TYPES: EmailOtpType[] = ["email", "signup", "invite", "magiclink", "recovery", "email_change"];

export type Flow = "signup" | "recovery";

export type ConfirmDecision =
  | { kind: "interstitial"; tokenHash: string; type: EmailOtpType; next: string }
  | { kind: "exchange"; code: string; next: string; flow: Flow }
  | { kind: "link_error"; flow: Flow };

const TOKEN_RE = /^[A-Za-z0-9_-]{6,200}$/;

export function decideConfirm(p: URLSearchParams): ConfirmDecision {
  const flow: Flow = p.get("flow") === "recovery" || p.get("type") === "recovery" ? "recovery" : "signup";
  const next = safeNextPath(p.get("next"), flow === "recovery" ? "/reset-password" : "/orgs");
  const tokenHash = p.get("token_hash");
  const type = p.get("type") as EmailOtpType | null;
  if (tokenHash && TOKEN_RE.test(tokenHash) && type && OTP_TYPES.includes(type)) return { kind: "interstitial", tokenHash, type, next };
  const code = p.get("code");
  if (code && TOKEN_RE.test(code)) return { kind: "exchange", code, next, flow };
  return { kind: "link_error", flow };
}

/** Where to go after trying to exchange a ?code= link. */
export function afterExchange(ok: boolean, d: { next: string; flow: Flow }): string {
  if (ok) return d.next;
  // Supabase only issues a code after it verified the link, so a failed exchange means "other device".
  return d.flow === "recovery" ? "/forgot-password?e=other_device" : "/login?notice=confirmed";
}

/** Where a link that carried an error (already used, expired, malformed) sends the person. */
export const linkErrorPath = (flow: Flow) => (flow === "recovery" ? "/forgot-password?e=expired" : "/login?notice=link_used");

/** After a successful token_hash verification. */
export const afterVerify = (type: EmailOtpType, next: string) => (type === "recovery" ? "/reset-password" : next);

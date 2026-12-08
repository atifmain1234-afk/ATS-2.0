"use server";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { safeNextPath } from "@/lib/auth/routes";
import { toUserError, type ActionResult } from "@/lib/auth/action-result";
import { OTP_TYPES, afterVerify } from "@/lib/auth/confirm";
import { createLimiter } from "@/lib/limits";
import type { EmailOtpType } from "@supabase/supabase-js";

const Email = z.string().trim().toLowerCase().email("Enter a valid email address.").max(254);
const Password = z.string().min(8, "Use at least 8 characters.").max(72, "Use at most 72 characters.");
// Supabase also rate-limits auth emails; this blunts repeated requests per IP before they reach it.
const emailLimiter = createLimiter(4, 10 * 60_000);

async function clientKey(): Promise<string> {
  const h = await headers();
  return h.get("x-real-ip") ?? h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "anon";
}

const Credentials = z.object({ email: Email, password: Password });

async function siteOrigin(): Promise<string> {
  const fixed = process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "");
  if (fixed) return fixed;
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}

export async function signIn(_: ActionResult, form: FormData): Promise<ActionResult> {
  const parsed = Credentials.safeParse({ email: form.get("email"), password: form.get("password") });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword(parsed.data);
  if (error) {
    if (/email not confirmed/i.test(error.message)) return { error: "Confirm your email address first, using the link we sent you. You can request a new link below." };
    if (/invalid login credentials/i.test(error.message)) return { error: "Email or password is incorrect." };
    return { error: toUserError(error, "signIn") };
  }
  redirect(safeNextPath(form.get("next") as string | null));
}

export async function signUp(_: ActionResult, form: FormData): Promise<ActionResult> {
  const parsed = Credentials.safeParse({ email: form.get("email"), password: form.get("password") });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const next = safeNextPath(form.get("next") as string | null);
  const supabase = await createClient();
  const { data, error } = await supabase.auth.signUp({
    ...parsed.data,
    options: { emailRedirectTo: `${await siteOrigin()}/auth/confirm?next=${encodeURIComponent(next)}` },
  });
  if (error) {
    if (/already registered/i.test(error.message)) return { error: "An account with this email already exists. Sign in instead." };
    if (/rate limit/i.test(error.message)) return { error: "Too many sign-up emails were sent. Wait a little and try again." };
    return { error: toUserError(error, "signUp") };
  }
  if (!data.session) return { message: "Check your inbox and open the confirmation link to finish creating your account." };
  redirect(next);
}

export async function signOut(): Promise<void> {
  const supabase = await createClient();
  const { error } = await supabase.auth.signOut();
  if (error) console.error("[signOut]", error.message);
  redirect("/login?signed_out=1");
}

/** Confirms an emailed token_hash link. Runs on a button press (POST), so mail scanners cannot consume it. */
export async function verifyEmailLink(_: ActionResult, form: FormData): Promise<ActionResult> {
  const tokenHash = String(form.get("token_hash") ?? "");
  const type = String(form.get("type") ?? "") as EmailOtpType;
  if (!/^[A-Za-z0-9_-]{6,200}$/.test(tokenHash) || !OTP_TYPES.includes(type)) return { error: "This link is incomplete. Open it again from the email." };
  const next = safeNextPath(form.get("next") as string | null);
  const supabase = await createClient();
  const { error } = await supabase.auth.verifyOtp({ type, token_hash: tokenHash });
  if (error) {
    console.error("[verifyEmailLink]", error.message);
    return {
      error: type === "recovery"
        ? "This reset link has expired or was already used. Request a new one."
        : "This link has expired or was already used. If you confirmed your email before, sign in. Otherwise request a new link.",
    };
  }
  redirect(afterVerify(type, next));
}

/** Sends a new confirmation email. The reply never reveals whether an account exists. */
export async function resendConfirmation(_: ActionResult, form: FormData): Promise<ActionResult> {
  const email = Email.safeParse(form.get("email"));
  if (!email.success) return { error: email.error.issues[0].message };
  if (emailLimiter(await clientKey())) return { error: "Too many requests. Wait a few minutes and try again." };
  const supabase = await createClient();
  const { error } = await supabase.auth.resend({ type: "signup", email: email.data, options: { emailRedirectTo: `${await siteOrigin()}/auth/confirm?next=%2Forgs` } });
  if (error && /rate limit|security purposes/i.test(error.message)) return { error: "A link was sent recently. Wait a few minutes before requesting another." };
  if (error) console.error("[resendConfirmation]", error.message);
  return { message: "If this address has an unconfirmed account, a new confirmation link is on its way." };
}

/** Starts password recovery. The reply never reveals whether an account exists. */
export async function requestPasswordReset(_: ActionResult, form: FormData): Promise<ActionResult> {
  const email = Email.safeParse(form.get("email"));
  if (!email.success) return { error: email.error.issues[0].message };
  if (emailLimiter(await clientKey())) return { error: "Too many requests. Wait a few minutes and try again." };
  const supabase = await createClient();
  const { error } = await supabase.auth.resetPasswordForEmail(email.data, { redirectTo: `${await siteOrigin()}/auth/confirm?next=%2Freset-password&flow=recovery` });
  if (error && /rate limit|security purposes/i.test(error.message)) return { error: "A reset email was sent recently. Wait a few minutes before requesting another." };
  if (error) console.error("[requestPasswordReset]", error.message);
  return { message: "If an account uses this address, a password reset link is on its way. Open it on this device." };
}

/** Sets a new password for the signed-in user (after opening a recovery link). */
export async function updatePassword(_: ActionResult, form: FormData): Promise<ActionResult> {
  const pw = Password.safeParse(form.get("password"));
  if (!pw.success) return { error: pw.error.issues[0].message };
  if (pw.data !== form.get("confirm")) return { error: "The two passwords do not match." };
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) return { error: "Your reset link has expired. Request a new one." };
  const { error } = await supabase.auth.updateUser({ password: pw.data });
  if (error) return { error: /same/i.test(error.message) ? "Choose a password different from your previous one." : toUserError(error, "updatePassword") };
  redirect("/orgs");
}

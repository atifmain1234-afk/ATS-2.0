"use server";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { safeNextPath } from "@/lib/auth/routes";
import { toUserError, type ActionResult } from "@/lib/auth/action-result";

const Credentials = z.object({
  email: z.string().trim().toLowerCase().email("Enter a valid email address.").max(254),
  password: z.string().min(8, "Use at least 8 characters.").max(72, "Use at most 72 characters."),
});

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
    if (/email not confirmed/i.test(error.message)) return { error: "Confirm your email address first, using the link we sent you." };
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

import Link from "next/link";
import { redirect } from "next/navigation";
import { authConfigured } from "@/lib/supabase/env";
import { currentUser } from "@/lib/auth/session";
import { safeNextPath } from "@/lib/auth/routes";
import { resendConfirmation, signIn } from "@/app/auth-actions";
import ActionForm, { Submit } from "@/components/auth/ActionForm";
import { Field } from "@/components/auth/Field";
import { AuthShell, Notice, SetupNotice } from "@/components/auth/Shell";

// Auth state and configuration are per request; never prerender.
export const dynamic = "force-dynamic";
export const metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  if (!authConfigured()) return <SetupNotice />;
  const sp = await searchParams;
  const next = safeNextPath(sp.next);
  if (await currentUser()) redirect(next);
  const linkProblem = sp.notice === "link_used" || sp.e === "confirm_failed";
  return (
    <AuthShell
      title="Sign in"
      description="For staff of companies and institutions. Candidates never need an account."
      footer={<>New here? <Link className="link" href={`/signup?next=${encodeURIComponent(next)}`}>Create an account</Link></>}
    >
      {sp.signed_out && <Notice>You have been signed out.</Notice>}
      {sp.notice === "confirmed" && <Notice tone="ok">Your email address is confirmed. Sign in to continue.</Notice>}
      {sp.notice === "password_updated" && <Notice tone="ok">Password updated.</Notice>}
      {linkProblem && <Notice tone="warn">That link was already used or has expired. If you confirmed your email before, sign in below. Otherwise request a new link.</Notice>}
      <ActionForm action={signIn}>
        <input type="hidden" name="next" value={next} />
        <Field label="Work email" name="email" type="email" autoComplete="email" required />
        <Field label="Password" name="password" type="password" autoComplete="current-password" required minLength={8} />
        <Submit variant="primary" full>Sign in</Submit>
      </ActionForm>
      <div className="mt-4 flex flex-wrap justify-between gap-2 text-sm">
        <Link className="link" href="/forgot-password">Forgot password?</Link>
      </div>
      <details className="mt-5 border-t border-line pt-4 text-sm" open={linkProblem}>
        <summary className="cursor-pointer font-medium text-fg-2">Didn&apos;t get a confirmation email?</summary>
        <div className="mt-3">
          <ActionForm action={resendConfirmation}>
            <Field label="Email" name="email" type="email" autoComplete="email" required />
            <Submit>Send a new link</Submit>
          </ActionForm>
        </div>
      </details>
    </AuthShell>
  );
}

import Link from "next/link";
import { redirect } from "next/navigation";
import { authConfigured } from "@/lib/supabase/env";
import { currentUser } from "@/lib/auth/session";
import { safeNextPath } from "@/lib/auth/routes";
import { signIn } from "@/app/auth-actions";
import ActionForm, { Submit } from "@/components/auth/ActionForm";
import { Field } from "@/components/auth/Field";
import { AuthShell, SetupNotice } from "@/components/auth/Shell";

// Auth state and configuration are per request; never prerender.
export const dynamic = "force-dynamic";


export const metadata = { title: "Sign in · ATS 2.0" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  if (!authConfigured()) return <SetupNotice />;
  const sp = await searchParams;
  const next = safeNextPath(sp.next);
  if (await currentUser()) redirect(next);
  return (
    <AuthShell title="Sign in to your organization">
      {sp.signed_out && <p className="mb-3 text-sm text-neutral-400">You have been signed out.</p>}
      {sp.e === "confirm_failed" && <p role="alert" className="mb-3 text-sm text-bad">That confirmation link is invalid or has expired. Sign in or sign up again.</p>}
      <ActionForm action={signIn}>
        <input type="hidden" name="next" value={next} />
        <Field label="Work email" name="email" type="email" autoComplete="email" required />
        <Field label="Password" name="password" type="password" autoComplete="current-password" required minLength={8} />
        <Submit variant="primary">Sign in</Submit>
      </ActionForm>
      <p className="mt-5 text-sm text-neutral-400">New here? <Link className="text-white underline" href={`/signup?next=${encodeURIComponent(next)}`}>Create an account</Link></p>
      <p className="mt-2 text-xs text-neutral-500">Accounts are for organization staff. Candidates never sign up.</p>
    </AuthShell>
  );
}

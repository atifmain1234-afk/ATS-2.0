import Link from "next/link";
import { redirect } from "next/navigation";
import { authConfigured } from "@/lib/supabase/env";
import { currentUser } from "@/lib/auth/session";
import { safeNextPath } from "@/lib/auth/routes";
import { signUp } from "@/app/auth-actions";
import ActionForm, { Submit } from "@/components/auth/ActionForm";
import { Field } from "@/components/auth/Field";
import { AuthShell, SetupNotice } from "@/components/auth/Shell";

// Auth state and configuration are per request; never prerender.
export const dynamic = "force-dynamic";
export const metadata = { title: "Create account" };

export default async function SignupPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  if (!authConfigured()) return <SetupNotice />;
  const sp = await searchParams;
  const next = safeNextPath(sp.next);
  if (await currentUser()) redirect(next);
  return (
    <AuthShell
      title="Create a staff account"
      description="You will confirm your email address, then create or join an organization."
      footer={<>Already registered? <Link className="link" href={`/login?next=${encodeURIComponent(next)}`}>Sign in</Link></>}
    >
      <ActionForm action={signUp}>
        <input type="hidden" name="next" value={next} />
        <Field label="Work email" name="email" type="email" autoComplete="email" required />
        <Field label="Password" name="password" type="password" autoComplete="new-password" required minLength={8} maxLength={72} hint="8 to 72 characters." />
        <Submit variant="primary" full>Create account</Submit>
      </ActionForm>
      <p className="mt-4 text-xs text-muted">You can open the confirmation email on any device.</p>
    </AuthShell>
  );
}

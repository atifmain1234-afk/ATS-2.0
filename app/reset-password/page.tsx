import Link from "next/link";
import { updatePassword } from "@/app/auth-actions";
import { authConfigured } from "@/lib/supabase/env";
import { currentUser } from "@/lib/auth/session";
import ActionForm, { Submit } from "@/components/auth/ActionForm";
import { Field } from "@/components/auth/Field";
import { AuthShell, SetupNotice } from "@/components/auth/Shell";

export const dynamic = "force-dynamic";
export const metadata = { title: "Choose a new password" };

export default async function ResetPasswordPage() {
  if (!authConfigured()) return <SetupNotice />;
  if (!(await currentUser())) {
    return (
      <AuthShell title="Your reset link has expired" description="Request a new password reset email.">
        <Link className="btn btn-primary" href="/forgot-password">Request a new link</Link>
      </AuthShell>
    );
  }
  return (
    <AuthShell title="Choose a new password">
      <ActionForm action={updatePassword}>
        <Field label="New password" name="password" type="password" autoComplete="new-password" required minLength={8} maxLength={72} hint="8 to 72 characters." />
        <Field label="Repeat new password" name="confirm" type="password" autoComplete="new-password" required minLength={8} maxLength={72} />
        <Submit variant="primary" full>Save password</Submit>
      </ActionForm>
    </AuthShell>
  );
}

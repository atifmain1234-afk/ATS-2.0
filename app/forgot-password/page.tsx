import Link from "next/link";
import { requestPasswordReset } from "@/app/auth-actions";
import { authConfigured } from "@/lib/supabase/env";
import ActionForm, { Submit } from "@/components/auth/ActionForm";
import { Field } from "@/components/auth/Field";
import { AuthShell, Notice, SetupNotice } from "@/components/auth/Shell";

export const dynamic = "force-dynamic";
export const metadata = { title: "Reset password" };

export default async function ForgotPasswordPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  if (!authConfigured()) return <SetupNotice />;
  const sp = await searchParams;
  return (
    <AuthShell title="Reset your password" description="We will email you a link to choose a new password." footer={<Link className="link" href="/login">Back to sign in</Link>}>
      {sp.e === "other_device" && <Notice tone="warn">Open the reset link on the device where you requested it, or request a new link here.</Notice>}
      {sp.e === "expired" && <Notice tone="warn">That reset link was already used or has expired. Request a new one.</Notice>}
      <ActionForm action={requestPasswordReset}>
        <Field label="Work email" name="email" type="email" autoComplete="email" required />
        <Submit variant="primary" full>Send reset link</Submit>
      </ActionForm>
    </AuthShell>
  );
}

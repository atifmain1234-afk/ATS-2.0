import Link from "next/link";
import type { EmailOtpType } from "@supabase/supabase-js";
import { verifyEmailLink } from "@/app/auth-actions";
import { OTP_TYPES } from "@/lib/auth/confirm";
import { safeNextPath } from "@/lib/auth/routes";
import ActionForm, { Submit } from "@/components/auth/ActionForm";
import { AuthShell } from "@/components/auth/Shell";

export const dynamic = "force-dynamic";
// The token is in this page's URL: never send it to another site.
export const metadata = { title: "Confirm", referrer: "no-referrer" as const, robots: { index: false } };

/** Confirmation step for emailed links: a button press (POST) so mail scanners cannot use the one-time token. */
export default async function VerifyPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const type = (sp.type ?? "") as EmailOtpType;
  const valid = !!sp.token_hash && /^[A-Za-z0-9_-]{6,200}$/.test(sp.token_hash) && OTP_TYPES.includes(type);
  if (!valid) {
    return (
      <AuthShell title="This link is incomplete" description="Open the link again from the email, or request a new one.">
        <Link className="btn" href="/login?notice=link_used">Back to sign in</Link>
      </AuthShell>
    );
  }
  const recovery = type === "recovery";
  return (
    <AuthShell
      title={recovery ? "Reset your password" : "Confirm your email address"}
      description={recovery ? "Continue to choose a new password." : "Continue to confirm this address and sign in on this device."}
    >
      <ActionForm action={verifyEmailLink}>
        <input type="hidden" name="token_hash" value={sp.token_hash} />
        <input type="hidden" name="type" value={type} />
        <input type="hidden" name="next" value={safeNextPath(sp.next)} />
        <Submit variant="primary" full>{recovery ? "Continue" : "Confirm email address"}</Submit>
      </ActionForm>
    </AuthShell>
  );
}

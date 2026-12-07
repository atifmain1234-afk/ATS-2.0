import Link from "next/link";
import { authConfigured } from "@/lib/supabase/env";
import { createClient } from "@/lib/supabase/server";
import { requireUser } from "@/lib/auth/session";
import { isWellFormedToken } from "@/lib/auth/invite-token";
import { ROLE_LABEL, isRole } from "@/lib/auth/permissions";
import { acceptInvite } from "@/app/orgs/actions";
import ActionForm, { Submit } from "@/components/auth/ActionForm";
import { AuthShell, SetupNotice } from "@/components/auth/Shell";

// Auth state and configuration are per request; never prerender.
export const dynamic = "force-dynamic";


export const metadata = { title: "Invitation · ATS 2.0", referrer: "no-referrer" };

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  if (!authConfigured()) return <SetupNotice />;
  const { token } = await params;
  const user = await requireUser(`/invite/${encodeURIComponent(token)}`);
  if (!isWellFormedToken(token)) return <Invalid />;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("invite_preview", { p_token: token });
  if (error) throw new Error(`Could not read invitation: ${error.message}`);
  const inv = (data as Preview[] | null)?.[0];
  if (!inv) return <Invalid />;
  const roleLabel = isRole(inv.role) ? ROLE_LABEL[inv.role] : inv.role;
  if (inv.already_member && inv.organization_id) {
    return (
      <AuthShell title={`You're already in ${inv.organization_name}`}>
        <p className="text-sm text-neutral-300">You are signed in as {user.email}, which is already a member. This invitation has not been used and remains available for the person it was meant for.</p>
        <Link className="btn mt-5" href={`/orgs/${inv.organization_id}`}>Open organization</Link>
      </AuthShell>
    );
  }
  const blocked = inv.email_restricted && (!inv.email_matches || !inv.email_verified);
  return (
    <AuthShell title={`Join ${inv.organization_name}`}>
      <p className="text-sm text-neutral-300">You were invited as <span className="text-white">{roleLabel}</span>. Signed in as {user.email}.</p>
      {inv.email_restricted && !inv.email_matches && (
        <p role="alert" className="mt-3 text-sm text-bad">This invitation was issued for a different email address. Sign in with the invited address to accept it.</p>
      )}
      {inv.email_restricted && inv.email_matches && !inv.email_verified && (
        <p role="alert" className="mt-3 text-sm text-bad">This invitation is restricted to a verified email address, and yours has not been confirmed by email. Ask the inviter for an unrestricted link.</p>
      )}
      {inv.email_restricted && !blocked && <p className="mt-2 text-xs text-neutral-500">Restricted to your verified email address.</p>}
      <p className="mt-2 text-xs text-neutral-500">Expires {new Date(inv.expires_at).toLocaleString()}.</p>
      {!blocked && <div className="mt-5"><ActionForm action={acceptInvite.bind(null, token)}><Submit variant="primary">Accept invitation</Submit></ActionForm></div>}
    </AuthShell>
  );
}

type Preview = {
  organization_id: string | null;
  organization_name: string;
  role: string;
  expires_at: string;
  email_restricted: boolean;
  already_member: boolean;
  email_matches: boolean;
  email_verified: boolean;
};

function Invalid() {
  return (
    <AuthShell title="Invitation unavailable">
      <p className="text-sm text-neutral-300">This invitation is invalid, has expired or has already been used. Ask the person who invited you for a new link.</p>
      <Link className="btn mt-5" href="/orgs">Go to your organizations</Link>
    </AuthShell>
  );
}

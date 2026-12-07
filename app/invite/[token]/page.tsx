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
  const inv = (data as { organization_name: string; role: string; expires_at: string; email_restricted: boolean }[] | null)?.[0];
  if (!inv) return <Invalid />;
  return (
    <AuthShell title={`Join ${inv.organization_name}`}>
      <p className="text-sm text-neutral-300">You were invited as <span className="text-white">{isRole(inv.role) ? ROLE_LABEL[inv.role] : inv.role}</span>. Signed in as {user.email}.</p>
      {inv.email_restricted && <p className="mt-2 text-xs text-neutral-500">This invitation is restricted to a specific email address.</p>}
      <p className="mt-2 text-xs text-neutral-500">Expires {new Date(inv.expires_at).toLocaleString()}.</p>
      <div className="mt-5"><ActionForm action={acceptInvite.bind(null, token)}><Submit variant="primary">Accept invitation</Submit></ActionForm></div>
    </AuthShell>
  );
}

function Invalid() {
  return (
    <AuthShell title="Invitation unavailable">
      <p className="text-sm text-neutral-300">This invitation is invalid, has expired or has already been used. Ask the person who invited you for a new link.</p>
      <Link className="btn mt-5" href="/orgs">Go to your organizations</Link>
    </AuthShell>
  );
}

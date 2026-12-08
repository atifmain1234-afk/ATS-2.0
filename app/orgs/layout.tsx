import { authConfigured } from "@/lib/supabase/env";
import { requireUser } from "@/lib/auth/session";
import { SetupNotice } from "@/components/auth/Shell";

// Auth state and configuration are per request; never prerender.
export const dynamic = "force-dynamic";

export default async function OrgsLayout({ children }: { children: React.ReactNode }) {
  if (!authConfigured()) return <SetupNotice />;
  await requireUser("/orgs");
  return <>{children}</>;
}

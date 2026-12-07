import Link from "next/link";
import { ShieldCheck, LogOut } from "lucide-react";
import { authConfigured } from "@/lib/supabase/env";
import { requireUser } from "@/lib/auth/session";
import { signOut } from "@/app/auth-actions";
import { SetupNotice } from "@/components/auth/Shell";

// Auth state and configuration are per request; never prerender.
export const dynamic = "force-dynamic";


export default async function OrgsLayout({ children }: { children: React.ReactNode }) {
  if (!authConfigured()) return <SetupNotice />;
  const user = await requireUser("/orgs");
  return (
    <div className="min-h-screen">
      <header className="border-b border-ink-700">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6">
          <Link href="/orgs" className="flex items-center gap-2 text-white"><ShieldCheck size={22} /><span className="font-semibold">ATS 2.0</span><span className="text-xs text-neutral-500">Organizations</span></Link>
          <div className="flex items-center gap-3 text-sm">
            <Link href="/" className="text-neutral-400 hover:text-white">Public demo</Link>
            <span className="hidden text-neutral-500 sm:inline">{user.email}</span>
            <form action={signOut}><button className="btn" type="submit"><LogOut size={14} />Sign out</button></form>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6">{children}</main>
    </div>
  );
}

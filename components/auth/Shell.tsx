import Link from "next/link";
import { ShieldCheck } from "lucide-react";

export function AuthShell({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-4 py-10">
      <Link href="/" className="mb-6 flex items-center gap-2 text-sm text-neutral-400 hover:text-white"><ShieldCheck size={18} /> ATS 2.0 · back to the public demo</Link>
      <div className="panel p-6">
        <h1 className="text-xl font-semibold text-white">{title}</h1>
        <div className="mt-4">{children}</div>
      </div>
    </main>
  );
}

export function SetupNotice() {
  return (
    <AuthShell title="Organization workspaces are not configured">
      <p className="text-sm text-neutral-300">This deployment runs the public demo only. Sign-in and multi-user organizations need a Supabase project.</p>
      <p className="mt-3 text-sm text-neutral-400">Set <code className="font-mono text-neutral-200">NEXT_PUBLIC_SUPABASE_URL</code> and <code className="font-mono text-neutral-200">NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY</code>, apply the migrations in <code className="font-mono">supabase/migrations</code>, and redeploy. See the README.</p>
      <Link href="/" className="btn mt-5">Open the demo</Link>
    </AuthShell>
  );
}

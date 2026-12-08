import Link from "next/link";
import { Logo } from "@/components/brand/Logo";

export function AuthShell({ title, description, children, footer }: { title: string; description?: string; children: React.ReactNode; footer?: React.ReactNode }) {
  return (
    <main className="flex min-h-screen flex-col px-4 py-8">
      <div className="mx-auto w-full max-w-[400px]"><Logo /></div>
      <div className="mx-auto mt-16 w-full max-w-[400px] sm:mt-24">
        <h1 className="text-xl font-semibold tracking-[-0.01em] text-fg">{title}</h1>
        {description && <p className="mt-1.5 text-sm text-muted">{description}</p>}
        <div className="panel mt-6 p-6">{children}</div>
        {footer && <div className="mt-5 text-sm text-muted">{footer}</div>}
      </div>
    </main>
  );
}

export function SetupNotice() {
  return (
    <AuthShell title="Organization workspaces are not configured" description="This deployment runs the public demo only.">
      <p className="text-sm text-fg-2">Sign-in needs a Supabase project. Set <code className="font-mono text-[13px]">NEXT_PUBLIC_SUPABASE_URL</code> and <code className="font-mono text-[13px]">NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY</code>, apply the migrations and redeploy. See the README.</p>
      <Link href="/demo" className="btn mt-5">Open the demo</Link>
    </AuthShell>
  );
}

export function Notice({ tone = "info", children }: { tone?: "info" | "ok" | "warn"; children: React.ReactNode }) {
  const c = tone === "ok" ? "border-ok/30 bg-ok/[0.06] text-ok" : tone === "warn" ? "border-warn/30 bg-warn/[0.06] text-warn" : "border-line bg-sunken text-fg-2";
  return <div role="status" className={`mb-4 rounded-md border px-3 py-2.5 text-sm ${c}`}>{children}</div>;
}

import Link from "next/link";
import { LogOut } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { requireUser } from "@/lib/auth/session";
import { ROLE_LABEL, isRole } from "@/lib/auth/permissions";
import { signOut } from "@/app/auth-actions";
import { createOrganization } from "./actions";
import ActionForm, { Submit } from "@/components/auth/ActionForm";
import { Field } from "@/components/auth/Field";
import { Logo } from "@/components/brand/Logo";
import { Badge, EmptyState } from "@/components/ui";

// Auth state and configuration are per request; never prerender.
export const dynamic = "force-dynamic";
export const metadata = { title: "Organizations" };

type Row = { role: string; organizations: { id: string; name: string; template: string } | null };

export default async function OrgsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requireUser("/orgs");
  const sp = await searchParams;
  const supabase = await createClient();
  const { data, error } = await supabase.from("organization_members").select("role, organizations ( id, name, template )").eq("user_id", user.id).order("created_at", { ascending: true });
  if (error) throw new Error(`Could not load organizations: ${error.message}`);
  const rows = ((data ?? []) as unknown as Row[]).filter((r) => r.organizations);

  return (
    <div className="min-h-screen">
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <Logo href="/orgs" />
          <div className="flex items-center gap-2 text-sm">
            <span className="hidden text-muted sm:inline">{user.email}</span>
            <form action={signOut}><button className="btn btn-sm btn-ghost" type="submit"><LogOut size={14} aria-hidden="true" />Sign out</button></form>
          </div>
        </div>
      </header>
      <main className="mx-auto grid max-w-4xl gap-8 px-4 py-10 sm:px-6 md:grid-cols-[minmax(0,1fr)_320px]">
        <section aria-labelledby="mine">
          <h1 id="mine" className="text-[22px] font-semibold tracking-[-0.01em] text-fg">Your organizations</h1>
          {sp.deleted && <p className="mt-2 text-sm text-ok">Organization deleted.</p>}
          {sp.left && <p className="mt-2 text-sm text-ok">You left the organization.</p>}
          {rows.length === 0 ? (
            <div className="mt-5"><EmptyState title="You are not in an organization yet">Create one, or open an invitation link from a colleague.</EmptyState></div>
          ) : (
            <ul className="panel mt-5 divide-y divide-line">
              {rows.map((r) => (
                <li key={r.organizations!.id}>
                  <Link href={`/orgs/${r.organizations!.id}`} className="flex items-center justify-between gap-3 px-4 py-3.5 hover:bg-sunken">
                    <span className="min-w-0">
                      <span className="block truncate font-medium text-fg">{r.organizations!.name}</span>
                      <span className="text-sm text-muted">{r.organizations!.template === "campus" ? "Campus workspace" : "Corporate workspace"}</span>
                    </span>
                    <Badge>{isRole(r.role) ? ROLE_LABEL[r.role] : r.role}</Badge>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section aria-labelledby="new">
          <h2 id="new" className="text-[15px] font-semibold text-fg">Create an organization</h2>
          <p className="mt-1 text-sm text-muted">You become its owner and can invite colleagues.</p>
          <div className="panel mt-4 p-5">
            <ActionForm action={createOrganization}>
              <Field label="Organization name" name="name" required minLength={2} maxLength={80} placeholder="e.g. Quantum University Placement Cell" />
              <label className="grid gap-1.5 text-sm font-medium text-fg">Workspace type
                <select name="template" defaultValue="corporate" className="input font-normal">
                  <option value="corporate">Corporate recruitment</option>
                  <option value="campus">Campus: placements and faculty hiring</option>
                </select>
              </label>
              <Submit variant="primary">Create organization</Submit>
            </ActionForm>
          </div>
        </section>
      </main>
    </div>
  );
}

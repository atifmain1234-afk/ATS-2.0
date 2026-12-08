import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { requireUser } from "@/lib/auth/session";
import { ROLE_LABEL, isRole } from "@/lib/auth/permissions";
import { createOrganization } from "./actions";
import ActionForm, { Submit } from "@/components/auth/ActionForm";
import { Field } from "@/components/auth/Field";

// Auth state and configuration are per request; never prerender.
export const dynamic = "force-dynamic";


export const metadata = { title: "Organizations · ATS 2.0" };

type Row = { role: string; organizations: { id: string; name: string; template: string } | null };

export default async function OrgsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requireUser("/orgs");
  const sp = await searchParams;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("organization_members")
    .select("role, organizations ( id, name, template )")
    .eq("user_id", user.id)
    .order("created_at", { ascending: true });
  if (error) throw new Error(`Could not load organizations: ${error.message}`);
  const rows = (data ?? []) as unknown as Row[];

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
      <section aria-labelledby="mine">
        <h1 id="mine" className="text-xl font-semibold text-fg">Your organizations</h1>
        {sp.deleted && <p className="mt-2 text-sm text-ok">Organization deleted.</p>}
        {sp.left && <p className="mt-2 text-sm text-ok">You left the organization.</p>}
        {rows.length === 0 ? (
          <p className="panel mt-4 p-6 text-sm text-muted">You are not a member of any organization yet. Create one, or open an invitation link from a colleague.</p>
        ) : (
          <ul className="mt-4 grid gap-3">
            {rows.filter((r) => r.organizations).map((r) => (
              <li key={r.organizations!.id}>
                <Link href={`/orgs/${r.organizations!.id}`} className="panel flex items-center justify-between p-4 hover:bg-sunken">
                  <span><span className="block font-medium text-fg">{r.organizations!.name}</span><span className="text-xs text-subtle">{r.organizations!.template === "campus" ? "Campus" : "Corporate"} workspace</span></span>
                  <span className="rounded-md border border-line-strong px-2 py-0.5 text-xs text-fg-2">{isRole(r.role) ? ROLE_LABEL[r.role] : r.role}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="panel h-fit p-5" aria-labelledby="new">
        <h2 id="new" className="text-sm font-semibold text-fg">Create an organization</h2>
        <p className="mt-1 text-xs text-subtle">You become its owner. Candidates never need accounts.</p>
        <div className="mt-4">
          <ActionForm action={createOrganization}>
            <Field label="Organization name" name="name" required minLength={2} maxLength={80} placeholder="e.g. Quantum University Placement Cell" />
            <label className="grid gap-1 text-xs text-muted">Workspace template
              <select name="template" defaultValue="corporate" className="rounded-lg border border-line-strong bg-surface px-3 py-2 text-sm text-fg">
                <option value="corporate">Corporate recruitment</option>
                <option value="campus">Campus intelligence (placement and faculty hiring)</option>
              </select>
            </label>
            <Submit variant="primary">Create organization</Submit>
          </ActionForm>
        </div>
      </section>
    </div>
  );
}

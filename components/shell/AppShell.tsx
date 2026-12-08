"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";
import { BarChart3, Briefcase, ChevronsUpDown, History, LayoutDashboard, LogOut, Menu, Settings, Users, X } from "lucide-react";
import { signOut } from "@/app/auth-actions";
import { Logo } from "@/components/brand/Logo";

const ICONS = { overview: LayoutDashboard, vacancies: Briefcase, candidates: Users, insights: BarChart3, audit: History, team: Settings };
export type NavKey = keyof typeof ICONS;
export interface NavItem { key: NavKey; href: string; label: string }

interface Props {
  org: { id: string; name: string; mode: string };
  others: { id: string; name: string }[];
  user: { email: string | null; role: string };
  primary: NavItem[];
  secondary: NavItem[];
  children: ReactNode;
}

function NavLinks({ items, pathname, base }: { items: NavItem[]; pathname: string; base: string }) {
  return (
    <ul className="grid gap-0.5">
      {items.map((it) => {
        const Icon = ICONS[it.key];
        const active = it.key === "overview" ? pathname === base : pathname.startsWith(it.href);
        return (
          <li key={it.key}>
            <Link href={it.href} aria-current={active ? "page" : undefined}
              className={`flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm transition-colors ${active ? "bg-accent-soft font-medium text-accent" : "text-fg-2 hover:bg-sunken hover:text-fg"}`}>
              <Icon size={16} aria-hidden="true" className={active ? "text-accent" : "text-muted"} />{it.label}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function Switcher({ org, others }: Pick<Props, "org" | "others">) {
  return (
    <details className="group relative">
      <summary className="flex cursor-pointer list-none items-center gap-2 rounded-md border border-line bg-surface px-2.5 py-2 hover:bg-sunken [&::-webkit-details-marker]:hidden">
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-fg">{org.name}</span>
          <span className="block text-xs text-muted">{org.mode} workspace</span>
        </span>
        <ChevronsUpDown size={14} className="shrink-0 text-muted" aria-hidden="true" />
      </summary>
      <div className="absolute left-0 right-0 z-30 mt-1 rounded-md border border-line bg-surface p-1 shadow-pop">
        {others.map((o) => <Link key={o.id} href={`/orgs/${o.id}`} className="block truncate rounded px-2.5 py-1.5 text-sm text-fg-2 hover:bg-sunken">{o.name}</Link>)}
        <Link href="/orgs" className="block rounded px-2.5 py-1.5 text-sm text-muted hover:bg-sunken">All organizations</Link>
      </div>
    </details>
  );
}

function SidebarBody({ org, others, user, primary, secondary, pathname }: Omit<Props, "children"> & { pathname: string }) {
  const base = `/orgs/${org.id}`;
  return (
    <div className="flex h-full flex-col gap-5">
      <Switcher org={org} others={others} />
      <nav aria-label="Workspace"><NavLinks items={primary} pathname={pathname} base={base} /></nav>
      <nav aria-label="Administration" className="border-t border-line pt-4"><NavLinks items={secondary} pathname={pathname} base={base} /></nav>
      <div className="mt-auto border-t border-line pt-4">
        <p className="truncate text-sm text-fg" title={user.email ?? undefined}>{user.email}</p>
        <p className="text-xs text-muted">{user.role}</p>
        <form action={signOut} className="mt-3">
          <button type="submit" className="btn btn-sm btn-ghost -ml-2.5 text-muted"><LogOut size={14} aria-hidden="true" />Sign out</button>
        </form>
      </div>
    </div>
  );
}

/** Workspace chrome: a fixed sidebar on large screens and a drawer on small ones. */
export function AppShell(props: Props) {
  const pathname = usePathname() ?? "";
  // The drawer remembers which page it was opened on, so navigating closes it without an effect.
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn === pathname;
  const setOpen = (v: boolean | ((x: boolean) => boolean)) => setOpenOn((typeof v === "function" ? v(open) : v) ? pathname : null);
  return (
    <div className="min-h-screen lg:pl-60">
      <aside className="fixed inset-y-0 left-0 hidden w-60 flex-col border-r border-line bg-surface px-3 py-4 lg:flex">
        <div className="mb-5 px-1"><Logo href="/orgs" size="sm" /></div>
        <SidebarBody {...props} pathname={pathname} />
      </aside>

      <header className="sticky top-0 z-20 flex items-center justify-between gap-3 border-b border-line bg-surface/95 px-4 py-2.5 backdrop-blur lg:hidden">
        <Logo href="/orgs" size="sm" />
        <span className="min-w-0 flex-1 truncate text-right text-sm text-muted">{props.org.name}</span>
        <button type="button" className="btn btn-sm btn-ghost" aria-expanded={open} aria-controls="mobile-nav" onClick={() => setOpen((x) => !x)}>
          {open ? <X size={18} aria-hidden="true" /> : <Menu size={18} aria-hidden="true" />}<span className="sr-only">Menu</span>
        </button>
      </header>
      {open && (
        <div className="fixed inset-0 z-30 lg:hidden">
          <button type="button" aria-label="Close menu" className="absolute inset-0 bg-fg/20" onClick={() => setOpen(false)} />
          <div id="mobile-nav" className="absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col bg-surface px-3 py-4 shadow-pop">
            <div className="mb-5 px-1"><Logo href="/orgs" size="sm" /></div>
            <SidebarBody {...props} pathname={pathname} />
          </div>
        </div>
      )}

      <main className="mx-auto max-w-[1200px] px-4 py-6 sm:px-6 lg:px-8 lg:py-8">{props.children}</main>
    </div>
  );
}

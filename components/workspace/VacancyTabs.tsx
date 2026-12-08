"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

export function VacancyTabs({ base }: { base: string }) {
  const p = usePathname() ?? "";
  const tabs = [
    { href: base, label: "Candidates", active: p === base || p.startsWith(`${base}/candidates`) },
    { href: `${base}/rubric`, label: "Assessment criteria and details", active: p.startsWith(`${base}/rubric`) },
  ];
  return (
    <nav aria-label="Vacancy sections" className="-mt-2 flex gap-5 border-b border-line text-sm">
      {tabs.map((t) => (
        <Link key={t.href} href={t.href} aria-current={t.active ? "page" : undefined}
          className={`-mb-px border-b-2 pb-2.5 pt-1 ${t.active ? "border-accent font-medium text-fg" : "border-transparent text-muted hover:text-fg"}`}>{t.label}</Link>
      ))}
    </nav>
  );
}

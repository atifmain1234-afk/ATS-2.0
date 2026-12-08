import Link from "next/link";

/** Wordmark: a small evidence-tick mark and the product name. */
export function Logo({ href = "/", size = "md" }: { href?: string; size?: "sm" | "md" }) {
  const s = size === "sm" ? 20 : 24;
  return (
    <Link href={href} className="inline-flex items-center gap-2 rounded text-fg">
      <svg width={s} height={s} viewBox="0 0 24 24" aria-hidden="true">
        <rect x="1" y="1" width="22" height="22" rx="6" fill="rgb(var(--accent))" />
        <path d="M6.5 12.5l3.5 3.5 7.5-8" fill="none" stroke="white" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <span className={`font-semibold tracking-[-0.01em] ${size === "sm" ? "text-sm" : "text-[15px]"}`}>ATS 2.0</span>
    </Link>
  );
}

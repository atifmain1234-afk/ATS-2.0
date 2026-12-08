import type { ReactNode } from "react";
import type { ClaimStatus, PotentialLevel } from "@/lib/types";

/** Shared design-system primitives. Colours come from the semantic tokens in app/globals.css. */

export type Tone = "neutral" | "ok" | "warn" | "bad" | "accent" | "dim";

const TONE: Record<Tone, string> = {
  neutral: "border-line-strong bg-surface text-fg-2",
  ok: "border-ok/30 bg-ok/[0.07] text-ok",
  warn: "border-warn/30 bg-warn/[0.07] text-warn",
  bad: "border-bad/30 bg-bad/[0.07] text-bad",
  accent: "border-accent/30 bg-accent-soft text-accent",
  dim: "border-dashed border-line-strong bg-transparent text-muted",
};

export function Badge({ children, tone = "neutral", title }: { children: ReactNode; tone?: Tone; title?: string }) {
  return <span title={title} className={`inline-flex items-center gap-1 whitespace-nowrap rounded border px-1.5 py-px text-xs font-medium ${TONE[tone]}`}>{children}</span>;
}

/** Plain-language names for stored claim statuses. Missing evidence is never shown as a failure. */
export const CLAIM_LABEL: Record<ClaimStatus, string> = {
  Supported: "Supported",
  "Partially Supported": "Partly supported",
  "Not Found": "Not detected",
  Contradicted: "Conflicts with evidence",
  "Unable to Verify": "Can't verify",
};
const CLAIM_TONE: Record<ClaimStatus, Tone> = { Supported: "ok", "Partially Supported": "warn", "Not Found": "dim", Contradicted: "bad", "Unable to Verify": "dim" };
export const CLAIM_HELP: Record<ClaimStatus, string> = {
  Supported: "Claim-specific implementation evidence was found in the inspected files.",
  "Partially Supported": "Only part of the claim has implementation evidence.",
  "Not Found": "Not detected in the files that were inspected. It may exist elsewhere; this is not a negative finding.",
  Contradicted: "Reliable evidence in the named repository directly conflicts with this specific claim.",
  "Unable to Verify": "There was not enough inspectable evidence to check this claim.",
};

export function StatusPill({ s }: { s: ClaimStatus }) {
  return <Badge tone={CLAIM_TONE[s]} title={CLAIM_HELP[s]}>{CLAIM_LABEL[s]}</Badge>;
}

const LEVEL_TONE: Record<PotentialLevel, Tone> = {
  "High Demonstrated Readiness": "ok",
  "Strong Potential": "accent",
  "Developing Potential": "warn",
  "Limited Alignment": "neutral",
  "Insufficient Evidence": "dim",
};

/** Readiness band. Provisional when part of the rubric is still unassessed. */
export function LevelBadge({ l, provisional }: { l: PotentialLevel; provisional?: boolean }) {
  return (
    <Badge tone={provisional ? "dim" : LEVEL_TONE[l]} title={provisional ? "Provisional: some criteria are not assessed yet." : undefined}>
      {provisional && l !== "Insufficient Evidence" ? `Provisional: ${l}` : l}
    </Badge>
  );
}

export function Meter({ value, label, tone = "neutral" }: { value: number | null; label: string; tone?: "neutral" | "ok" | "warn" | "bad" }) {
  const v = value ?? 0;
  const color = tone === "ok" ? "bg-ok" : tone === "warn" ? "bg-warn" : tone === "bad" ? "bg-bad" : "bg-accent";
  return (
    <div>
      <div className="mb-1 flex justify-between text-xs"><span className="text-muted">{label}</span><span className="num font-medium text-fg">{value === null ? "n/a" : `${v}`}</span></div>
      <div className="h-1.5 overflow-hidden rounded-full bg-sunken" role="meter" aria-label={label} aria-valuenow={v} aria-valuemin={0} aria-valuemax={100}>
        <div className={`h-full ${color}`} style={{ width: `${v}%` }} />
      </div>
    </div>
  );
}

export function toneFor(v: number | null): "ok" | "warn" | "bad" | "neutral" {
  if (v === null) return "neutral";
  return v >= 70 ? "ok" : v >= 40 ? "warn" : "bad";
}

export function Chip({ children, tone = "neutral" }: { children: ReactNode; tone?: "neutral" | "ok" | "dim" }) {
  return <Badge tone={tone === "ok" ? "ok" : tone === "dim" ? "dim" : "neutral"}>{children}</Badge>;
}

/** Page title, one line of context and the page's primary action. */
export function PageHeader({ title, description, actions, meta }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; meta?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-start justify-between gap-4 border-b border-line pb-5">
      <div className="min-w-0">
        {meta && <div className="mb-1.5 flex flex-wrap items-center gap-2 text-sm text-muted">{meta}</div>}
        <h1 className="text-[22px] font-semibold leading-tight tracking-[-0.01em] text-fg">{title}</h1>
        {description && <p className="mt-1.5 max-w-2xl text-sm text-muted">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

/** A titled block of content without an extra card around it. */
export function Section({ title, description, actions, children, id }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; children: ReactNode; id?: string }) {
  return (
    <section id={id} className="scroll-mt-20">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="text-[15px] font-semibold text-fg">{title}</h2>
          {description && <p className="mt-0.5 text-sm text-muted">{description}</p>}
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}

export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="rounded-lg border border-dashed border-line-strong bg-surface px-6 py-10 text-center">
      <p className="text-sm font-medium text-fg">{title}</p>
      {children && <div className="mx-auto mt-1 max-w-md text-sm text-muted">{children}</div>}
      {action && <div className="mt-4 flex justify-center">{action}</div>}
    </div>
  );
}

/** Label / value rows for compact facts. */
export function Facts({ rows }: { rows: [ReactNode, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[minmax(0,auto)_1fr] gap-x-6 gap-y-2 text-sm">
      {rows.map(([k, v], i) => <div key={i} className="contents"><dt className="text-muted">{k}</dt><dd className="min-w-0 text-fg">{v}</dd></div>)}
    </dl>
  );
}

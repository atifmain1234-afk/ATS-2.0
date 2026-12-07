import type { ClaimStatus, PotentialLevel } from "@/lib/types";

export const STATUS_STYLE: Record<ClaimStatus, string> = {
  Supported: "text-ok border-ok/40 bg-ok/10",
  "Partially Supported": "text-warn border-warn/40 bg-warn/10",
  "Not Found": "text-bad border-bad/40 bg-bad/10",
  Contradicted: "text-bad border-bad bg-bad/20",
  "Unable to Verify": "text-neutral-400 border-ink-600 bg-ink-800",
};

export function StatusPill({ s }: { s: ClaimStatus }) {
  return <span className={`inline-block whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-medium ${STATUS_STYLE[s]}`}>{s}</span>;
}

const LEVEL_STYLE: Record<PotentialLevel, string> = {
  "High Demonstrated Readiness": "text-ok border-ok/40 bg-ok/10",
  "Strong Potential": "text-info border-info/40 bg-info/10",
  "Developing Potential": "text-warn border-warn/40 bg-warn/10",
  "Limited Alignment": "text-bad border-bad/40 bg-bad/10",
  "Insufficient Evidence": "text-neutral-400 border-ink-600 bg-ink-800",
};

export function LevelBadge({ l }: { l: PotentialLevel }) {
  return <span className={`inline-block whitespace-nowrap rounded-md border px-2 py-0.5 text-xs font-medium ${LEVEL_STYLE[l]}`}>{l}</span>;
}

export function Meter({ value, label, tone = "neutral" }: { value: number | null; label: string; tone?: "neutral" | "ok" | "warn" | "bad" }) {
  const v = value ?? 0;
  const color = tone === "ok" ? "bg-ok" : tone === "warn" ? "bg-warn" : tone === "bad" ? "bg-bad" : "bg-neutral-300";
  return (
    <div>
      <div className="mb-1 flex justify-between text-xs"><span className="text-neutral-400">{label}</span><span className="font-mono text-neutral-200">{value === null ? "n/a" : `${v}`}</span></div>
      <div className="h-1.5 overflow-hidden rounded bg-ink-700" role="meter" aria-label={label} aria-valuenow={v} aria-valuemin={0} aria-valuemax={100}>
        <div className={`h-full ${color}`} style={{ width: `${v}%` }} />
      </div>
    </div>
  );
}

export function toneFor(v: number | null): "ok" | "warn" | "bad" | "neutral" {
  if (v === null) return "neutral";
  return v >= 70 ? "ok" : v >= 40 ? "warn" : "bad";
}

export function Chip({ children, tone = "neutral" }: { children: React.ReactNode; tone?: "neutral" | "ok" | "dim" }) {
  const c = tone === "ok" ? "border-ok/40 text-ok" : tone === "dim" ? "border-ink-700 text-neutral-500" : "border-ink-600 text-neutral-300";
  return <span className={`inline-block rounded-md border px-2 py-0.5 text-xs ${c}`}>{children}</span>;
}

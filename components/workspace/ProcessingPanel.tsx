"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { processingStatus, resumeProcessing, retryProcessing, type ProgressView } from "@/app/orgs/[orgId]/pipeline-actions";
import { Badge } from "@/components/ui";

const TONE: Record<string, "ok" | "warn" | "accent" | "dim" | "neutral"> = { ready: "ok", partial: "warn", attention: "warn", queued: "dim" };

/**
 * Batch progress from the persisted job states (never estimated). Polls while work is outstanding, refreshes the
 * leaderboard as candidates finish, and resumes interrupted processing.
 */
export function ProcessingPanel({ orgId, vacancyId, initial, canProcess, base }: { orgId: string; vacancyId: string; initial: ProgressView | null; canProcess: boolean; base: string }) {
  const router = useRouter();
  const [p, setP] = useState(initial);
  const [pending, start] = useTransition();
  const lastDone = useRef((initial?.ready ?? 0) + (initial?.partial ?? 0) + (initial?.attention ?? 0));
  const lastKick = useRef(0);

  useEffect(() => {
    if (!p || p.active === 0) return;
    const t = setInterval(async () => {
      const next = await processingStatus(orgId, vacancyId);
      if (!next) return;
      setP(next);
      const done = next.ready + next.partial + next.attention;
      if (done !== lastDone.current) { lastDone.current = done; router.refresh(); }
      // Waiting work with nobody processing it (for example after the browser was closed): pick it up again.
      if (canProcess && next.waiting > 0 && next.processing === 0 && Date.now() - lastKick.current > 20_000) { lastKick.current = Date.now(); void resumeProcessing(orgId, vacancyId); }
    }, 3000);
    return () => clearInterval(t);
  }, [p, orgId, vacancyId, canProcess, router]);

  if (!p || p.total === 0) return null;
  const done = p.ready + p.partial;
  const attention = p.jobs.filter((j) => j.stage === "attention");
  const counts = [
    { label: "Total", value: p.total },
    { label: "Waiting", value: p.waiting },
    { label: "Processing", value: p.processing },
    { label: "Ready for review", value: done },
    { label: "Need attention", value: p.attention },
  ];
  return (
    <section aria-labelledby="processing" className="panel">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <h2 id="processing" className="text-[15px] font-semibold text-fg">{p.active > 0 ? "Processing resumes" : "Processing complete"}</h2>
        <dl className="flex flex-wrap gap-x-5 gap-y-1 text-sm" aria-live="polite">
          {counts.map((c) => <div key={c.label} className="flex gap-1.5"><dt className="text-muted">{c.label}</dt><dd className="num font-medium text-fg">{c.value}</dd></div>)}
        </dl>
      </div>
      {p.total > 0 && (
        <div className="flex h-1.5 overflow-hidden bg-sunken" role="img" aria-label={`${done} of ${p.total} ready, ${p.attention} need attention`}>
          <div className="bg-ok" style={{ width: `${(p.ready / p.total) * 100}%` }} />
          <div className="bg-warn/70" style={{ width: `${((p.partial + p.attention) / p.total) * 100}%` }} />
          <div className="bg-accent/50" style={{ width: `${(p.processing / p.total) * 100}%` }} />
        </div>
      )}
      <details className="border-t border-line text-sm" open={attention.length > 0}>
        <summary className="cursor-pointer px-4 py-2.5 text-fg-2">Per-candidate status</summary>
        <ul className="divide-y divide-line border-t border-line">
          {p.jobs.map((j) => (
            <li key={j.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2">
              <span className="min-w-0 flex-1 truncate">{j.applicationId ? <Link className="text-fg hover:underline" href={`${base}/candidates/${j.applicationId}`}>{j.name}</Link> : <span className="text-fg">{j.name}</span>}</span>
              <Badge tone={TONE[j.stage] ?? (j.running ? "accent" : "dim")}>{j.label}</Badge>
              {j.stage === "attention" && canProcess && (
                <button type="button" className="btn btn-sm" disabled={pending} onClick={() => start(async () => { await retryProcessing(orgId, vacancyId, j.id); setP(await processingStatus(orgId, vacancyId)); })}>Retry</button>
              )}
              {j.message && <span className="basis-full text-sm text-muted">{j.message}</span>}
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}

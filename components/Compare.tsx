"use client";
import { useEffect } from "react";
import type { Candidate, Scorecard } from "@/lib/types";
import { LevelBadge, Meter, toneFor, StatusPill } from "./ui";

const get = (s: Scorecard, id: string) => s.breakdown.find((b) => b.id === id);

export default function Compare({ a, b, sa, sb, vacancyTitle, onClose }: { a: Candidate; b: Candidate; sa: Scorecard; sb: Scorecard; vacancyTitle: string; onClose: () => void }) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [onClose]);
  const cols = [{ c: a, s: sa }, { c: b, s: sb }];
  const count = (c: Candidate, st: string) => c.claims.filter((x) => x.status === st).length;
  const rows = [...new Set([...sa.breakdown, ...sb.breakdown].map((x) => x.id))];
  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-black/80 p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label="Candidate comparison" onClick={(e) => e.stopPropagation()} className="mx-auto my-6 max-w-5xl rounded-xl border border-ink-700 bg-ink-950 p-5 sm:p-6">
        <div className="mb-4 flex items-start justify-between gap-3">
          <div><h2 className="text-xl font-semibold text-white">Side-by-side comparison</h2><p className="text-sm text-neutral-400">Same vacancy: {vacancyTitle}</p></div>
          <button className="btn" onClick={onClose}>Close</button>
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          {cols.map(({ c, s }) => (
            <div key={c.id} className="panel space-y-4 p-5">
              <div><p className="label">{c.archetype}</p><h3 className="text-lg font-semibold text-white">{c.name}</h3>
                <div className="mt-2 flex items-center gap-3"><span className="font-mono text-3xl text-white">{s.total}</span><LevelBadge l={s.potential} /></div></div>
              <Meter label="Evidence confidence" value={s.confidence} tone={toneFor(s.confidence)} />
              <Meter label="Claim-Evidence Consistency Score" value={s.consistency} tone={toneFor(s.consistency)} />
              <div className="space-y-1.5 text-sm">
                <p className="label">Project evidence</p>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  {(["Supported", "Partially Supported", "Not Found", "Contradicted", "Unable to Verify"] as const).map((st) => <span key={st} className="flex items-center gap-1"><StatusPill s={st} /><span className="font-mono text-neutral-300">{count(c, st)}</span></span>)}
                </div>
              </div>
              <div className="space-y-1.5 text-sm">
                <p className="label">Skills</p>
                <p className="text-neutral-300">{c.evidencedSkills.length} evidenced in code, {c.skills.filter((x) => !c.evidencedSkills.includes(x)).length} claimed only</p>
              </div>
              <div className="space-y-1.5 text-sm">
                <p className="label">Experience and education</p>
                <p className="text-neutral-300">{get(s, "experience")?.basis ?? get(s, "teaching")?.basis}</p>
                <p className="text-neutral-300">{get(s, "education")?.basis}</p>
              </div>
              <ul className="space-y-1 text-sm">
                {rows.map((id) => { const x = get(s, id); return x ? <li key={id} className="flex justify-between text-neutral-300"><span>{x.label}</span><span className="font-mono">{x.status === "scored" ? `${x.score}/${x.max}` : x.status === "pending" ? "pending" : "n/a"}</span></li> : null; })}
              </ul>
              <div><p className="label mb-1">Strengths</p><ul className="space-y-1 text-sm text-neutral-300">{c.strengths.map((x) => <li key={x}>+ {x}</li>)}</ul></div>
              <div><p className="label mb-1">Missing evidence</p><ul className="space-y-1 text-sm text-neutral-300">{c.gaps.map((x) => <li key={x}>– {x}</li>)}</ul></div>
            </div>
          ))}
        </div>
        <p className="mt-4 text-xs text-neutral-500">Comparison informs a human decision. It does not make one.</p>
      </div>
    </div>
  );
}

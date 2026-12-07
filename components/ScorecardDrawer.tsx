"use client";
import { useEffect, useRef, useState } from "react";
import { X, FileSearch, ClipboardList } from "lucide-react";
import { DECISIONS, type Candidate, type Decision, type DecisionKind, type Rubric, type Scorecard } from "@/lib/types";
import ClaimTable from "./ClaimTable";
import { Chip, LevelBadge, Meter, toneFor } from "./ui";

type Tab = "scorecard" | "forensic";

export default function ScorecardDrawer(props: {
  c: Candidate; sc: Scorecard; rubric: Rubric; vacancyTitle: string; decisions: Decision[]; initialTab?: Tab;
  onClose: () => void; onDecide: (d: Decision) => void; onAnalyze: (repoUrl: string) => Promise<string | undefined>;
}) {
  const { c, sc, decisions, onClose, onDecide } = props;
  const [tab, setTab] = useState<Tab>(props.initialTab ?? "scorecard");
  const [choice, setChoice] = useState<DecisionKind>("Shortlisted");
  const [note, setNote] = useState("");
  const [by, setBy] = useState("");
  const [busyRepo, setBusyRepo] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    closeRef.current?.focus();
    const h = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [onClose]);

  const history = decisions.filter((d) => d.candidateId === c.id).slice().reverse();
  const pending = sc.breakdown.filter((b) => b.status === "pending").map((b) => b.label);
  const unverifiable = c.claims.filter((x) => x.status === "Unable to Verify").length;

  async function analyze(url: string) {
    setBusyRepo(url); setErr(null);
    setErr((await props.onAnalyze(url)) ?? null);
    setBusyRepo(null);
  }

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/70" onClick={onClose}>
      <aside role="dialog" aria-modal="true" aria-label={`Scorecard for ${c.name}`} onClick={(e) => e.stopPropagation()}
        className="scroll-thin h-full w-full max-w-3xl overflow-y-auto border-l border-ink-700 bg-ink-950 p-5 sm:p-6">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="label">{c.archetype}{c.sample ? " · demonstration data" : ""}</p>
            <h2 className="mt-1 text-2xl font-semibold text-white">{c.name}</h2>
            <p className="mt-1 text-sm text-neutral-400">Vacancy: {props.vacancyTitle}</p>
          </div>
          <button ref={closeRef} className="btn" onClick={onClose} aria-label="Close"><X size={16} />Close</button>
        </div>

        <div className="mt-5 flex gap-2" role="tablist" aria-label="Candidate views">
          {([["scorecard", "Scorecard", ClipboardList], ["forensic", "Forensic report", FileSearch]] as const).map(([id, label, Icon]) => (
            <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
              className={`btn ${tab === id ? "!border-white !bg-white !text-ink-950" : ""}`}><Icon size={15} />{label}</button>
          ))}
        </div>

        {tab === "scorecard" && (
          <div className="mt-6 space-y-6">
            <section className="grid gap-4 sm:grid-cols-[auto_1fr]">
              <div className="panel flex min-w-[160px] flex-col items-center justify-center p-5 text-center">
                <p className="label">Overall score</p>
                <p className="font-mono text-5xl font-semibold text-white">{sc.total}</p>
                <p className="mb-2 text-xs text-neutral-500">{sc.awarded} of {sc.assessable} assessable points · {sc.weightCoverage}% of the rubric assessed</p>
                <LevelBadge l={sc.potential} />
              </div>
              <div className="panel space-y-3 p-5">
                <Meter label="Evidence confidence" value={sc.confidence} tone={toneFor(sc.confidence)} />
                <Meter label="Claim-Evidence Consistency Score" value={sc.consistency} tone={toneFor(sc.consistency)} />
                <Meter label="Evidence coverage (claims that could be checked)" value={sc.coverage} tone={toneFor(sc.coverage)} />
                <p className="text-xs leading-relaxed text-neutral-500">The consistency score describes how well the checked claims match available evidence. It is not an honesty detector. Missing evidence is not misconduct, and this score is never a rejection reason.</p>
              </div>
            </section>

            <section>
              <h3 className="label mb-2">Criterion scores and why</h3>
              <ul className="panel divide-y divide-ink-800">
                {sc.breakdown.map((b) => {
                  const isPending = b.status !== "scored";
                  return (
                    <li key={b.id} className="px-4 py-3 text-sm">
                      <div className="flex items-center gap-3">
                        <span className="flex-1 text-neutral-200">{b.label}</span>
                        {isPending ? <Chip tone="dim">{b.status === "pending" ? "awaiting human assessment" : "not available, excluded"}</Chip> : <span className="font-mono text-neutral-100">{b.score}/{b.max}</span>}
                      </div>
                      {!isPending && <div className="mt-1.5 h-1.5 overflow-hidden rounded bg-ink-700"><div className="h-full bg-neutral-300" style={{ width: `${b.max ? ((b.score ?? 0) / b.max) * 100 : 0}%` }} /></div>}
                      <p className="mt-1.5 text-xs text-neutral-500">{b.basis}</p>
                    </li>
                  );
                })}
              </ul>
              <p className="mt-2 text-xs text-neutral-500">Score = awarded ÷ assessable × 100. Criteria without evidence are excluded rather than scored zero, and human-assessed criteria are never guessed.</p>
            </section>

            <section className="grid gap-4 sm:grid-cols-3">
              <div className="panel p-4"><h3 className="label mb-2">Strengths</h3><ul className="space-y-1.5 text-sm text-neutral-300">{c.strengths.length ? c.strengths.map((s) => <li key={s}>+ {s}</li>) : <li className="text-neutral-500">None established yet.</li>}</ul></div>
              <div className="panel p-4"><h3 className="label mb-2">Missing evidence</h3><ul className="space-y-1.5 text-sm text-neutral-300">{c.gaps.length ? c.gaps.map((s) => <li key={s}>– {s}</li>) : <li className="text-neutral-500">None flagged.</li>}</ul></div>
              <div className="panel p-4"><h3 className="label mb-2">Further assessment</h3><ul className="space-y-1.5 text-sm text-neutral-300">{pending.map((p) => <li key={p}>· {p}</li>)}{unverifiable > 0 && <li>· {unverifiable} claim(s) need document or interview checks</li>}</ul></div>
            </section>

            <section>
              <h3 className="label mb-2">Interview questions from the candidate&apos;s own evidence</h3>
              <ol className="panel list-decimal space-y-3 p-4 pl-8 text-sm text-neutral-200">
                {c.questions.length ? c.questions.map((q, i) => <li key={i}>{q.q}<span className="ml-2 font-mono text-[11px] text-neutral-500">[{q.anchor}]</span></li>) : <li className="list-none text-neutral-500">Run a repository analysis to generate file-specific questions.</li>}
              </ol>
            </section>

            <section>
              <h3 className="label mb-2">Human decision</h3>
              <div className="panel space-y-3 p-4">
                <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Decision">
                  {DECISIONS.map((d) => <button key={d} role="radio" aria-checked={choice === d} onClick={() => setChoice(d)} className={`btn ${choice === d ? "!border-white !bg-white !text-ink-950" : ""}`}>{d}</button>)}
                </div>
                <input value={by} onChange={(e) => setBy(e.target.value)} placeholder="Responsible reviewer" aria-label="Responsible reviewer" className="w-full rounded-lg border border-ink-600 bg-ink-950 px-3 py-2 text-sm" />
                <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} placeholder="Reasoning (required)" aria-label="Decision reasoning" className="w-full rounded-lg border border-ink-600 bg-ink-950 px-3 py-2 text-sm" />
                <button className="btn btn-primary" disabled={!note.trim() || !by.trim()}
                  onClick={() => { onDecide({ candidateId: c.id, decision: choice, note: note.trim(), by: by.trim(), at: new Date().toISOString() }); setNote(""); }}>Record decision</button>
                <p className="text-xs text-neutral-500">Scores never decide. Every outcome is a logged human choice with a name and timestamp.</p>
                {history.map((d) => (
                  <div key={d.at} className="rounded-lg border border-ink-700 p-3 text-sm">
                    <span className="font-medium text-white">{d.decision}</span> <span className="text-neutral-500">by {d.by} · {new Date(d.at).toLocaleString()}</span>
                    <p className="mt-1 text-neutral-300">{d.note}</p>
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}

        {tab === "forensic" && (
          <div className="mt-6 space-y-6">
            {c.sample && <p className="rounded-lg border border-info/40 bg-info/10 p-3 text-sm text-info">Demonstration data. The repositories below are fictional, and this report was precomputed against bundled synthetic snapshots. Use the Forensic Lab to run the live engine on a real repository.</p>}

            <section>
              <h3 className="label mb-2">Repositories (one analysis per repository)</h3>
              {c.repos.length === 0 ? <p className="text-sm text-neutral-500">No public GitHub repository was found in this resume. Claims remain Unable to Verify. That is not a negative signal.</p> : (
                <ul className="panel divide-y divide-ink-800">
                  {c.repos.map((r) => {
                    const ran = c.repoRuns.find((x) => x.repoUrl === r);
                    return (
                      <li key={r} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
                        <span className="min-w-0 flex-1 break-all font-mono text-xs text-neutral-200">{r}</span>
                        {ran ? <span className="text-xs text-neutral-400">{ran.filesInspected}/{ran.filesInTree} files · {ran.commits ?? "?"} commits{ran.demo ? " · demo snapshot" : ""}</span> : <span className="text-xs text-neutral-500">not analysed</span>}
                        {!c.sample && <button className="btn" disabled={busyRepo !== null} onClick={() => analyze(r)}>{busyRepo === r ? "Analysing…" : ran ? "Re-run" : "Analyse repository"}</button>}
                      </li>
                    );
                  })}
                </ul>
              )}
              {err && <p role="alert" className="mt-2 rounded-lg border border-warn/40 bg-warn/10 p-3 text-sm text-warn">{err}</p>}
            </section>

            <section>
              <h3 className="label mb-2">Resume claim vs code evidence</h3>
              <div className="panel p-4"><ClaimTable claims={c.claims} sample={c.sample} /></div>
            </section>

            <section className="grid gap-4 sm:grid-cols-2">
              <div className="panel p-4">
                <h3 className="label mb-2">AI-assistance observations</h3>
                {c.aiIndicators.length ? <ul className="space-y-2 text-sm text-neutral-300">{c.aiIndicators.map((a) => <li key={a}>· {a}</li>)}</ul> : <p className="text-sm text-neutral-500">Nothing observable.</p>}
                <p className="mt-3 text-xs text-neutral-500">Context only. No AI percentage is computed and no points are deducted. AI-assisted work is not penalised.</p>
              </div>
              <div className="panel p-4">
                <h3 className="label mb-2">Resume extraction</h3>
                <div className="flex flex-wrap gap-1.5">{c.skills.map((s) => <Chip key={s} tone={c.evidencedSkills.includes(s) ? "ok" : "neutral"}>{s}</Chip>)}</div>
                <p className="mt-2 text-xs text-neutral-500">Green: also found in code. Grey: claimed only. {c.pages ? `${c.pages} page(s) parsed.` : ""}</p>
                {c.parseWarnings.map((w) => <p key={w} className="mt-2 text-xs text-warn">{w}</p>)}
                <dl className="mt-3 space-y-1 text-xs text-neutral-400">
                  {c.profile.email && <div><dt className="inline text-neutral-500">Email: </dt><dd className="inline">{c.profile.email}</dd></div>}
                  {c.profile.education.length > 0 && <div><dt className="inline text-neutral-500">Education: </dt><dd className="inline">{c.profile.education.join(" · ")}</dd></div>}
                  {c.profile.certifications.length > 0 && <div><dt className="inline text-neutral-500">Certifications: </dt><dd className="inline">{c.profile.certifications.join(" · ")}</dd></div>}
                  {c.profile.publications.length > 0 && <div><dt className="inline text-neutral-500">Publications: </dt><dd className="inline">{c.profile.publications.join(" · ")}</dd></div>}
                </dl>
              </div>
            </section>
          </div>
        )}
      </aside>
    </div>
  );
}

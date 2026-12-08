"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Logo } from "@/components/brand/Logo";
import { LayoutDashboard, Briefcase, Users, FlaskConical, Upload, RotateCcw, Play, Download } from "lucide-react";
import { DECISIONS, type Candidate, type Decision, type PresetId, type Rubric, type Scorecard, type Template, type Vacancy } from "@/lib/types";
import { sampleWorkspace } from "@/lib/sample";
import { PRESET_LABELS, jdTitle, parseJD, presetRubric, validateRubric } from "@/lib/rubrics";
import { evaluateCandidate, scoreCandidate } from "@/lib/scoring";
import { byRank, isRankable, likeForLike } from "@/lib/engine/compare";
import { analyzeRepoFor, buildCandidate } from "@/lib/resume";
import { EMPTY_STATE, browserStore, type WorkspaceState } from "@/lib/store";
import { Chip, LevelBadge } from "@/components/ui";
import ScorecardDrawer from "@/components/ScorecardDrawer";
import { PerformanceChart, type Bar } from "@/components/workspace/PerformanceChart";
import LiveCheck from "@/components/LiveCheck";
import Stepper from "@/components/Stepper";

type View = "dashboard" | "vacancies" | "candidates" | "lab";

const TEMPLATES: { id: Template; label: string; sub: string; presets: PresetId[] }[] = [
  { id: "corporate", label: "Corporate", sub: "Recruitment for companies", presets: ["software", "data-ai", "business"] },
  { id: "campus", label: "Campus", sub: "Placement cells and faculty hiring", presets: ["placement", "faculty"] },
];

const NAV: { id: View; label: string; icon: typeof Users }[] = [
  { id: "dashboard", label: "Dashboard", icon: LayoutDashboard },
  { id: "vacancies", label: "Vacancies", icon: Briefcase },
  { id: "candidates", label: "Candidates", icon: Users },
  { id: "lab", label: "Forensic Lab", icon: FlaskConical },
];

export default function Home() {
  const [ws, setWs] = useState<WorkspaceState>(EMPTY_STATE);
  const [view, setView] = useState<View>("dashboard");
  const [loaded, setLoaded] = useState(false);
  const [open, setOpen] = useState<{ id: string; tab: "scorecard" | "forensic" } | null>(null);
  const [opened, setOpened] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notes, setNotes] = useState<string[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    // Reading browser storage after mount is the hydration-safe way to restore an external store.
    const s = browserStore.load();
    /* eslint-disable react-hooks/set-state-in-effect -- one-time restore from localStorage on mount */
    if (s?.vacancies) { setWs(s); if (s.candidates.length) setView("candidates"); }
    setLoaded(true);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, []);
  useEffect(() => { if (loaded) browserStore.save(ws); }, [loaded, ws]);

  const tpl = TEMPLATES.find((t) => t.id === ws.template)!;
  const vacancies = ws.vacancies.filter((v) => v.template === ws.template);
  const active = vacancies.find((v) => v.id === ws.activeVacancyId) ?? vacancies[0] ?? null;
  const check = active ? validateRubric(active.rubric) : null;

  const rows = useMemo(() => {
    if (!active || !check?.ok) return [] as { c: Candidate; sc: Scorecard }[];
    return ws.candidates.filter((c) => c.vacancyId === active.id).map((c) => ({ c, sc: scoreCandidate(c, active.rubric) }))
      // Same comparison rule as workspaces: enough coverage first, then score, then coverage.
      .sort((a, b) => Number(isRankable({ normalised: b.sc.normalised, coverage: b.sc.weightCoverage })) - Number(isRankable({ normalised: a.sc.normalised, coverage: a.sc.weightCoverage }))
        || byRank({ normalised: a.sc.normalised, coverage: a.sc.weightCoverage }, { normalised: b.sc.normalised, coverage: b.sc.weightCoverage }));
  }, [ws.candidates, active, check]);
  const vacancyCandidates = useMemo(() => (active ? ws.candidates.filter((c) => c.vacancyId === active.id) : []), [ws.candidates, active]);
  const latest = (id: string) => ws.decisions.filter((d) => d.candidateId === id).slice(-1)[0];
  // Automatic ranking and comparison, the same rules as organization workspaces (no manual selection).
  const evals = useMemo(() => new Map(active ? rows.map((r) => [r.c.id, evaluateCandidate(r.c, active.rubric)] as const) : []), [rows, active]);
  const ranked = rows.filter((r) => isRankable({ normalised: r.sc.normalised, coverage: r.sc.weightCoverage }));
  const rankOf = new Map<string, number>();
  ranked.forEach((r, i) => {
    const prev = ranked[i - 1];
    rankOf.set(r.c.id, prev && prev.sc.normalised === r.sc.normalised && prev.sc.weightCoverage === r.sc.weightCoverage ? rankOf.get(prev.c.id)! : i + 1);
  });
  const lfl = likeForLike(ranked.map((r) => evals.get(r.c.id)?.criteria ?? []));
  const likeOk = lfl.criteria.length >= 2 && lfl.assessable >= 30;
  const bars: Bar[] = ranked.map((r, i) => ({
    id: r.c.id, name: r.c.name, href: "#", rank: rankOf.get(r.c.id)!, score: r.sc.normalised ?? 0, like: likeOk ? lfl.scores[i] : null,
    coverage: r.sc.weightCoverage, awarded: r.sc.awarded, assessable: r.sc.assessable,
    provisional: r.sc.breakdown.some((b) => b.status === "pending"), status: latest(r.c.id)?.decision ?? "Pending decision",
  }));
  const openRow = open ? rows.find((r) => r.c.id === open.id) : undefined;

  const patch = (p: Partial<WorkspaceState>) => setWs((s) => ({ ...s, ...p }));
  const updateVacancy = (id: string, fn: (v: Vacancy) => Vacancy) => setWs((s) => ({ ...s, vacancies: s.vacancies.map((v) => (v.id === id ? fn(v) : v)) }));
  const setRubric = (r: Rubric) => active && updateVacancy(active.id, (v) => ({ ...v, rubric: r }));

  function loadSample() {
    const s = sampleWorkspace();
    setWs({ template: ws.template, vacancies: s.vacancies, candidates: s.candidates, decisions: [], activeVacancyId: s.vacancies.find((v) => v.template === ws.template)?.id ?? null });
    setNotes(["Loaded 3 demo vacancies with 7 cached candidate records. All people and repositories are fictional."]); setOpened(false);
    setView("candidates");
  }
  function resetDemo() {
    browserStore.clear(); setWs(EMPTY_STATE); setNotes([]); setOpen(null); setOpened(false); setView("dashboard");
  }
  function switchTemplate(t: Template) {
    const first = ws.vacancies.find((v) => v.template === t);
    patch({ template: t, activeVacancyId: first?.id ?? null });
  }
  function createVacancy(title: string, preset: PresetId, jd: string) {
    const base = presetRubric(preset);
    const rubric = jd.trim() ? parseJD(jd, base) : base;
    const v: Vacancy = { id: `v-${Date.now()}`, template: ws.template, title: title.trim() || jdTitle(jd, PRESET_LABELS[preset]), jd, rubric: { ...rubric, title: title.trim() || rubric.title } };
    setWs((s) => ({ ...s, vacancies: [...s.vacancies, v], activeVacancyId: v.id }));
  }

  async function onFiles(files: FileList | null) {
    if (!files?.length || !active) return;
    setBusy(true); setNotes([]);
    const added: Candidate[] = []; const msgs: string[] = [];
    for (const f of Array.from(files).slice(0, 10)) {
      try {
        const { candidate, notes: n } = await buildCandidate(f, `u-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, active.id, active.rubric.kind === "faculty");
        added.push(candidate);
        msgs.push(...n.map((x) => `${f.name}: ${x}`));
      } catch (e) { msgs.push((e as Error).message); }
    }
    setWs((s) => ({ ...s, candidates: [...s.candidates, ...added] }));
    setNotes(msgs.length ? msgs : [`Added ${added.length} resume(s).`]);
    setBusy(false);
    if (fileRef.current) fileRef.current.value = "";
  }

  const analyze = useCallback(async (candidateId: string, repoUrl: string) => {
    const c = ws.candidates.find((x) => x.id === candidateId);
    if (!c) return "Candidate not found.";
    const r = await analyzeRepoFor(c, repoUrl);
    if (r.error) return r.error;
    setWs((s) => ({ ...s, candidates: s.candidates.map((x) => (x.id === candidateId ? r.candidate : x)) }));
    return undefined;
  }, [ws.candidates]);

  function exportDecisions() {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(ws.decisions, null, 2)], { type: "application/json" }));
    a.download = "ats2-decision-log.json"; a.click(); URL.revokeObjectURL(a.href);
  }

  const steps = [
    { label: "Create vacancy", done: ws.vacancies.length > 0 },
    { label: "Configure rubric", done: !!check?.ok },
    { label: "Upload resumes", done: ws.candidates.length > 0 },
    { label: "Extract information", done: ws.candidates.some((c) => c.skills.length > 0) },
    { label: "Verify claims", done: ws.candidates.some((c) => c.claims.some((x) => x.status !== "Unable to Verify")) },
    { label: "Evaluate evidence", done: rows.length > 0 },
    { label: "Scorecards", done: opened },
    { label: "Compare", done: ranked.length > 1 },
    { label: "Human decision", done: ws.decisions.length > 0 },
  ];
  const stat = (n: number, l: string) => (<div className="panel p-4"><p className="font-mono text-3xl text-fg">{n}</p><p className="mt-1 text-xs text-muted">{l}</p></div>);
  const allClaims = ws.candidates.flatMap((c) => c.claims);

  const cohortGaps = useMemo(() => {
    if (!active || active.rubric.kind === "faculty" || vacancyCandidates.length === 0) return [];
    return active.rubric.required.map((s) => ({ skill: s, pct: Math.round((vacancyCandidates.filter((c) => c.evidencedSkills.includes(s)).length / vacancyCandidates.length) * 100) }));
  }, [active, vacancyCandidates]);

  return (
    <div className="min-h-screen">
      <header className="border-b border-line bg-surface/90">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-4 sm:px-6">
          <div className="flex items-center gap-3">
            <Logo href="/" />
            <span className="rounded border border-warn/30 bg-warn/[0.07] px-1.5 py-px text-xs font-medium text-warn">Demo, synthetic data</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
          <Link href="/login" className="btn">Sign in</Link>
          <div role="tablist" aria-label="Workspace template" className="flex gap-2">
            {TEMPLATES.map((t) => (
              <button key={t.id} role="tab" aria-selected={ws.template === t.id} onClick={() => switchTemplate(t.id)}
                className={`rounded-md border px-3 py-1.5 text-left transition-colors ${ws.template === t.id ? "border-accent bg-accent-soft text-accent" : "border-line-strong bg-surface text-fg-2 hover:bg-sunken"}`}>
                <span className="block text-sm font-medium">{t.label}</span><span className="block text-xs text-muted">{t.sub}</span>
              </button>
            ))}
          </div>
          </div>
        </div>
        <nav aria-label="Sections" className="mx-auto flex max-w-7xl gap-1 overflow-x-auto px-4 sm:px-6">
          {NAV.map(({ id, label, icon: Icon }) => (
            <button key={id} onClick={() => setView(id)} aria-current={view === id ? "page" : undefined}
              className={`flex items-center gap-2 whitespace-nowrap border-b-2 px-3 py-2.5 text-sm transition ${view === id ? "border-accent text-fg" : "border-transparent text-muted hover:text-fg"}`}><Icon size={15} />{label}</button>
          ))}
        </nav>
      </header>

      <main className="mx-auto max-w-7xl space-y-6 px-4 pb-20 pt-6 sm:px-6">
        <p className="rounded-lg border border-line bg-surface px-4 py-2.5 text-xs text-muted" role="status">{browserStore.label}</p>

        {view === "dashboard" && (
          <>
            <section className="panel p-5">
              <h2 className="text-[17px] font-semibold text-fg">Try the workflow with synthetic candidates</h2>
              <p className="mt-1 max-w-3xl text-sm text-muted">Candidates never sign up. You upload resumes, ATS 2.0 checks project claims against public code, and you decide. Try the full workflow with fictional sample data in one click. No account, API keys or network needed. Organization workspaces check live GitHub repositories after sign-in.</p>
              <div className="mt-4 flex flex-wrap gap-2">
                <button className="btn btn-primary" onClick={loadSample}><Play size={15} />Load Sample Hiring Batch</button>
                <button className="btn" onClick={resetDemo}><RotateCcw size={15} />Reset Demo</button>
              </div>
            </section>
            <section aria-label="Progress"><Stepper steps={steps} /></section>
            <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {stat(ws.vacancies.length, "vacancies")}{stat(ws.candidates.length, "candidates")}
              {stat(allClaims.filter((x) => x.status !== "Unable to Verify").length, "claims checked against code")}{stat(ws.decisions.length, "human decisions logged")}
            </section>
            <p className="text-sm text-muted">The sample batch, scorecards and repository findings are computed in your browser by the same engine the workspaces use, over bundled synthetic repositories. Nothing here needs GitHub, Gemini or an account. Organization workspaces add sign-in, private resume storage and automatic processing.</p>
          </>
        )}

        {view === "vacancies" && <VacanciesView key={tpl.id} tpl={tpl} vacancies={vacancies} active={active} check={check} onSelect={(id) => patch({ activeVacancyId: id })} onCreate={createVacancy} setRubric={setRubric} onReset={() => active && setRubric(presetRubric(active.rubric.preset))} onJD={(jd) => active && updateVacancy(active.id, (v) => ({ ...v, jd }))} onExtract={() => active && setRubric(parseJD(active.jd, active.rubric))} />}

        {view === "candidates" && (
          <>
            {!active ? <div className="panel p-8 text-center text-sm text-muted">No vacancy in this template yet. <button className="underline" onClick={() => setView("vacancies")}>Create one</button> or <button className="underline" onClick={loadSample}>load the sample batch</button>.</div> : (
              <>
                <section className="panel flex flex-wrap items-center justify-between gap-3 p-4">
                  <div className="min-w-0">
                    <p className="label">Active vacancy</p>
                    <select aria-label="Active vacancy" value={active.id} onChange={(e) => patch({ activeVacancyId: e.target.value })} className="mt-1 max-w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-sm text-fg">
                      {vacancies.map((v) => <option key={v.id} value={v.id}>{v.title}</option>)}
                    </select>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button className="btn btn-primary" onClick={loadSample}><Play size={15} />Load Sample Hiring Batch</button>
                    <button className="btn" disabled={busy || !check?.ok} onClick={() => fileRef.current?.click()}><Upload size={15} />{busy ? "Parsing and auditing…" : "Upload PDF resumes"}</button>
                    <input ref={fileRef} type="file" accept=".pdf,.txt" multiple hidden onChange={(e) => onFiles(e.target.files)} aria-label="Upload resumes" />
                    <button className="btn" onClick={resetDemo}><RotateCcw size={15} />Reset Demo</button>
                  </div>
                  <p className="w-full text-xs text-subtle">PDFs are parsed in your browser. Only extracted text is sent for claim checks. Candidates never sign up.</p>
                  <div aria-live="polite" className="w-full">{notes.map((n) => <p key={n} className="text-xs text-warn">{n}</p>)}</div>
                </section>

                {!check?.ok && <div role="alert" className="rounded-lg border border-bad/40 bg-bad/10 p-4 text-sm text-bad">Scoring is paused: {check?.errors.join(" ")} <button className="ml-2 underline" onClick={() => setView("vacancies")}>Fix rubric</button></div>}

                <section aria-labelledby="lb" className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 id="lb" className="text-sm font-semibold text-fg">Ranked candidates for this vacancy</h2>
                    <div className="flex gap-2">
                      {ws.decisions.length > 0 && <button className="btn" onClick={exportDecisions}><Download size={15} />Export decisions</button>}
                    </div>
                  </div>
                  {rows.length === 0 ? <div className="panel p-10 text-center text-sm text-subtle">No candidates yet. Upload resumes or load the sample batch.</div> : (
                    <div className="panel scroll-thin overflow-x-auto">
                      <table className="w-full min-w-[780px] text-left text-sm">
                        <caption className="sr-only">Candidates ranked by score for {active.title}</caption>
                        <thead><tr className="border-b border-line text-[11px] uppercase tracking-wider text-subtle">
                          <th scope="col" className="w-12 py-2.5 pl-4 font-medium">Rank</th><th scope="col" className="py-2.5 font-medium">Candidate</th>
                          <th scope="col" className="py-2.5 font-medium">Score</th><th scope="col" className="py-2.5 font-medium">Potential</th>
                          <th scope="col" className="py-2.5 font-medium" title="Share of checkable claims backed by code">Consistency</th>
                          <th scope="col" className="py-2.5 font-medium">Confidence</th><th scope="col" className="py-2.5 font-medium">Decision</th>
                          <th scope="col" className="py-2.5 pr-4 font-medium"><span className="sr-only">Open</span></th>
                        </tr></thead>
                        <tbody>
                          {rows.map((r) => (
                            <tr key={r.c.id} className="border-b border-line last:border-0 hover:bg-sunken/50">
                              <td className="num py-3 pl-4 text-muted">{rankOf.get(r.c.id) ?? "-"}</td>
                              <td className="py-3"><span className="block font-medium text-fg">{r.c.name}</span><span className="block text-xs text-subtle">{r.c.archetype}{r.c.sample ? " · demo" : ""}</span></td>
                              <td className="py-3"><span className="num text-lg font-semibold text-fg">{r.sc.normalised ?? "-"}</span><span className="ml-1.5 text-xs text-muted">on {r.sc.weightCoverage}%</span>{!isRankable({ normalised: r.sc.normalised, coverage: r.sc.weightCoverage }) && <span className="block text-[11px] text-warn">limited evidence, not ranked</span>}</td>
                              <td className="py-3"><LevelBadge l={r.sc.potential} /></td>
                              <td className="py-3 font-mono text-fg-2">{r.sc.consistency ?? "n/a"}</td>
                              <td className="py-3 font-mono text-fg-2">{r.sc.confidence}</td>
                              <td className="py-3 text-fg-2">{latest(r.c.id)?.decision ?? <span className="text-subtle">pending</span>}</td>
                              <td className="whitespace-nowrap py-3 pr-4 text-right">
                                <button className="btn mr-2" onClick={() => { setOpen({ id: r.c.id, tab: "scorecard" }); setOpened(true); }} aria-label={`Open scorecard for ${r.c.name}`}>Open scorecard</button>
                                <button className="btn" onClick={() => { setOpen({ id: r.c.id, tab: "forensic" }); setOpened(true); }} aria-label={`View forensic report for ${r.c.name}`}>Forensic report</button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                  {rows.length > 0 && <p className="text-xs text-subtle">Scores belong to this vacancy&apos;s rubric and are not comparable with other vacancies.</p>}
                </section>

                {bars.length > 0 && active && (
                  <section className="panel p-5" aria-labelledby="perf">
                    <h2 id="perf" className="text-sm font-semibold text-fg">Candidate performance</h2>
                    <p className="mt-1 text-xs text-muted">Updates automatically from the assessments. Select a column to open that scorecard.</p>
                    <div className="mt-4"><PerformanceChart bars={bars} like={{ ok: likeOk, criteria: lfl.criteria, assessable: lfl.assessable }} scoreLabel={ws.template === "campus" ? "Readiness score" : "Assessment score"} onSelect={(id) => { setOpen({ id, tab: "scorecard" }); setOpened(true); }} /></div>
                  </section>
                )}

                {rows.length > 1 && active && (
                  <section aria-labelledby="cmp" className="space-y-2">
                    <h2 id="cmp" className="text-sm font-semibold text-fg">Criterion-by-criterion comparison</h2>
                    <div className="panel scroll-thin overflow-x-auto">
                      <table className="tbl">
                        <thead><tr><th>Criterion</th>{rows.map((r) => <th key={r.c.id} className="min-w-[110px] text-right">{r.c.name}</th>)}</tr></thead>
                        <tbody>
                          {active.rubric.items.map((it) => (
                            <tr key={it.id}>
                              <td><span className="text-fg">{it.label}</span> <span className="text-muted">({it.max})</span></td>
                              {rows.map((r) => {
                                const b = r.sc.breakdown.find((x) => x.id === it.id);
                                return <td key={r.c.id} className="text-right" title={b?.basis}>{!b ? <span className="text-subtle">-</span> : b.status === "scored" ? <span className="num text-fg">{b.score}<span className="text-muted">/{b.max}</span></span> : b.status === "pending" ? <span className="text-muted">Pending</span> : <span className="text-subtle">Not available</span>}</td>;
                              })}
                            </tr>
                          ))}
                          <tr className="bg-sunken/40"><td className="font-medium text-fg">Score (coverage)</td>{rows.map((r) => <td key={r.c.id} className="num text-right font-medium text-fg">{r.sc.normalised ?? "-"} <span className="font-normal text-muted">({r.sc.weightCoverage}%)</span></td>)}</tr>
                          {likeOk && <tr><td className="text-fg">Like-for-like score <span className="text-muted">({lfl.assessable} shared points)</span></td>{rows.map((r) => { const i = ranked.indexOf(r); return <td key={r.c.id} className="num text-right text-fg">{i >= 0 ? lfl.scores[i] : <span className="text-subtle">-</span>}</td>; })}</tr>}
                        </tbody>
                      </table>
                    </div>
                    <p className="text-xs text-subtle">Not available means the information was missing and is excluded from that candidate&apos;s total, not scored as zero. Pending criteria wait for a reviewer.</p>
                  </section>
                )}

                {ws.template === "campus" && cohortGaps.length > 0 && (
                  <section className="panel p-5" aria-labelledby="gaps">
                    <h2 id="gaps" className="text-sm font-semibold text-fg">Cohort skill gaps and role readiness</h2>
                    <p className="mt-1 text-xs text-subtle">Share of this batch with each required skill evidenced in code, not just listed.</p>
                    <div className="mt-4 grid gap-4 sm:grid-cols-2">
                      <ul className="space-y-3">
                        {cohortGaps.map((g) => (
                          <li key={g.skill}><div className="mb-1 flex justify-between text-xs"><span className="text-fg-2">{g.skill}</span><span className="font-mono text-muted">{g.pct}%</span></div>
                            <div className="h-1.5 rounded bg-sunken"><div className={`h-full rounded ${g.pct >= 60 ? "bg-ok" : g.pct >= 30 ? "bg-warn" : "bg-bad"}`} style={{ width: `${g.pct}%` }} /></div></li>
                        ))}
                      </ul>
                      <div className="text-sm text-fg-2">
                        <p className="label mb-2">Readiness distribution</p>
                        <ul className="space-y-1.5">{(["High Demonstrated Readiness", "Strong Potential", "Developing Potential", "Limited Alignment", "Insufficient Evidence"] as const).map((l) => <li key={l} className="flex justify-between"><span>{l}</span><span className="font-mono">{rows.filter((r) => r.sc.potential === l).length}</span></li>)}</ul>
                        {cohortGaps.some((g) => g.pct < 40) && <p className="mt-3 text-xs text-muted">Suggested training focus: {cohortGaps.filter((g) => g.pct < 40).map((g) => g.skill).join(", ")}.</p>}
                      </div>
                    </div>
                  </section>
                )}
              </>
            )}
          </>
        )}

        {view === "lab" && (
          <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
            <LiveCheck />
            <section className="panel h-fit p-5">
              <h2 className="text-sm font-semibold text-fg">Safeguards</h2>
              <ul className="mt-3 space-y-2 text-xs leading-relaxed text-muted">
                <li>Static analysis only. Candidate code is never executed.</li>
                <li>Only <Chip>https://github.com/owner/repo</Chip> is accepted. Requests are built from validated owner and repo names, and redirects are limited to api.github.com.</li>
                <li>One repository per request, with caps on files, bytes, requests and time.</li>
                <li>Every cited path must exist in the repository tree, and every excerpt must occur in the retrieved file. Otherwise the finding is downgraded.</li>
                <li>Resume and repository text is treated as untrusted data in AI prompts. AI output is schema-validated and cross-checked, with rule-based fallback.</li>
                <li>No automatic rejection. Every decision is a logged human choice.</li>
              </ul>
            </section>
          </div>
        )}
      </main>

      {open && openRow && active && (
        <ScorecardDrawer key={`${open.id}-${open.tab}`} c={openRow.c} sc={openRow.sc} rubric={active.rubric} vacancyTitle={active.title} decisions={ws.decisions} initialTab={open.tab}
          onClose={() => setOpen(null)} onDecide={(d: Decision) => setWs((s) => ({ ...s, decisions: [...s.decisions, d] }))} onAnalyze={(url) => analyze(open.id, url)} />
      )}
    </div>
  );
}

function VacanciesView(p: {
  tpl: (typeof TEMPLATES)[number]; vacancies: Vacancy[]; active: Vacancy | null; check: ReturnType<typeof validateRubric> | null;
  onSelect: (id: string) => void; onCreate: (title: string, preset: PresetId, jd: string) => void; setRubric: (r: Rubric) => void;
  onReset: () => void; onJD: (jd: string) => void; onExtract: () => void;
}) {
  const [title, setTitle] = useState("");
  const [preset, setPreset] = useState<PresetId>(p.tpl.presets[0]);
  const [jd, setJd] = useState("");
  const a = p.active;
  const upd = (id: string, max: number) => a && p.setRubric({ ...a.rubric, items: a.rubric.items.map((i) => (i.id === id ? { ...i, max: Math.max(0, Math.floor(max) || 0) } : i)) });
  const rm = (k: "required" | "preferred", s: string) => a && p.setRubric({ ...a.rubric, [k]: a.rubric[k].filter((x) => x !== s) });
  const add = (k: "required" | "preferred", s: string) => a && s.trim() && !a.rubric[k].includes(s.trim()) && p.setRubric({ ...a.rubric, [k]: [...a.rubric[k], s.trim()] });
  return (
    <div className="grid gap-6 lg:grid-cols-[360px_minmax(0,1fr)]">
      <div className="space-y-6">
        <section className="panel p-5" aria-labelledby="vl">
          <h2 id="vl" className="text-sm font-semibold text-fg">{p.tpl.label} vacancies</h2>
          <ul className="mt-3 space-y-2">
            {p.vacancies.length === 0 && <li className="text-sm text-subtle">None yet.</li>}
            {p.vacancies.map((v) => (
              <li key={v.id}><button onClick={() => p.onSelect(v.id)} aria-current={a?.id === v.id}
                className={`w-full rounded-lg border px-3 py-2.5 text-left text-sm ${a?.id === v.id ? "border-accent text-fg" : "border-line text-fg-2 hover:bg-sunken"}`}>
                {v.title}<span className="block text-xs text-subtle">{PRESET_LABELS[v.rubric.preset]}{v.sample ? " · demo" : ""}</span></button></li>
            ))}
          </ul>
        </section>
        <section className="panel p-5" aria-labelledby="nv">
          <h2 id="nv" className="text-sm font-semibold text-fg">Create vacancy</h2>
          <div className="mt-3 grid gap-3">
            <label className="grid gap-1 text-xs text-muted">Title<input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Backend Engineer" className="rounded-lg border border-line-strong bg-surface px-3 py-2 text-sm text-fg" /></label>
            <label className="grid gap-1 text-xs text-muted">Rubric preset
              <select value={preset} onChange={(e) => setPreset(e.target.value as PresetId)} className="rounded-lg border border-line-strong bg-surface px-3 py-2 text-sm text-fg">{p.tpl.presets.map((x) => <option key={x} value={x}>{PRESET_LABELS[x]}</option>)}</select></label>
            <label className="grid gap-1 text-xs text-muted">Job description (paste, optional)
              <textarea value={jd} onChange={(e) => setJd(e.target.value)} rows={5} placeholder={"Requirements\nReact, Node.js, SQL\nNice to have\nDocker"} className="rounded-lg border border-line-strong bg-surface px-3 py-2 font-mono text-sm text-fg" /></label>
            <button className="btn btn-primary w-fit" onClick={() => { p.onCreate(title, preset, jd); setTitle(""); setJd(""); }}>Create vacancy</button>
          </div>
        </section>
      </div>

      <section className="panel p-5" aria-labelledby="rb">
        {!a ? <p className="text-sm text-subtle">Create or select a vacancy to configure its rubric.</p> : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div><h2 id="rb" className="text-sm font-semibold text-fg">Rubric: {a.title}</h2><p className="text-xs text-subtle">{PRESET_LABELS[a.rubric.preset]}</p></div>
              <span className={`font-mono text-sm ${p.check?.ok ? "text-ok" : "text-bad"}`}>weights {p.check?.total}/100</span>
            </div>
            {!p.check?.ok && <p role="alert" className="mt-3 rounded-lg border border-bad/40 bg-bad/10 p-3 text-sm text-bad">{p.check?.errors.join(" ")} Scoring is paused until the weights total exactly 100.</p>}
            <label className="mt-4 grid gap-1 text-xs text-muted">Job description
              <textarea value={a.jd} onChange={(e) => p.onJD(e.target.value)} rows={4} className="rounded-lg border border-line-strong bg-surface px-3 py-2 font-mono text-sm text-fg" /></label>
            <div className="mt-2 flex gap-2"><button className="btn" onClick={p.onExtract}>Extract skills from JD</button><button className="btn" onClick={p.onReset}>Reset to preset</button></div>
            <div className="mt-5 grid gap-4 sm:grid-cols-2">
              {(["required", "preferred"] as const).map((k) => (
                <div key={k}><p className="label mb-1.5">{k} skills</p>
                  <div className="flex flex-wrap gap-1.5">
                    {a.rubric[k].map((s) => <button key={s} onClick={() => rm(k, s)} aria-label={`Remove ${s}`} className="rounded-md border border-line-strong px-2 py-0.5 text-xs text-fg hover:border-bad hover:text-bad">{s} ×</button>)}
                    <input aria-label={`Add ${k} skill`} placeholder="+ add" className="w-20 rounded-md border border-line bg-transparent px-2 py-0.5 text-xs" onKeyDown={(e) => { if (e.key === "Enter") { add(k, e.currentTarget.value); e.currentTarget.value = ""; } }} />
                  </div></div>
              ))}
            </div>
            <div className="mt-5 grid gap-2 sm:grid-cols-2">
              {a.rubric.items.map((i) => (
                <label key={i.id} className="flex items-center justify-between gap-3 rounded-lg border border-line px-3 py-2 text-sm text-fg-2">
                  <span>{i.label}</span>
                  <input type="number" min={0} max={100} value={i.max} onChange={(e) => upd(i.id, parseInt(e.target.value, 10))} aria-label={`${i.label} points`} className="w-16 rounded border border-line-strong bg-surface px-2 py-1 text-right font-mono text-sm" />
                </label>
              ))}
            </div>
            <p className="mt-3 text-xs text-subtle">Items marked practical, interview or demo are human-assessed and are excluded from the document-based total until a person scores them.</p>
            <p className="mt-1 text-xs text-subtle">{DECISIONS.length} decision outcomes are available per candidate; scores never trigger them.</p>
          </>
        )}
      </section>
    </div>
  );
}

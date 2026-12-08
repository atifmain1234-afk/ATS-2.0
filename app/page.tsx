"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { LayoutDashboard, Briefcase, Users, FlaskConical, Upload, RotateCcw, Play, GitCompare, Download, ShieldCheck } from "lucide-react";
import { DECISIONS, type Candidate, type Decision, type PresetId, type Rubric, type Scorecard, type Template, type Vacancy } from "@/lib/types";
import { sampleWorkspace } from "@/lib/sample";
import { PRESET_LABELS, jdTitle, parseJD, presetRubric, validateRubric } from "@/lib/rubrics";
import { scoreCandidate } from "@/lib/scoring";
import { byRank, isRankable } from "@/lib/engine/compare";
import { analyzeRepoFor, buildCandidate } from "@/lib/resume";
import { EMPTY_STATE, browserStore, type WorkspaceState } from "@/lib/store";
import { Chip, LevelBadge } from "@/components/ui";
import ScorecardDrawer from "@/components/ScorecardDrawer";
import Compare from "@/components/Compare";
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
  const [cmp, setCmp] = useState<string[]>([]);
  const [showCmp, setShowCmp] = useState(false);
  const [opened, setOpened] = useState(false);
  const [compared, setCompared] = useState(false);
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
  const openRow = open ? rows.find((r) => r.c.id === open.id) : undefined;
  const cmpRows = cmp.map((id) => rows.find((r) => r.c.id === id)).filter(Boolean) as typeof rows;

  const patch = (p: Partial<WorkspaceState>) => setWs((s) => ({ ...s, ...p }));
  const updateVacancy = (id: string, fn: (v: Vacancy) => Vacancy) => setWs((s) => ({ ...s, vacancies: s.vacancies.map((v) => (v.id === id ? fn(v) : v)) }));
  const setRubric = (r: Rubric) => active && updateVacancy(active.id, (v) => ({ ...v, rubric: r }));

  function loadSample() {
    const s = sampleWorkspace();
    setWs({ template: ws.template, vacancies: s.vacancies, candidates: s.candidates, decisions: [], activeVacancyId: s.vacancies.find((v) => v.template === ws.template)?.id ?? null });
    setCmp([]); setNotes(["Loaded 3 demo vacancies with 7 cached candidate records. All people and repositories are fictional."]); setOpened(false); setCompared(false);
    setView("candidates");
  }
  function resetDemo() {
    browserStore.clear(); setWs(EMPTY_STATE); setCmp([]); setNotes([]); setOpen(null); setOpened(false); setCompared(false); setView("dashboard");
  }
  function switchTemplate(t: Template) {
    const first = ws.vacancies.find((v) => v.template === t);
    patch({ template: t, activeVacancyId: first?.id ?? null }); setCmp([]);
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

  const toggleCmp = (id: string) => setCmp((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p.slice(-1), id]));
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
    { label: "Compare", done: compared },
    { label: "Human decision", done: ws.decisions.length > 0 },
  ];
  const stat = (n: number, l: string) => (<div className="panel p-4"><p className="font-mono text-3xl text-white">{n}</p><p className="mt-1 text-xs text-neutral-400">{l}</p></div>);
  const allClaims = ws.candidates.flatMap((c) => c.claims);

  const cohortGaps = useMemo(() => {
    if (!active || active.rubric.kind === "faculty" || vacancyCandidates.length === 0) return [];
    return active.rubric.required.map((s) => ({ skill: s, pct: Math.round((vacancyCandidates.filter((c) => c.evidencedSkills.includes(s)).length / vacancyCandidates.length) * 100) }));
  }, [active, vacancyCandidates]);

  return (
    <div className="min-h-screen">
      <header className="border-b border-ink-700 bg-ink-950/90">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-4 sm:px-6">
          <div className="flex items-center gap-3">
            <ShieldCheck className="text-white" size={26} aria-hidden />
            <div><h1 className="text-xl font-semibold leading-tight tracking-tight text-white">ATS 2.0</h1><p className="text-xs text-neutral-500">Evidence-based recruitment and placement intelligence</p></div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
          <Link href="/orgs" className="btn">Organization sign-in</Link>
          <div role="tablist" aria-label="Workspace template" className="flex gap-2">
            {TEMPLATES.map((t) => (
              <button key={t.id} role="tab" aria-selected={ws.template === t.id} onClick={() => switchTemplate(t.id)}
                className={`rounded-lg border px-3.5 py-2 text-left transition ${ws.template === t.id ? "border-white bg-white text-ink-950" : "border-ink-600 bg-ink-900 text-neutral-300 hover:bg-ink-800"}`}>
                <span className="block text-sm font-medium">{t.label}</span><span className={`block text-[11px] ${ws.template === t.id ? "text-neutral-600" : "text-neutral-500"}`}>{t.sub}</span>
              </button>
            ))}
          </div>
          </div>
        </div>
        <nav aria-label="Sections" className="mx-auto flex max-w-7xl gap-1 overflow-x-auto px-4 sm:px-6">
          {NAV.map(({ id, label, icon: Icon }) => (
            <button key={id} onClick={() => setView(id)} aria-current={view === id ? "page" : undefined}
              className={`flex items-center gap-2 whitespace-nowrap border-b-2 px-3 py-2.5 text-sm transition ${view === id ? "border-white text-white" : "border-transparent text-neutral-400 hover:text-neutral-200"}`}><Icon size={15} />{label}</button>
          ))}
        </nav>
      </header>

      <main className="mx-auto max-w-7xl space-y-6 px-4 pb-20 pt-6 sm:px-6">
        <p className="rounded-lg border border-ink-700 bg-ink-900 px-4 py-2.5 text-xs text-neutral-400" role="status">{browserStore.label}</p>

        {view === "dashboard" && (
          <>
            <section className="panel p-5">
              <h2 className="text-base font-semibold text-white">Evaluate demonstrated evidence, not merely written claims</h2>
              <p className="mt-1 max-w-3xl text-sm text-neutral-400">Candidates never sign up. You upload resumes, ATS 2.0 checks project claims against public code, and you decide. Try the full workflow with fictional sample data in one click. No account, API keys or network needed. Live GitHub analysis requires signing in when organization accounts are enabled.</p>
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
            <section className="panel p-5">
              <h2 className="text-sm font-semibold text-white">How this build works</h2>
              <ul className="mt-2 grid gap-2 text-sm text-neutral-400 sm:grid-cols-2">
                <li><Chip tone="ok">Cached demo</Chip> Sample batch, scorecards, forensic reports and comparison. Works offline.</li>
                <li><Chip tone="ok">Live</Chip> PDF parsing (in your browser) and the GitHub forensic engine for any public repository.</li>
                <li><Chip>Optional</Chip> Gemini for claim extraction and questions. Off unless a server key is set. Rules are used otherwise.</li>
                <li><Chip>Organizations</Chip> Shared database, staff sign-in, private resume storage and persisted evaluations live under Organization sign-in. DOCX and OCR are not built; see the README.</li>
              </ul>
            </section>
          </>
        )}

        {view === "vacancies" && <VacanciesView key={tpl.id} tpl={tpl} vacancies={vacancies} active={active} check={check} onSelect={(id) => patch({ activeVacancyId: id })} onCreate={createVacancy} setRubric={setRubric} onReset={() => active && setRubric(presetRubric(active.rubric.preset))} onJD={(jd) => active && updateVacancy(active.id, (v) => ({ ...v, jd }))} onExtract={() => active && setRubric(parseJD(active.jd, active.rubric))} />}

        {view === "candidates" && (
          <>
            {!active ? <div className="panel p-8 text-center text-sm text-neutral-400">No vacancy in this template yet. <button className="underline" onClick={() => setView("vacancies")}>Create one</button> or <button className="underline" onClick={loadSample}>load the sample batch</button>.</div> : (
              <>
                <section className="panel flex flex-wrap items-center justify-between gap-3 p-4">
                  <div className="min-w-0">
                    <p className="label">Active vacancy</p>
                    <select aria-label="Active vacancy" value={active.id} onChange={(e) => { patch({ activeVacancyId: e.target.value }); setCmp([]); }} className="mt-1 max-w-full rounded-lg border border-ink-600 bg-ink-950 px-3 py-2 text-sm text-white">
                      {vacancies.map((v) => <option key={v.id} value={v.id}>{v.title}</option>)}
                    </select>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button className="btn btn-primary" onClick={loadSample}><Play size={15} />Load Sample Hiring Batch</button>
                    <button className="btn" disabled={busy || !check?.ok} onClick={() => fileRef.current?.click()}><Upload size={15} />{busy ? "Parsing and auditing…" : "Upload PDF resumes"}</button>
                    <input ref={fileRef} type="file" accept=".pdf,.txt" multiple hidden onChange={(e) => onFiles(e.target.files)} aria-label="Upload resumes" />
                    <button className="btn" onClick={resetDemo}><RotateCcw size={15} />Reset Demo</button>
                  </div>
                  <p className="w-full text-xs text-neutral-500">PDFs are parsed in your browser. Only extracted text is sent for claim checks. Candidates never sign up.</p>
                  <div aria-live="polite" className="w-full">{notes.map((n) => <p key={n} className="text-xs text-warn">{n}</p>)}</div>
                </section>

                {!check?.ok && <div role="alert" className="rounded-lg border border-bad/40 bg-bad/10 p-4 text-sm text-bad">Scoring is paused: {check?.errors.join(" ")} <button className="ml-2 underline" onClick={() => setView("vacancies")}>Fix rubric</button></div>}

                <section aria-labelledby="lb" className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 id="lb" className="text-sm font-semibold text-white">Ranked candidates for this vacancy</h2>
                    <div className="flex gap-2">
                      <button className="btn" disabled={cmp.length !== 2} onClick={() => { setShowCmp(true); setCompared(true); }}><GitCompare size={15} />Compare candidates ({cmp.length}/2)</button>
                      {ws.decisions.length > 0 && <button className="btn" onClick={exportDecisions}><Download size={15} />Export decisions</button>}
                    </div>
                  </div>
                  {rows.length === 0 ? <div className="panel p-10 text-center text-sm text-neutral-500">No candidates yet. Upload resumes or load the sample batch.</div> : (
                    <div className="panel scroll-thin overflow-x-auto">
                      <table className="w-full min-w-[780px] text-left text-sm">
                        <caption className="sr-only">Candidates ranked by score for {active.title}</caption>
                        <thead><tr className="border-b border-ink-700 text-[11px] uppercase tracking-wider text-neutral-500">
                          <th scope="col" className="w-10 py-2.5 pl-4 font-medium"><span className="sr-only">Compare</span></th>
                          <th scope="col" className="py-2.5 font-medium">#</th><th scope="col" className="py-2.5 font-medium">Candidate</th>
                          <th scope="col" className="py-2.5 font-medium">Score</th><th scope="col" className="py-2.5 font-medium">Potential</th>
                          <th scope="col" className="py-2.5 font-medium" title="Share of checkable claims backed by code">Consistency</th>
                          <th scope="col" className="py-2.5 font-medium">Confidence</th><th scope="col" className="py-2.5 font-medium">Decision</th>
                          <th scope="col" className="py-2.5 pr-4 font-medium"><span className="sr-only">Open</span></th>
                        </tr></thead>
                        <tbody>
                          {rows.map((r, i) => (
                            <tr key={r.c.id} className="border-b border-ink-800 last:border-0 hover:bg-ink-800/50">
                              <td className="py-3 pl-4"><input type="checkbox" checked={cmp.includes(r.c.id)} onChange={() => toggleCmp(r.c.id)} aria-label={`Select ${r.c.name} for comparison`} /></td>
                              <td className="py-3 font-mono text-neutral-500">{i + 1}</td>
                              <td className="py-3"><span className="block font-medium text-white">{r.c.name}</span><span className="block text-xs text-neutral-500">{r.c.archetype}{r.c.sample ? " · demo" : ""}</span></td>
                              <td className="py-3"><span className="font-mono text-lg text-white">{r.sc.total}</span><span className="ml-1.5 text-xs text-neutral-400">on {r.sc.weightCoverage}%</span>{!isRankable({ normalised: r.sc.normalised, coverage: r.sc.weightCoverage }) && <span className="block text-[11px] text-warn">limited evidence, not ranked</span>}</td>
                              <td className="py-3"><LevelBadge l={r.sc.potential} /></td>
                              <td className="py-3 font-mono text-neutral-300">{r.sc.consistency ?? "n/a"}</td>
                              <td className="py-3 font-mono text-neutral-300">{r.sc.confidence}</td>
                              <td className="py-3 text-neutral-300">{latest(r.c.id)?.decision ?? <span className="text-neutral-600">pending</span>}</td>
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
                  {rows.length > 0 && <p className="text-xs text-neutral-500">Scores belong to this vacancy&apos;s rubric and are not comparable with other vacancies.</p>}
                </section>

                {ws.template === "campus" && cohortGaps.length > 0 && (
                  <section className="panel p-5" aria-labelledby="gaps">
                    <h2 id="gaps" className="text-sm font-semibold text-white">Cohort skill gaps and role readiness</h2>
                    <p className="mt-1 text-xs text-neutral-500">Share of this batch with each required skill evidenced in code, not just listed.</p>
                    <div className="mt-4 grid gap-4 sm:grid-cols-2">
                      <ul className="space-y-3">
                        {cohortGaps.map((g) => (
                          <li key={g.skill}><div className="mb-1 flex justify-between text-xs"><span className="text-neutral-300">{g.skill}</span><span className="font-mono text-neutral-400">{g.pct}%</span></div>
                            <div className="h-1.5 rounded bg-ink-700"><div className={`h-full rounded ${g.pct >= 60 ? "bg-ok" : g.pct >= 30 ? "bg-warn" : "bg-bad"}`} style={{ width: `${g.pct}%` }} /></div></li>
                        ))}
                      </ul>
                      <div className="text-sm text-neutral-300">
                        <p className="label mb-2">Readiness distribution</p>
                        <ul className="space-y-1.5">{(["High Demonstrated Readiness", "Strong Potential", "Developing Potential", "Limited Alignment", "Insufficient Evidence"] as const).map((l) => <li key={l} className="flex justify-between"><span>{l}</span><span className="font-mono">{rows.filter((r) => r.sc.potential === l).length}</span></li>)}</ul>
                        {cohortGaps.some((g) => g.pct < 40) && <p className="mt-3 text-xs text-neutral-400">Suggested training focus: {cohortGaps.filter((g) => g.pct < 40).map((g) => g.skill).join(", ")}.</p>}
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
              <h2 className="text-sm font-semibold text-white">Safeguards</h2>
              <ul className="mt-3 space-y-2 text-xs leading-relaxed text-neutral-400">
                <li>Static analysis only. Candidate code is never executed.</li>
                <li>Only <Chip>https://github.com/owner/repo</Chip> is accepted. Requests are built from validated owner and repo names, and redirects are limited to api.github.com.</li>
                <li>One repository per request, with caps on files, bytes, requests and time.</li>
                <li>Every cited path must exist in the repository tree, and every excerpt must occur in the retrieved file. Otherwise the finding is downgraded.</li>
                <li>Resume and repository text is treated as untrusted data in AI prompts. AI output is schema-validated and cross-checked, with rule-based fallback.</li>
                <li>AI-assistance signals are context. No AI percentage and no automatic deductions.</li>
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
      {showCmp && cmpRows.length === 2 && active && <Compare a={cmpRows[0].c} b={cmpRows[1].c} sa={cmpRows[0].sc} sb={cmpRows[1].sc} vacancyTitle={active.title} onClose={() => setShowCmp(false)} />}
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
          <h2 id="vl" className="text-sm font-semibold text-white">{p.tpl.label} vacancies</h2>
          <ul className="mt-3 space-y-2">
            {p.vacancies.length === 0 && <li className="text-sm text-neutral-500">None yet.</li>}
            {p.vacancies.map((v) => (
              <li key={v.id}><button onClick={() => p.onSelect(v.id)} aria-current={a?.id === v.id}
                className={`w-full rounded-lg border px-3 py-2.5 text-left text-sm ${a?.id === v.id ? "border-white text-white" : "border-ink-700 text-neutral-300 hover:bg-ink-800"}`}>
                {v.title}<span className="block text-xs text-neutral-500">{PRESET_LABELS[v.rubric.preset]}{v.sample ? " · demo" : ""}</span></button></li>
            ))}
          </ul>
        </section>
        <section className="panel p-5" aria-labelledby="nv">
          <h2 id="nv" className="text-sm font-semibold text-white">Create vacancy</h2>
          <div className="mt-3 grid gap-3">
            <label className="grid gap-1 text-xs text-neutral-400">Title<input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Backend Engineer" className="rounded-lg border border-ink-600 bg-ink-950 px-3 py-2 text-sm text-white" /></label>
            <label className="grid gap-1 text-xs text-neutral-400">Rubric preset
              <select value={preset} onChange={(e) => setPreset(e.target.value as PresetId)} className="rounded-lg border border-ink-600 bg-ink-950 px-3 py-2 text-sm text-white">{p.tpl.presets.map((x) => <option key={x} value={x}>{PRESET_LABELS[x]}</option>)}</select></label>
            <label className="grid gap-1 text-xs text-neutral-400">Job description (paste, optional)
              <textarea value={jd} onChange={(e) => setJd(e.target.value)} rows={5} placeholder={"Requirements\nReact, Node.js, SQL\nNice to have\nDocker"} className="rounded-lg border border-ink-600 bg-ink-950 px-3 py-2 font-mono text-sm text-white" /></label>
            <button className="btn btn-primary w-fit" onClick={() => { p.onCreate(title, preset, jd); setTitle(""); setJd(""); }}>Create vacancy</button>
          </div>
        </section>
      </div>

      <section className="panel p-5" aria-labelledby="rb">
        {!a ? <p className="text-sm text-neutral-500">Create or select a vacancy to configure its rubric.</p> : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div><h2 id="rb" className="text-sm font-semibold text-white">Rubric: {a.title}</h2><p className="text-xs text-neutral-500">{PRESET_LABELS[a.rubric.preset]}</p></div>
              <span className={`font-mono text-sm ${p.check?.ok ? "text-ok" : "text-bad"}`}>weights {p.check?.total}/100</span>
            </div>
            {!p.check?.ok && <p role="alert" className="mt-3 rounded-lg border border-bad/40 bg-bad/10 p-3 text-sm text-bad">{p.check?.errors.join(" ")} Scoring is paused until the weights total exactly 100.</p>}
            <label className="mt-4 grid gap-1 text-xs text-neutral-400">Job description
              <textarea value={a.jd} onChange={(e) => p.onJD(e.target.value)} rows={4} className="rounded-lg border border-ink-600 bg-ink-950 px-3 py-2 font-mono text-sm text-white" /></label>
            <div className="mt-2 flex gap-2"><button className="btn" onClick={p.onExtract}>Extract skills from JD</button><button className="btn" onClick={p.onReset}>Reset to preset</button></div>
            <div className="mt-5 grid gap-4 sm:grid-cols-2">
              {(["required", "preferred"] as const).map((k) => (
                <div key={k}><p className="label mb-1.5">{k} skills</p>
                  <div className="flex flex-wrap gap-1.5">
                    {a.rubric[k].map((s) => <button key={s} onClick={() => rm(k, s)} aria-label={`Remove ${s}`} className="rounded-md border border-ink-600 px-2 py-0.5 text-xs text-neutral-200 hover:border-bad hover:text-bad">{s} ×</button>)}
                    <input aria-label={`Add ${k} skill`} placeholder="+ add" className="w-20 rounded-md border border-ink-700 bg-transparent px-2 py-0.5 text-xs" onKeyDown={(e) => { if (e.key === "Enter") { add(k, e.currentTarget.value); e.currentTarget.value = ""; } }} />
                  </div></div>
              ))}
            </div>
            <div className="mt-5 grid gap-2 sm:grid-cols-2">
              {a.rubric.items.map((i) => (
                <label key={i.id} className="flex items-center justify-between gap-3 rounded-lg border border-ink-700 px-3 py-2 text-sm text-neutral-300">
                  <span>{i.label}</span>
                  <input type="number" min={0} max={100} value={i.max} onChange={(e) => upd(i.id, parseInt(e.target.value, 10))} aria-label={`${i.label} points`} className="w-16 rounded border border-ink-600 bg-ink-950 px-2 py-1 text-right font-mono text-sm" />
                </label>
              ))}
            </div>
            <p className="mt-3 text-xs text-neutral-500">Items marked practical, interview or demo are human-assessed and are excluded from the document-based total until a person scores them.</p>
            <p className="mt-1 text-xs text-neutral-500">{DECISIONS.length} decision outcomes are available per candidate; scores never trigger them.</p>
          </>
        )}
      </section>
    </div>
  );
}

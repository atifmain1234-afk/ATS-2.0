import Link from "next/link";
import { Logo } from "@/components/brand/Logo";
import { sampleWorkspace } from "@/lib/sample";
import { scoreCandidate } from "@/lib/scoring";

export const metadata = { title: { absolute: "ATS 2.0: evaluate evidence, not just resumes" } };

/** A real preview: the demo's synthetic candidates, scored by the same engine the workspaces use. */
function preview() {
  const w = sampleWorkspace();
  const vac = w.vacancies.find((v) => v.id === "v-corp")!;
  return {
    title: vac.title.replace(/ \(demo vacancy\)$/, ""),
    rows: w.candidates.filter((c) => c.vacancyId === vac.id)
      .map((c) => ({ name: c.name, s: scoreCandidate(c, vac.rubric) }))
      .sort((a, b) => (b.s.normalised ?? 0) - (a.s.normalised ?? 0)),
  };
}

const POINTS = [
  { title: "Evidence-based resume assessment", body: "Project claims are checked against the candidate's own public code, pinned to one commit. Each finding cites the file and line, and says plainly what could not be verified." },
  { title: "Transparent, explainable scoring", body: "Every criterion shows its points and the evidence behind them. Missing information is left out of the total, never scored as zero, and coverage is shown next to every score." },
  { title: "Corporate and campus workflows", body: "Recruitment teams, placement cells and faculty-hiring committees use the same assessment with their own criteria and wording." },
];

const STEPS = ["Create a vacancy", "Upload resumes", "Automatic assessment", "Review and compare", "Record a human decision"];

export default function Landing() {
  const p = preview();
  const H = 132, top = 10, base = H - 22;
  return (
    <div className="min-h-screen">
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <Logo />
          <nav aria-label="Main" className="flex items-center gap-1 text-sm">
            <Link href="/demo" className="btn btn-ghost">Demo</Link>
            <Link href="/login" className="btn">Sign in</Link>
          </nav>
        </div>
      </header>

      <main>
        <section className="mx-auto grid max-w-6xl items-center gap-12 px-4 py-16 sm:px-6 lg:grid-cols-[1fr_520px] lg:py-24">
          <div>
            <h1 className="max-w-xl text-[40px] font-semibold leading-[1.08] tracking-[-0.025em] text-fg sm:text-[52px]">Evaluate evidence, not just resumes.</h1>
            <p className="mt-5 max-w-lg text-lg leading-relaxed text-fg-2">An evidence-first recruitment and talent assessment platform for companies and educational institutions.</p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link href="/guest" className="btn btn-primary px-5 py-2.5 text-[15px]">Launch workspace</Link>
              <Link href="/demo" className="btn px-5 py-2.5 text-[15px]">Explore demo</Link>
            </div>
            <p className="mt-5 text-sm text-muted">Candidates never sign up. The demo uses synthetic data and needs no account.</p>
          </div>

          <figure className="panel overflow-hidden shadow-pop" aria-label="Preview of a vacancy dashboard with demonstration data">
            <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
              <p className="text-sm font-medium text-fg">{p.title}</p>
              <span className="rounded border border-warn/30 bg-warn/[0.07] px-1.5 py-px text-xs font-medium text-warn">Demonstration data</span>
            </div>
            <div className="px-4 pt-4">
              <svg viewBox="0 0 480 132" className="block h-auto w-full" role="img" aria-label={`Scores: ${p.rows.map((r) => `${r.name} ${r.s.normalised}`).join(", ")}`}>
                <defs>
                  <pattern id="lp-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                    <rect width="6" height="6" fill="rgb(var(--accent) / 0.18)" /><line x1="0" y1="0" x2="0" y2="6" stroke="rgb(var(--accent))" strokeWidth="2.2" />
                  </pattern>
                </defs>
                {[0, 50, 100].map((t) => <line key={t} x1="0" x2="480" y1={base - (t / 100) * (base - top)} y2={base - (t / 100) * (base - top)} stroke="rgb(var(--line))" strokeDasharray={t ? "3 3" : undefined} />)}
                {p.rows.map((r, i) => {
                  const v = r.s.normalised ?? 0;
                  const x = 40 + i * 150;
                  const y = base - (v / 100) * (base - top);
                  const provisional = r.s.breakdown.some((b) => b.status !== "scored");
                  return (
                    <g key={r.name}>
                      <rect x={x} y={y} width="56" height={base - y} rx="3" fill={provisional ? "url(#lp-hatch)" : "rgb(var(--accent))"} stroke="rgb(var(--accent))" />
                      <text x={x + 28} y={y - 5} textAnchor="middle" fontSize="12" fontWeight="600" fill="rgb(var(--fg))">{v}</text>
                      <text x={x + 28} y={H - 6} textAnchor="middle" fontSize="11" fill="rgb(var(--fg-2))">{r.name.split(" ")[0]}</text>
                    </g>
                  );
                })}
              </svg>
            </div>
            <table className="tbl mt-2 border-t border-line">
              <thead><tr><th>Candidate</th><th className="text-right">Score</th><th className="text-right">Coverage</th></tr></thead>
              <tbody>
                {p.rows.map((r) => (
                  <tr key={r.name}>
                    <td className="text-fg">{r.name}</td>
                    <td className="num text-right font-semibold text-fg">{r.s.normalised}</td>
                    <td className="num text-right text-fg-2">{r.s.weightCoverage}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <figcaption className="border-t border-line px-4 py-2.5 text-xs text-muted">Hatched columns are provisional: some criteria still need a reviewer.</figcaption>
          </figure>
        </section>

        <section className="border-y border-line bg-surface">
          <div className="mx-auto grid max-w-6xl gap-10 px-4 py-14 sm:px-6 md:grid-cols-3">
            {POINTS.map((x) => (
              <div key={x.title}>
                <h2 className="text-[15px] font-semibold text-fg">{x.title}</h2>
                <p className="mt-2 text-[15px] leading-relaxed text-fg-2">{x.body}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="mx-auto max-w-6xl px-4 py-14 sm:px-6">
          <h2 className="text-[15px] font-semibold text-fg">How a recruiter works with it</h2>
          <ol className="mt-5 grid gap-3 sm:grid-cols-5">
            {STEPS.map((s, i) => (
              <li key={s} className="border-t-2 border-line pt-3 first:border-accent">
                <span className="num text-sm text-muted">{i + 1}</span>
                <p className="mt-0.5 text-[15px] font-medium text-fg">{s}</p>
              </li>
            ))}
          </ol>
          <p className="mt-6 max-w-2xl text-[15px] leading-relaxed text-fg-2">Reading, repository checks, scoring and reading notes run automatically after upload. Reviewer scores and hiring decisions are always recorded by people, with a reason.</p>
        </section>
      </main>

      <footer className="border-t border-line">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-6 text-sm text-muted sm:px-6">
          <span>ATS 2.0, built for Campus &amp; Industries: Build Smarter Ecosystems.</span>
          <a className="hover:text-fg" href="https://github.com/atifmain1234-afk/ATS-2.0" target="_blank" rel="noreferrer noopener">Source on GitHub</a>
        </div>
      </footer>
    </div>
  );
}

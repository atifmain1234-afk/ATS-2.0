import type { Candidate, ClaimAudit, RepoRun } from "./types";
import { findSkills } from "./skills";
import { extractRepoUrls } from "./github";
import { extractClaims, mergeAudits, verifyClaim } from "./verify";
import { extractProfile } from "./profile";

export interface ParsedResume { text: string; pages: number; warnings: string[] }

/** Browser-side PDF text extraction with page numbers and parsing diagnostics. The worker is loaded from a CDN. */
export async function parsePdf(file: File): Promise<ParsedResume> {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = `https://cdn.jsdelivr.net/npm/pdfjs-dist@${pdfjs.version}/build/pdf.worker.min.mjs`;
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const pageCount = Math.min(doc.numPages, 8);
  const out: string[] = [];
  const warnings: string[] = [];
  for (let p = 1; p <= pageCount; p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    const rows = new Map<number, { x: number; s: string }[]>();
    for (const it of content.items) {
      if (!("str" in it) || !it.str.trim()) continue;
      const y = Math.round(it.transform[5] / 3);
      const arr = rows.get(y) ?? [];
      arr.push({ x: it.transform[4], s: it.str });
      rows.set(y, arr);
    }
    let wide = 0;
    const lines: string[] = [];
    for (const y of [...rows.keys()].sort((a, b) => b - a)) {
      const items = rows.get(y)!.sort((a, b) => a.x - b.x);
      if (items.some((it, i) => i > 0 && it.x - items[i - 1].x > 150)) wide++;
      lines.push(items.map((i) => i.s).join(" "));
    }
    const pageText = lines.join("\n");
    if (lines.length > 8 && wide / lines.length > 0.3) warnings.push(`Page ${p}: possible multi-column layout. Reading order may be mixed. Not penalised.`);
    if (pageText.length < 80) warnings.push(`Page ${p}: very little text extracted. It may be an image or scanned page that needs OCR. Not penalised.`);
    out.push(pageText);
    for (const a of await page.getAnnotations()) if (typeof a.url === "string" && /github\.com/.test(a.url)) out.push(a.url);
  }
  if (doc.numPages > pageCount) warnings.push(`Only the first ${pageCount} of ${doc.numPages} pages were read.`);
  return { text: out.join("\n"), pages: pageCount, warnings };
}

export async function readResume(file: File): Promise<ParsedResume> {
  if (file.size > 5_000_000) throw new Error(`${file.name} is larger than 5 MB.`);
  if (/\.pdf$/i.test(file.name)) return parsePdf(file);
  if (/\.(txt|md)$/i.test(file.name)) return { text: await file.text(), pages: 1, warnings: [] };
  throw new Error(`${file.name}: this build accepts PDF (and plain TXT) resumes. DOCX is not supported yet.`);
}

export function guessName(text: string, fallback: string): string {
  const first = text.split("\n").map((l) => l.trim()).find((l) => l.length > 2 && l.length < 45 && !/@|http|resume|curriculum|\d{4}/i.test(l));
  return first ?? fallback;
}

/** Strengths and gaps derived only from verified findings. */
export function deriveNotes(c: Candidate): { strengths: string[]; gaps: string[] } {
  const strengths: string[] = [];
  const gaps: string[] = [];
  const n = (s: string) => c.claims.filter((x) => x.status === s).length;
  if (n("Supported")) strengths.push(`${n("Supported")} claim(s) traced to specific files with validated excerpts`);
  if (c.evidencedSkills.length) strengths.push(`${c.evidencedSkills.length} skill(s) evidenced in code`);
  if (n("Not Found") + n("Contradicted")) gaps.push(`${n("Not Found") + n("Contradicted")} claim(s) without matching implementation in the inspected repository. They may exist elsewhere.`);
  if (c.repos.length === 0) gaps.push("No public repository link found, so project claims cannot be verified. This is not a negative signal. Ask for work samples.");
  else if (c.repoRuns.length === 0) gaps.push("Repository analysis has not been run yet.");
  const un = c.skills.filter((s) => !c.evidencedSkills.includes(s)).length;
  if (c.repoRuns.length && un) gaps.push(`${un} claimed skill(s) not evidenced in the inspected code`);
  return { strengths, gaps };
}

async function postJson<T>(url: string, body: unknown): Promise<{ ok: boolean; data: T & { error?: string } }> {
  const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { ok: r.ok, data: await r.json().catch(() => ({ error: "Unreadable response." })) };
}

/** Runs ONE repository analysis and merges it into the candidate. */
export async function analyzeRepoFor(c: Candidate, repoUrl: string): Promise<{ candidate: Candidate; error?: string }> {
  const claims = c.claims.map((x) => x.claim).slice(0, 10);
  if (claims.length === 0) return { candidate: c, error: "No checkable claims were extracted from this resume." };
  const { ok, data } = await postJson<{ claims: ClaimAudit[]; evidencedSkills: string[]; aiIndicators: string[]; questions: Candidate["questions"]; run: RepoRun }>("/api/verify", { repoUrl, claims });
  if (!ok) return { candidate: c, error: data.error ?? "Analysis failed." };
  const next: Candidate = {
    ...c,
    claims: mergeAudits(c.claims, data.claims),
    evidencedSkills: [...new Set([...c.evidencedSkills, ...data.evidencedSkills])],
    aiIndicators: [...new Set([...c.aiIndicators, ...data.aiIndicators])],
    questions: data.questions.length ? data.questions : c.questions,
    repoRuns: [...c.repoRuns.filter((r) => r.repoUrl !== data.run.repoUrl), data.run],
  };
  const n = deriveNotes(next);
  return { candidate: { ...next, ...n } };
}

export async function buildCandidate(file: File, id: string, vacancyId: string, faculty: boolean): Promise<{ candidate: Candidate; notes: string[] }> {
  const parsed = await readResume(file);
  const notes: string[] = [];
  const text = parsed.text;
  let claimTexts = extractClaims(text);
  try {
    const { ok, data } = await postJson<{ claims: string[]; source: string }>("/api/extract", { resumeText: text });
    if (ok && data.claims?.length) claimTexts = data.claims;
  } catch { notes.push("Claim extraction service unreachable. Used built-in rules."); }
  const repos = extractRepoUrls(text, 5);
  const profile = extractProfile(text);
  const candidate: Candidate = {
    id, vacancyId, name: guessName(text, file.name.replace(/\.[^.]+$/, "")),
    archetype: "Uploaded resume", headline: repos.length ? `${repos.length} repository link(s) found` : "No public repository link found in the resume",
    resumeText: text, pages: parsed.pages, parseWarnings: parsed.warnings, profile, repos, repoRuns: [],
    skills: findSkills(text), evidencedSkills: [], claims: claimTexts.map((c) => verifyClaim(c, [])),
    aiIndicators: [], strengths: [], gaps: [], questions: [],
  };
  void faculty;
  // Auto-run the first repository only. Others are triggered one by one by the recruiter.
  if (repos[0] && !faculty) {
    const r = await analyzeRepoFor(candidate, repos[0]);
    if (r.error) notes.push(`${repos[0]}: ${r.error}`);
    else Object.assign(candidate, r.candidate);
  }
  const d = deriveNotes(candidate);
  candidate.strengths = d.strengths;
  candidate.gaps = d.gaps;
  return { candidate, notes };
}

import type { ClaimAudit, ClaimStatus, Excerpt, RepoSnapshot } from "./types";
import { evidencedSkills } from "./skills";

export type Snap = RepoSnapshot & { commits?: number | null; commitSha?: string };

const norm = (t: string) => t.toLowerCase().replace(/[-_.]+/g, " ").replace(/\s+/g, " ");
/** Does the claim explicitly point at this repository (its name or URL)? Only then can it be contradicted by it. */
export function claimNamesRepo(claim: string, snap: Pick<Snap, "owner" | "repo">): boolean {
  if (claim.toLowerCase().includes(`github.com/${snap.owner}/${snap.repo}`.toLowerCase())) return true;
  const name = norm(snap.repo).trim();
  return name.length >= 3 && ` ${norm(claim)} `.includes(` ${name} `);
}

const repoUrlOf = (s: Snap) => `https://github.com/${s.owner}/${s.repo}`;

interface Concept {
  name: string;
  trigger: RegExp;
  deps: string[];
  code: RegExp[];
  path: RegExp[];
  /** True when the mere presence of a matching file (Dockerfile, workflow, test file) is itself implementation. */
  pathIsImpl?: boolean;
}

const CONCEPTS: Concept[] = [
  { name: "authentication", trigger: /\b(auth|authentication|login|jwt|oauth|sign[- ]?in|session)\b/i, deps: ["jsonwebtoken", "passport", "bcrypt", "bcryptjs", "next-auth", "pyjwt", "authlib", "flask-login", "django"], code: [/jwt\.|bcrypt|passport\.|login_required|signIn\(/i], path: [/auth|login/i] },
  { name: "real-time", trigger: /\b(real[- ]?time|websocket|socket\.io|live (chat|updates)|streaming)\b/i, deps: ["socket.io", "socket.io-client", "ws", "websockets", "flask-socketio"], code: [/WebSocket|io\(|socket\.on\(|\.emit\(/], path: [/socket|realtime|ws/i] },
  { name: "database", trigger: /\b(database|sql|postgres(ql)?|mysql|mongo(db)?|crud|orm|schema|sqlite)\b/i, deps: ["pg", "mysql", "mysql2", "sqlite3", "mongoose", "mongodb", "prisma", "sqlalchemy", "psycopg2", "pymongo", "knex", "@supabase/supabase-js"], code: [/CREATE TABLE|SELECT .* FROM|mongoose\.model|Schema\(|db\.(session|query)/i], path: [/models?\/|schema|migrations?\/|\.sql$/i] },
  { name: "containerization", pathIsImpl: true, trigger: /\b(docker|container(i[sz]ed)?|kubernetes|k8s)\b/i, deps: [], code: [/^FROM \w+/m], path: [/(^|\/)Dockerfile$/, /docker-compose/, /k8s|kubernetes/] },
  { name: "CI/CD", pathIsImpl: true, trigger: /\b(ci\/?cd|github actions|pipeline|continuous (integration|deployment))\b/i, deps: [], code: [], path: [/\.github\/workflows\//, /\.gitlab-ci/, /Jenkinsfile/] },
  { name: "testing", pathIsImpl: true, trigger: /\b(unit tests?|test(s|ing)?|coverage|tdd|pytest|jest)\b/i, deps: ["jest", "vitest", "mocha", "pytest", "cypress", "playwright", "unittest2"], code: [/\b(describe|it|test)\(|def test_|assert /], path: [/\.(test|spec)\.|(^|\/)(tests?|__tests__)\/|test_.*\.py$/] },
  { name: "REST API", trigger: /\b(rest(ful)?|api|endpoints?|backend|microservices?)\b/i, deps: ["express", "fastapi", "flask", "fastify", "koa", "@nestjs/core"], code: [/app\.(get|post|put|delete|patch)\(|@(app|router)\.(get|post)|export (async )?function (GET|POST)|router\./], path: [/(^|\/)(api|routes?|controllers?)\//] },
  { name: "machine learning", trigger: /\b(machine learning|ml model|predict(ion|ive)?|classif(y|ier|ication)|neural|deep learning|trained?|nlp|model accuracy)\b/i, deps: ["scikit-learn", "sklearn", "torch", "tensorflow", "keras", "xgboost", "transformers", "lightgbm"], code: [/\.fit\(|\.predict\(|train_test_split|nn\.Module|model\.compile/], path: [/model|train|notebook|\.ipynb$/i] },
  { name: "LLM integration", trigger: /\b(llm|gpt|chatgpt|openai|gemini|claude|langchain|rag|chatbot|generative)\b/i, deps: ["openai", "langchain", "@google/generative-ai", "@anthropic-ai/sdk", "google-generativeai", "anthropic", "llama-index"], code: [/openai|generativeai|anthropic|chat\.completions|embeddings/i], path: [/prompt|llm|chain/i] },
  { name: "data visualization", trigger: /\b(dashboard|chart|visuali[sz]ation|plot|analytics)\b/i, deps: ["chart.js", "recharts", "d3", "plotly", "matplotlib", "seaborn", "streamlit", "react-chartjs-2", "echarts"], code: [/plt\.|Chart\(|<LineChart|<BarChart|px\./], path: [/dashboard|chart/i] },
  { name: "payments", trigger: /\b(payments?|stripe|razorpay|checkout)\b/i, deps: ["stripe", "razorpay", "paypal"], code: [/stripe\.|razorpay/i], path: [/payment|checkout/i] },
  { name: "deployment", pathIsImpl: true, trigger: /\b(deploy(ed|ment)?|hosted|production|live)\b/i, deps: [], code: [], path: [/vercel\.json|netlify\.toml|Procfile|fly\.toml|render\.yaml|Dockerfile/] },
  { name: "responsive UI", trigger: /\b(responsive|ui|frontend|front-end|interface|components?)\b/i, deps: ["react", "vue", "svelte", "@angular/core", "tailwindcss", "bootstrap", "next"], code: [/useState\(|<div|className=/], path: [/components?\/|\.(tsx|jsx|vue|svelte|html|css)$/] },
];

/** Stack claims that conflict with what the repository demonstrably uses. */
const STACKS: { name: string; claim: RegExp; deps: string[]; ext?: RegExp }[] = [
  { name: "React", claim: /\breact(js|\.js)?\b/i, deps: ["react"] },
  { name: "Vue", claim: /\bvue(js|\.js)?\b/i, deps: ["vue"] },
  { name: "Angular", claim: /\bangular\b/i, deps: ["@angular/core"] },
  { name: "Django", claim: /\bdjango\b/i, deps: ["django"] },
  { name: "Flask", claim: /\bflask\b/i, deps: ["flask"] },
  { name: "Express", claim: /\bexpress(\.js)?\b/i, deps: ["express"] },
  { name: "TypeScript", claim: /\btypescript\b/i, deps: ["typescript"], ext: /\.tsx?$/ },
  { name: "TensorFlow", claim: /\btensorflow\b/i, deps: ["tensorflow"] },
  { name: "PyTorch", claim: /\bpytorch\b/i, deps: ["torch"] },
  { name: "MongoDB", claim: /\bmongo(db)?\b/i, deps: ["mongoose", "mongodb", "pymongo"] },
];

const CLAIM_VERB = /\b(built|develop(ed)?|implement(ed)?|design(ed)?|creat(ed)?|integrat(ed)?|deploy(ed)?|engineer(ed)?|automat(ed)?|architect(ed)?|train(ed)?|achiev(ed)?|reduc(ed)?|improv(ed)?|led|launch(ed)?|optimi[sz]ed|real[- ]?time|full[- ]?stack)\b/i;
const METRIC = /(\d+(\.\d+)?\s?(%|x|k\+?|\+|users|ms|seconds|requests|customers|downloads))|\b(improved|reduced|increased)\b.*\d/i;

export function extractClaims(text: string, max = 8): string[] {
  const lines = text
    .split(/\n|•|●|▪|◦|•|(?<=\.)\s+(?=[A-Z])/)
    .map((l) => l.replace(/^[-–—*\s]+/, "").trim())
    .filter((l) => l.length >= 25 && l.length <= 240 && CLAIM_VERB.test(l));
  const seen = new Set<string>();
  const out: string[] = [];
  for (const l of lines) {
    const k = l.toLowerCase().slice(0, 50);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(l);
    if (out.length >= max) break;
  }
  return out;
}

/** Keep only citations that really exist in the inspected tree. Evidence must never be invented. */
export function validateCitations(files: string[], tree: string[]): string[] {
  const set = new Set(tree);
  return [...new Set(files.filter((f) => set.has(f)))].slice(0, 4);
}

interface Signals { dep: boolean; code: boolean; path: boolean; impl: boolean; files: string[]; excerpts: Excerpt[]; notes: string[] }

/** First line of `src` matched by `re`, with its 1-based line number. */
function firstMatch(src: string, re: RegExp): { line: number; text: string } | null {
  const m = re.exec(src);
  if (!m) return null;
  const line = src.slice(0, m.index).split("\n").length;
  const full = src.split("\n")[line - 1] ?? "";
  const text = full.trim().slice(0, 140);
  return text ? { line, text } : null;
}

function gather(c: Concept, snap: Snap): Signals {
  const files: string[] = [];
  const excerpts: Excerpt[] = [];
  const notes: string[] = [];
  const hitDeps = c.deps.filter((d) => snap.deps.includes(d));
  const dep = hitDeps.length > 0;
  if (dep) {
    notes.push(`dependency ${hitDeps.slice(0, 3).join(", ")} declared`);
    const manifest = snap.tree.find((p) => /(^|\/)(package\.json|requirements\.txt|pyproject\.toml)$/.test(p));
    if (manifest) files.push(manifest);
  }
  let code = false;
  for (const [path, src] of Object.entries(snap.files)) {
    if (/(^|\/)(package\.json|requirements\.txt|pyproject\.toml|pom\.xml|go\.mod|Cargo\.toml|Gemfile)$/.test(path)) continue;
    for (const re of c.code) {
      const hit = firstMatch(src, re);
      if (hit) {
        code = true;
        if (excerpts.length < 2) excerpts.push({ file: path, line: hit.line, text: hit.text });
        files.push(path);
        break;
      }
    }
    if (excerpts.length >= 2) break;
  }
  if (code) notes.push(`implementation found in ${[...new Set(excerpts.map((e) => e.file))].join(", ")}`);
  const pathFiles = snap.tree.filter((p) => c.path.some((r) => r.test(p)));
  const path = pathFiles.length > 0;
  if (path) {
    notes.push(`${pathFiles.length} matching file(s) such as ${pathFiles[0]}`);
    files.push(...pathFiles.slice(0, 2));
  }
  return { dep, code, path, impl: code || (!!c.pathIsImpl && path), files, excerpts, notes };
}

function limitation(snap: Snap, extra?: string): string {
  const inspected = Object.keys(snap.files).length;
  const base = `Static inspection of ${inspected} sampled file(s) from ${snap.tree.length} in the repository. It shows code exists, not who wrote it, its quality, or that it runs.`;
  return extra ? `${extra} ${base}` : base;
}

/** An excerpt is valid only if its file is in the tree AND its text really occurs in the retrieved content. */
export function validateExcerpt(ex: Excerpt, snap: Pick<Snap, "tree" | "files">): boolean {
  if (!snap.tree.includes(ex.file)) return false;
  const content = snap.files[ex.file];
  return typeof content === "string" && ex.text.length > 0 && content.includes(ex.text);
}

export function verifyClaim(claim: string, snaps: Snap[]): ClaimAudit {
  const unable = (evidence: string): ClaimAudit => ({ claim, status: "Unable to Verify", evidence, files: [], excerpts: [], limitations: "No repository evidence was examined for this statement." });
  if (snaps.length === 0) return unable("No accessible public repository was analysed for this claim yet.");
  const metricOnly = METRIC.test(claim) && !CONCEPTS.some((c) => c.trigger.test(claim));
  if (metricOnly) return unable("Quantitative outcome. Static code analysis cannot confirm it; ask for supporting data.");

  // Contradiction only when the claim names THIS repository and its manifest shows a different stack (F3).
  // Otherwise the claim may be about another project: the mismatch becomes a limitation, not a verdict.
  const FRAMEWORKS = ["React", "Vue", "Angular", "Django", "Flask", "Express"];
  const stackNotes = new Map<Snap, string>();
  for (const snap of snaps) {
    for (const st of STACKS) {
      if (!st.claim.test(claim)) continue;
      const hasDep = st.deps.some((d) => snap.deps.includes(d));
      const hasExt = st.ext ? snap.tree.some((p) => st.ext!.test(p)) : false;
      if (hasDep || hasExt || snap.deps.length === 0) continue;
      const rival = STACKS.find((o) => o.name !== st.name && FRAMEWORKS.includes(o.name) && FRAMEWORKS.includes(st.name) && o.deps.some((d) => snap.deps.includes(d)));
      if (!rival && st.name !== "TypeScript") continue;
      const detail = st.name === "TypeScript" ? "No TypeScript files or dependency found; the codebase appears to be plain JavaScript." : `The dependency manifest shows ${rival!.name}, not ${st.name}.`;
      if (claimNamesRepo(claim, snap)) {
        const manifest = snap.tree.find((p) => /(^|\/)(package\.json|requirements\.txt)$/.test(p));
        return { claim, status: "Contradicted", evidence: `${detail} The claim names this repository.`, files: manifest ? [manifest] : [], excerpts: [], limitations: limitation(snap, "Based on the dependency manifest only."), repoUrl: repoUrlOf(snap), commitSha: snap.commitSha };
      }
      stackNotes.set(snap, `${detail} The claim does not name this repository and may refer to another project, so this is not treated as a contradiction.`);
    }
  }

  const relevant = CONCEPTS.filter((c) => c.trigger.test(claim));
  if (relevant.length === 0) return unable("No technical feature in this statement maps to something checkable in code.");

  // Decompose composite claims (F7): each technical feature gets its own finding and citations.
  type Part = NonNullable<ClaimAudit["parts"]>[number];
  let best: (ClaimAudit & { rank: number }) | null = null;
  for (const snap of snaps) {
    const parts: Part[] = relevant.map((c) => {
      const g = gather(c, snap);
      const score = (g.dep ? 1 : 0) + (g.code ? 1 : 0) + (g.path ? 1 : 0);
      // A dependency or file name alone never proves the feature was implemented.
      let status: ClaimStatus = score >= 1.5 && g.impl ? "Supported" : score >= 0.5 ? "Partially Supported" : "Not Found";
      let evidence = status === "Not Found" ? `No dependency, implementation or file pattern for ${c.name} found in ${snap.owner}/${snap.repo}.` : g.notes.join("; ");
      if (status === "Partially Supported" && !g.impl) evidence += "; dependency or file presence only, no implementation code in the sampled files";
      const files = validateCitations(g.files, snap.tree);
      const excerpts = g.excerpts.filter((e) => validateExcerpt(e, snap)).slice(0, 2);
      // Mandatory downgrade: Supported or Partially Supported must rest on at least one validated citation.
      if ((status === "Supported" || status === "Partially Supported") && files.length === 0) { status = "Unable to Verify"; evidence = "Citations could not be validated against the repository snapshot."; }
      return { concept: c.name, status, evidence, files, excerpts };
    });
    const sup = parts.filter((p) => p.status === "Supported").length;
    const some = parts.filter((p) => p.status === "Supported" || p.status === "Partially Supported").length;
    const status: ClaimStatus = parts.length === 1 ? parts[0].status : sup === parts.length ? "Supported" : some > 0 ? "Partially Supported" : parts.every((p) => p.status === "Unable to Verify") ? "Unable to Verify" : "Not Found";
    const files = [...new Set(parts.flatMap((p) => p.files))].slice(0, 6);
    const excerpts = parts.flatMap((p) => p.excerpts).slice(0, 3);
    const evidence = parts.length === 1 ? parts[0].evidence : parts.map((p) => `${p.concept}: ${p.status}`).join(" | ");
    const extra = [status === "Not Found" ? "The feature may exist in files that were not sampled." : "", stackNotes.get(snap) ?? ""].filter(Boolean).join(" ");
    const audit: ClaimAudit & { rank: number } = {
      claim, status, evidence, files, excerpts, limitations: limitation(snap, extra || undefined), repoUrl: repoUrlOf(snap), commitSha: snap.commitSha,
      parts: parts.length > 1 ? parts : undefined, rank: RANK[status] * 10 + sup,
    };
    if (!best || audit.rank > best.rank) best = audit;
  }
  const { rank: _r, ...out } = best!;
  void _r;
  return out;
}

const RANK: Record<ClaimStatus, number> = { Supported: 5, "Partially Supported": 4, Contradicted: 3, "Not Found": 2, "Unable to Verify": 1 };

/** Combine per-repository audits of the same claim list, keeping the strongest finding for each claim. */
export function mergeAudits(existing: ClaimAudit[], incoming: ClaimAudit[]): ClaimAudit[] {
  const out = existing.map((e) => ({ ...e }));
  for (const inc of incoming) {
    const i = out.findIndex((e) => e.claim === inc.claim);
    if (i === -1) out.push(inc);
    else if (RANK[inc.status] > RANK[out[i].status]) out[i] = inc;
  }
  return out;
}

const BOILERPLATE = ["seamless", "robust", "leverage", "cutting-edge", "state-of-the-art", "comprehensive solution", "empower", "revolutioniz", "game-changing", "delve", "elevate"];
const AI_FILES = [/\.cursorrules$/, /(^|\/)CLAUDE\.md$/, /(^|\/)AGENTS\.md$/, /copilot-instructions\.md$/, /\.aider/, /\.windsurfrules$/];

/** Observable, non-punitive context. Never a percentage and never auto-deducted. */
export function aiIndicators(snaps: Snap[]): string[] {
  const out: string[] = [];
  for (const s of snaps) {
    const id = `${s.owner}/${s.repo}`;
    const aiFile = s.tree.find((p) => AI_FILES.some((r) => r.test(p)));
    if (aiFile) out.push(`${id}: contains an AI-assistant configuration file (${aiFile}). Many teams use these openly; it indicates tooling, not misconduct.`);
    const src = s.tree.filter((p) => /\.(ts|tsx|js|jsx|py|java|go|cpp)$/.test(p)).length;
    if (s.commits != null && s.commits <= 2 && src >= 15) out.push(`${id}: ${src} source files arrived in ${s.commits} commit(s). Worth asking how the project was developed.`);
    const hits = BOILERPLATE.filter((w) => s.readme.toLowerCase().includes(w));
    if (hits.length >= 3) out.push(`${id}: README uses marketing-style phrasing (${hits.slice(0, 3).join(", ")}). Stylistic only.`);
  }
  return out;
}

function symbols(src: string): string[] {
  const names = new Set<string>();
  for (const m of src.matchAll(/(?:function\s+|def\s+|class\s+|const\s+)([A-Za-z_][A-Za-z0-9_]{3,})\s*(?:\(|=\s*(?:async\s*)?\(|:)/g)) names.add(m[1]);
  return [...names].filter((n) => !/^(index|main|app|test|handler)$/i.test(n)).slice(0, 12);
}

export function repoAnchoredQuestions(snaps: Snap[], claims: ClaimAudit[]): { q: string; anchor: string }[] {
  const qs: { q: string; anchor: string }[] = [];
  for (const c of claims) {
    if (qs.length >= 5) break;
    if (c.status === "Not Found" || c.status === "Contradicted") {
      qs.push({ q: `Your resume says: "${c.claim.slice(0, 110)}". Point me to where this lives in the repository and walk me through it.`, anchor: c.repoUrl ?? "resume" });
    }
  }
  for (const s of snaps) {
    for (const [path, src] of Object.entries(s.files)) {
      if (qs.length >= 5) break;
      const syms = symbols(src);
      if (syms.length === 0) continue;
      const fn = syms[Math.floor(syms.length / 2)];
      qs.push({ q: `In ${path}, what does \`${fn}\` do, what inputs can break it, and how would you test it?`, anchor: path });
    }
  }
  const supported = claims.find((c) => c.status === "Supported" && c.files[0]);
  if (supported && qs.length < 5) qs.push({ q: `${supported.files[0]} backs your claim "${supported.claim.slice(0, 80)}". What would you change to make it production-ready?`, anchor: supported.files[0] });
  return qs.slice(0, 5);
}

export interface RepoAnalysis {
  claims: ClaimAudit[];
  evidencedSkills: string[];
  aiIndicators: string[];
  questions: { q: string; anchor: string }[];
}

export function analyze(claimTexts: string[], snaps: Snap[]): RepoAnalysis {
  const claims = claimTexts.map((c) => verifyClaim(c, snaps));
  const ev = new Set<string>();
  for (const s of snaps) evidencedSkills(s.deps, s.files, s.tree).forEach((x) => ev.add(x));
  return { claims, evidencedSkills: [...ev], aiIndicators: aiIndicators(snaps), questions: repoAnchoredQuestions(snaps, claims) };
}

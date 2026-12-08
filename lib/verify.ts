import type { ClaimAudit, ClaimStatus, Excerpt, RepoSnapshot } from "./types";
import { evidencedSkills } from "./skills";
import { fileKind } from "./github";
import type { RepoRelation } from "./claims";

/**
 * Claim-specific static verification of resume claims against ONE repository snapshot.
 *
 * Rules (ATS-001, ATS-010, ATS-011, ATS-012):
 * - Each claim is decomposed into specific technical aspects (e.g. "precision/recall evaluation", "data
 *   cleaning with pandas"). An aspect is Supported only by aspect-specific implementation code; dependency
 *   declarations, imports, file names, documentation mentions and keyword occurrences are never enough.
 * - Generic library calls (a bare `.fit(`) can at most partly support a training claim, never anything else.
 * - "Not Found" (shown as "Not detected") is used only when source files were actually inspected and the
 *   repository tree is complete. With nothing meaningful inspected the result is "Unable to Verify".
 * - Citations are validated against the snapshot (file in tree, excerpt present in the retrieved content), and
 *   an excerpt used for one aspect is not reused for an unrelated aspect.
 * - Findings describe what the REPOSITORY contains. They never establish who wrote it.
 */

export type Snap = RepoSnapshot & {
  commits?: number | null;
  commitSha?: string;
  fork?: boolean;
  parent?: string | null;
  stars?: number;
};

const norm = (t: string) => t.toLowerCase().replace(/[-_.]+/g, " ").replace(/\s+/g, " ");
/** Does the claim explicitly point at this repository (its name or URL)? Only then can it be contradicted by it. */
export function claimNamesRepo(claim: string, snap: Pick<Snap, "owner" | "repo">): boolean {
  if (claim.toLowerCase().includes(`github.com/${snap.owner}/${snap.repo}`.toLowerCase())) return true;
  const name = norm(snap.repo).trim();
  return name.length >= 3 && ` ${norm(claim)} `.includes(` ${name} `);
}

const repoUrlOf = (s: Snap) => `https://github.com/${s.owner}/${s.repo}`;

export interface Aspect {
  id: string;
  name: string;
  trigger: RegExp;
  /** Aspect-specific implementation patterns (tested on code lines, never on import or comment lines). */
  code?: RegExp[];
  /** Patterns that show only generic library use: at most partial support. */
  generic?: RegExp[];
  deps?: string[];
  path?: RegExp[];
  /** The presence of a matching build file is itself the implementation (Dockerfile, CI workflow). */
  pathIsImpl?: boolean;
}

export const ASPECTS: Aspect[] = [
  { id: "nn_training", name: "neural network training", trigger: /\b(neural net(work)?s?|cnn|rnn|lstm|gru|deep learning|convolutional|transformer model|fine[- ]tun(ed|ing))\b/i,
    code: [/nn\.(Module|Conv\dd|Linear|LSTM)|torch\.optim\.|\.backward\(\)|keras\.(Sequential|layers\.)|layers\.(Dense|Conv2D|LSTM)\(|model\.compile\(|Trainer\(/], deps: ["torch", "tensorflow", "keras", "pytorch-lightning"] },
  { id: "ml_training", name: "model training", trigger: /\b(train(ed|ing)?|fit(ted)?|built|developed)\b[^.]{0,60}\b(model|classifier|regressor|random forest|xgboost|svm|logistic regression|predict\w*)\b|\b(machine learning|ml model|classifier|regression model|churn model)\b/i,
    code: [/RandomForest\w*\(|LogisticRegression\(|XGB\w*\(|GradientBoosting\w*\(|SVC\(|KNeighbors\w*\(|DecisionTree\w*\(|LinearRegression\(|lgb\.train\(|xgb\.train\(/], generic: [/\.fit\(/, /train_test_split\(/], deps: ["scikit-learn", "sklearn", "xgboost", "lightgbm", "catboost"] },
  { id: "model_eval", name: "model evaluation (precision, recall, accuracy)", trigger: /\b(precision|recall|f1|accuracy|confusion matrix|roc|auc|evaluat(ed|ion)\b[^.]{0,30}\b(model|classifier|metrics))\b/i,
    code: [/precision_score\(|recall_score\(|f1_score\(|classification_report\(|confusion_matrix\(|roc_auc_score\(|accuracy_score\(|precision_recall\w*\(|torchmetrics\.\w+\(/] },
  { id: "data_cleaning", name: "data cleaning", trigger: /\b(clean(ed|ing|ses)?|preprocess(ed|ing)?|wrangl\w*|missing values|deduplicat\w*|imput(ed|ation))\b/i,
    code: [/\.dropna\(|\.fillna\(|\.drop_duplicates\(|pd\.to_numeric\(|\.astype\(|\.isnull\(\)|\.isna\(\)|\.str\.(strip|lower|replace)\(|SimpleImputer\(/], deps: ["pandas", "polars"] },
  { id: "data_analysis", name: "data analysis", trigger: /\b(data analysis|analy[sz](ed|is|ing)|eda|exploratory|aggregat\w*|insights?)\b/i,
    code: [/\.groupby\(|\.describe\(\)|\.value_counts\(|\.pivot_table\(|\.agg\(|\.corr\(|GROUP BY/i], deps: ["pandas", "numpy", "polars"] },
  { id: "reporting", name: "report generation", trigger: /\b(reports?|reporting|summar(y|ies) (report|table)s?|export(ed|s)? (to )?(csv|pdf|excel))\b/i,
    code: [/\.to_csv\(|\.to_excel\(|\.to_html\(|\.to_markdown\(|savefig\(|SimpleDocTemplate\(|canvas\.Canvas\(|render_template\(\s*["'][^"']*report/i] },
  { id: "visualization", name: "data visualisation", trigger: /\b(dashboards?|charts?|visuali[sz](ation|ed|e)|plots?|graphs?)\b/i,
    code: [/plt\.(plot|bar|hist|scatter|show|figure)\(|sns\.\w+\(|px\.\w+\(|go\.Figure\(|<(LineChart|BarChart|PieChart|ResponsiveContainer)\b|new Chart\(|st\.(line_chart|bar_chart|plotly_chart)\(/], deps: ["matplotlib", "seaborn", "plotly", "recharts", "chart.js", "streamlit"] },
  { id: "sql", name: "SQL database integration", trigger: /\b(sql|postgres(ql)?|mysql|sqlite|relational database|database)\b/i,
    code: [/\bCREATE TABLE\b|\bSELECT\s+[\w*,\s.()]+\s+FROM\b|\bINSERT INTO\b|sqlite3\.connect\(|create_engine\(|psycopg2?\.connect\(|mysql\.connector\.connect\(|new Pool\(|\.query\(\s*[`"']\s*(SELECT|INSERT|UPDATE)|prisma\.\w+\.(find|create|update)/i], deps: ["psycopg2", "psycopg2-binary", "sqlalchemy", "pg", "mysql2", "sqlite3", "prisma", "@prisma/client", "knex", "mysql-connector-python"], path: [/\.sql$/i, /(^|\/)migrations?\//i] },
  { id: "nosql", name: "MongoDB integration", trigger: /\bmongo(db|ose)?\b/i, code: [/mongoose\.(model|connect)\(|new Schema\(|MongoClient\(|pymongo\.MongoClient/], deps: ["mongoose", "mongodb", "pymongo"] },
  { id: "nlp", name: "NLP inference", trigger: /\b(nlp|natural language|sentiment|text classification|named entit\w+|ner|bert|tokeni[sz]\w*|spacy|nltk|hugging ?face)\b/i,
    code: [/pipeline\(\s*["'](sentiment|text-classification|ner|summari[sz]ation|question-answering|zero-shot|token-classification)/, /AutoTokenizer\.from_pretrained\(|AutoModel\w*\.from_pretrained\(|spacy\.load\(|nltk\.(word_tokenize|pos_tag)\(|SentimentIntensityAnalyzer\(|TfidfVectorizer\(|CountVectorizer\(/], deps: ["transformers", "spacy", "nltk", "textblob", "vadersentiment"] },
  { id: "llm", name: "LLM integration", trigger: /\b(llm|gpt|chatgpt|openai|gemini|claude|langchain|rag|chatbot|generative ai)\b/i,
    code: [/chat\.completions\.create\(|generateContent\(|messages\.create\(|ChatOpenAI\(|genai\.GenerativeModel\(|new OpenAI\(|RetrievalQA|VectorStore/], deps: ["openai", "langchain", "@google/generative-ai", "@anthropic-ai/sdk", "google-generativeai", "anthropic", "llama-index"] },
  { id: "rest_api", name: "REST API", trigger: /\b(rest(ful)?|api|apis|endpoints?|backend)\b/i,
    code: [/\bapp\.(get|post|put|delete|patch)\(\s*["'`]\//, /@(app|router|bp)\.(get|post|put|delete|route)\(/, /export (async )?function (GET|POST|PUT|DELETE|PATCH)\b/, /@(RestController|GetMapping|PostMapping)\b/, /router\.(get|post|put|delete)\(\s*["'`]\//], deps: ["express", "fastapi", "flask", "fastify", "koa", "@nestjs/core", "django-rest-framework", "djangorestframework"], path: [/(^|\/)(api|routes?|controllers?)\//] },
  { id: "auth", name: "authentication", trigger: /\b(auth\w*|login|jwt|oauth|sign[- ]?in|sessions?)\b/i,
    code: [/jwt\.(sign|verify|encode|decode)\(|bcrypt\.(hash|compare|hashpw|checkpw)\(|passport\.(use|authenticate)\(|@login_required|signInWith\w+\(|createUserWithEmailAndPassword\(|NextAuth\(|OAuth2PasswordBearer\(/], deps: ["jsonwebtoken", "bcrypt", "bcryptjs", "passport", "next-auth", "pyjwt", "flask-login", "authlib", "firebase"] },
  { id: "realtime", name: "real-time messaging", trigger: /\b(real[- ]?time|websockets?|socket\.io|live (chat|updates))\b/i,
    code: [/new WebSocket\(|io\.on\(\s*["']connection|socket\.on\(|socketio\.on\(|@socketio\.on\(|\.emit\(\s*["']/], deps: ["socket.io", "ws", "websockets", "flask-socketio"] },
  { id: "docker", name: "Docker containerisation", trigger: /\b(docker\w*|containeri[sz]\w+|containers?)\b/i, path: [/(^|\/)(Dockerfile|Containerfile)$/, /(^|\/)(docker-)?compose\.ya?ml$/], pathIsImpl: true },
  { id: "kubernetes", name: "Kubernetes deployment", trigger: /\b(kubernetes|k8s|helm)\b/i, path: [/(^|\/)(k8s|kubernetes|helm|charts)\//, /deployment\.ya?ml$/], pathIsImpl: true },
  { id: "ci", name: "CI/CD pipeline", trigger: /\b(ci\/?cd|github actions|continuous (integration|deployment)|ci pipeline)\b/i, path: [/\.github\/workflows\//, /\.gitlab-ci\.ya?ml$/, /Jenkinsfile$/], pathIsImpl: true },
  { id: "deployment", name: "cloud deployment configuration", trigger: /\b(deploy(ed|ment|ing)?|hosted|vercel|heroku|render|netlify|aws|gcp|azure|fly\.io)\b/i, path: [/(^|\/)(vercel\.json|netlify\.toml|Procfile|fly\.toml|render\.ya?ml|app\.ya?ml|serverless\.ya?ml)$/], pathIsImpl: true },
  { id: "testing", name: "automated tests", trigger: /\b(unit tests?|tests?|testing|test coverage|tdd|pytest|jest|vitest)\b/i, path: [/\.(test|spec)\.[jt]sx?$/, /(^|\/)(tests?|__tests__)\/.+\.(py|[jt]sx?)$/, /(^|\/)test_\w+\.py$/], pathIsImpl: true },
  { id: "scraping", name: "web scraping", trigger: /\b(scrap(ed|ing|er|es)|crawl(ed|er|ing)?)\b/i, code: [/BeautifulSoup\(|scrapy\.Spider|puppeteer\.launch\(|page\.goto\(|requests\.get\([^)]*\)\.text/], deps: ["beautifulsoup4", "bs4", "scrapy", "puppeteer", "selenium"] },
  { id: "payments", name: "payments integration", trigger: /\b(payments?|stripe|razorpay|checkout)\b/i, code: [/stripe\.\w+\.create\(|new Stripe\(|razorpay\.\w+\.create\(|new Razorpay\(/], deps: ["stripe", "razorpay"] },
  { id: "frontend", name: "frontend interface", trigger: /\b(react|frontend|front-end|user interface|ui|responsive|components?|web app)\b/i,
    code: [/useState\(|useEffect\(|<template>|@Component\(|defineComponent\(|@media\s*\(/], generic: [/className=|<div\b/], deps: ["react", "vue", "svelte", "@angular/core", "next"] },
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
];
const FRAMEWORKS = ["React", "Vue", "Angular", "Django", "Flask", "Express"];

const CLAIM_VERB = /\b(built|develop(ed)?|implement(ed)?|design(ed)?|creat(ed)?|integrat(ed)?|deploy(ed)?|engineer(ed)?|automat(ed)?|architect(ed)?|train(ed)?|achiev(ed)?|reduc(ed)?|improv(ed)?|led|launch(ed)?|optimi[sz]ed|clean(ed)?|evaluat(ed)?|generat(ed)?|analy[sz]ed)\b/i;
const METRIC = /(\d+(\.\d+)?\s?(%|x|k\+?|\+|users|ms|seconds|requests|customers|downloads))|\b(improved|reduced|increased)\b.*\d/i;

/** Legacy line-based extraction, kept for the public demo's free-text path. Workspaces use lib/claims.ts. */
export function extractClaims(text: string, max = 8): string[] {
  const lines = text
    .split(/\n|•|●|▪|◦|(?<=\.)\s+(?=[A-Z])/)
    .map((l) => l.replace(/^[-–—*\s]+/, "").trim())
    .filter((l) => l.length >= 25 && l.length <= 240 && CLAIM_VERB.test(l) && !/\|/.test(l));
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

/** An excerpt is valid only if its file is in the tree AND its text really occurs in the retrieved content. */
export function validateExcerpt(ex: Excerpt, snap: Pick<Snap, "tree" | "files">): boolean {
  if (!snap.tree.includes(ex.file)) return false;
  const content = snap.files[ex.file];
  return typeof content === "string" && ex.text.length > 0 && content.includes(ex.text);
}

/** Lines that are imports, includes or comments: never implementation evidence. */
const NON_CODE = /^\s*(import\s|from\s+[\w.]+\s+import\s|export\s+\*\s+from|export\s+\{[^}]*\}\s+from|#include|using\s+[\w.]+;|package\s|const\s+\w+\s*=\s*require\(|(?:var|let)\s+\w+\s*=\s*require\(|\/\/|#|\*|\/\*|<!--|"""|''')/;

function matchLine(src: string, res: RegExp[]): { line: number; text: string } | null {
  const lines = src.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (!l.trim() || NON_CODE.test(l) || l.length > 400) continue;
    if (res.some((r) => r.test(l))) return { line: i + 1, text: l.trim().slice(0, 160) };
  }
  return null;
}

const STOP = new Set(["with", "using", "from", "into", "that", "this", "their", "which", "data", "model", "built", "developed", "created", "implemented", "project", "application", "system", "based", "used"]);
const keywords = (claim: string) => [...new Set(claim.toLowerCase().match(/[a-z][a-z0-9+#.]{3,}/g) ?? [])].filter((w) => !STOP.has(w)).slice(0, 12);

interface Inspection { source: number; docs: number; meaningful: boolean; complete: boolean }

export function inspectionOf(snap: Snap): Inspection {
  const paths = Object.keys(snap.files);
  const source = paths.filter((p) => fileKind(p) === "source").length;
  const docs = paths.filter((p) => fileKind(p) === "doc" || fileKind(p) === "config").length + (snap.readme && !paths.some((p) => /(^|\/)readme/i.test(p)) ? 1 : 0);
  return { source, docs, meaningful: source > 0, complete: !snap.truncated };
}

type Part = NonNullable<ClaimAudit["parts"]>[number];

/** Excerpts already cited for an aspect, so one generic line is not reused for unrelated claims (ATS-012). */
export type CitationLedger = Map<string, string>;

function assessAspect(a: Aspect, claim: string, snap: Snap, insp: Inspection, ledger: CitationLedger): Part & { generic?: boolean } {
  const kw = keywords(claim);
  const sources = Object.entries(snap.files).filter(([p]) => fileKind(p) === "source" || (a.pathIsImpl && fileKind(p) === "config"));
  // Rank candidate files by how much they relate to this specific claim.
  const relevance = (p: string, src: string) => kw.reduce((n, w) => n + (p.toLowerCase().includes(w) ? 3 : 0) + (src.slice(0, 6000).toLowerCase().includes(w) ? 1 : 0), 0);
  const ranked = sources.map(([p, s]) => ({ p, s, r: relevance(p, s) })).sort((x, y) => y.r - x.r);

  const pick = (res: RegExp[]) => {
    for (const { p, s } of ranked) {
      const hit = matchLine(s, res);
      if (!hit) continue;
      const key = `${p}:${hit.line}`;
      const owner = ledger.get(key);
      if (owner && owner !== a.id) continue;
      ledger.set(key, a.id);
      return { file: p, line: hit.line, text: hit.text };
    }
    return null;
  };

  const specific = a.code?.length ? pick(a.code) : null;
  const generic = !specific && a.generic?.length ? pick(a.generic) : null;
  const pathFiles = (a.path ?? []).length ? snap.tree.filter((p) => a.path!.some((r) => r.test(p))) : [];
  const depHits = (a.deps ?? []).filter((d) => snap.deps.includes(d));
  const docMention = !!snap.readme && new RegExp(a.trigger.source, "i").test(snap.readme);
  const where = `${snap.owner}/${snap.repo}`;

  const finish = (status: ClaimStatus, evidence: string, files: string[], excerpts: Excerpt[]): Part & { generic?: boolean } => {
    const vf = validateCitations(files, snap.tree);
    const ve = excerpts.filter((e) => validateExcerpt(e, snap)).slice(0, 2);
    if ((status === "Supported" || status === "Partially Supported") && vf.length === 0) {
      return { concept: a.name, status: "Unable to Verify", evidence: "The cited evidence could not be validated against the repository snapshot.", files: [], excerpts: [] };
    }
    return { concept: a.name, status, evidence, files: vf, excerpts: ve };
  };

  if (specific) return finish("Supported", `Implementation of ${a.name} in ${specific.file} (line ${specific.line}).`, [specific.file], [specific]);
  if (a.pathIsImpl && pathFiles.length) {
    const f = pathFiles[0];
    const content = snap.files[f];
    const ex = content ? matchLine(content, [/\S/]) : null;
    return finish("Supported", `${a.name[0].toUpperCase()}${a.name.slice(1)} configured in ${f}.`, [f], ex ? [{ file: f, line: ex.line, text: ex.text }] : []);
  }
  if (generic) {
    return { ...finish("Partially Supported", `Only generic library use was found (${generic.file}, line ${generic.line}); it does not show the specific work described.`, [generic.file], [generic]), generic: true };
  }
  const weak = [depHits.length ? `declares ${depHits.slice(0, 3).join(", ")}` : "", pathFiles.length ? `has files named like ${pathFiles[0]}` : "", docMention ? "mentions it in the README" : ""].filter(Boolean);
  if (!insp.meaningful) {
    return { concept: a.name, status: "Unable to Verify", evidence: `No source code could be inspected in ${where}${insp.docs ? ` (only ${insp.docs} documentation or configuration file${insp.docs > 1 ? "s" : ""})` : ""}.${weak.length ? ` The repository ${weak.join(" and ")}, which is not implementation evidence.` : ""}`, files: [], excerpts: [] };
  }
  if (weak.length) {
    return { concept: a.name, status: "Unable to Verify", evidence: `The repository ${weak.join(" and ")}, but no implementation of ${a.name} was found in the ${insp.source} inspected source file${insp.source > 1 ? "s" : ""}. Declarations, file names and documentation are not implementation evidence.`, files: [], excerpts: [] };
  }
  if (!insp.complete) return { concept: a.name, status: "Unable to Verify", evidence: `Not seen in the inspected files, but the repository listing was truncated, so it may exist elsewhere.`, files: [], excerpts: [] };
  return { concept: a.name, status: "Not Found", evidence: `Not detected in the ${insp.source} inspected source file${insp.source > 1 ? "s" : ""} of ${where}. It may exist in files that were not sampled.`, files: [], excerpts: [] };
}

function limitationText(snap: Snap, insp: Inspection, relation?: RepoRelation, extra?: string): string {
  const at = snap.commitSha ? ` at commit ${snap.commitSha.slice(0, 7)}` : "";
  const base = `Static inspection of ${insp.source} source file${insp.source === 1 ? "" : "s"} and ${insp.docs} document${insp.docs === 1 ? "" : "s"} out of ${snap.tree.length} in the repository${at}. It shows what the repository contains, not who wrote it, its quality, or that it runs.`;
  const who = relation === "third_party" || relation === "fork_or_tutorial"
    ? " This repository is a reference, fork or tutorial: its content is not credited as the candidate's own work."
    : relation === "unclear" ? " The resume does not say how the candidate was involved in this repository." : " The candidate's own contribution is not verified.";
  return [extra, base + who].filter(Boolean).join(" ");
}

export function verifyClaim(claim: string, snaps: Snap[], opts: { ledger?: CitationLedger; relation?: RepoRelation } = {}): ClaimAudit {
  const ledger = opts.ledger ?? new Map();
  const unable = (evidence: string, snap?: Snap): ClaimAudit => ({ claim, status: "Unable to Verify", evidence, files: [], excerpts: [],
    limitations: snap ? limitationText(snap, inspectionOf(snap), opts.relation) : "No repository evidence was examined for this statement.", repoUrl: snap ? repoUrlOf(snap) : undefined, commitSha: snap?.commitSha });
  if (snaps.length === 0) return unable("No accessible public repository was analysed for this claim.");
  const aspects = ASPECTS.filter((a) => a.trigger.test(claim));
  if (aspects.length === 0) {
    return METRIC.test(claim)
      ? unable("Quantitative outcome. Static code analysis cannot confirm it; ask for supporting data.", snaps[0])
      : unable("This statement names no specific technical feature that can be checked in code.", snaps[0]);
  }
  // Generic UI wording only counts when no more specific aspect is present.
  const relevant = aspects.length > 1 ? aspects.filter((a) => a.id !== "frontend" || /\b(react|vue|angular|svelte|frontend|front-end)\b/i.test(claim)) : aspects;

  let best: (ClaimAudit & { rank: number }) | null = null;
  for (const snap of snaps) {
    const insp = inspectionOf(snap);
    let stackNote = "";
    // Contradiction only when the claim names THIS repository and its manifest shows a different stack (F3).
    for (const st of STACKS) {
      if (!st.claim.test(claim) || snap.deps.length === 0) continue;
      const hasDep = st.deps.some((d) => snap.deps.includes(d));
      const hasExt = st.ext ? snap.tree.some((p) => st.ext!.test(p)) : false;
      if (hasDep || hasExt) continue;
      const rival = STACKS.find((o) => o.name !== st.name && FRAMEWORKS.includes(o.name) && FRAMEWORKS.includes(st.name) && o.deps.some((d) => snap.deps.includes(d)));
      if (!rival && st.name !== "TypeScript") continue;
      const detail = st.name === "TypeScript" ? "No TypeScript files or dependency were found." : `The dependency manifest shows ${rival!.name}, not ${st.name}.`;
      if (!claimNamesRepo(claim, snap)) { stackNote = `${detail} The claim does not name this repository and may refer to another project, so this is not treated as a contradiction.`; continue; }
      const manifest = snap.tree.find((p) => /(^|\/)(package\.json|requirements\.txt)$/.test(p));
      return { claim, status: "Contradicted", evidence: `${detail} The claim names this repository.`, files: manifest ? [manifest] : [], excerpts: [], limitations: limitationText(snap, insp, opts.relation, "Based on the dependency manifest."), repoUrl: repoUrlOf(snap), commitSha: snap.commitSha };
    }

    const parts = relevant.map((a) => assessAspect(a, claim, snap, insp, ledger));
    const sup = parts.filter((p) => p.status === "Supported").length;
    const some = parts.filter((p) => p.status === "Supported" || p.status === "Partially Supported").length;
    const status: ClaimStatus = sup === parts.length ? "Supported" : some > 0 ? "Partially Supported" : parts.every((p) => p.status === "Not Found") ? "Not Found" : "Unable to Verify";
    const files = [...new Set(parts.flatMap((p) => p.files))].slice(0, 6);
    const excerpts = parts.flatMap((p) => p.excerpts).slice(0, 4);
    const evidence = parts.length === 1 ? parts[0].evidence : parts.map((p) => `${p.concept}: ${p.evidence}`).join(" ");
    const audit: ClaimAudit & { rank: number } = {
      claim, status, evidence, files, excerpts, limitations: limitationText(snap, insp, opts.relation, stackNote || undefined), repoUrl: repoUrlOf(snap), commitSha: snap.commitSha,
      parts: parts.length > 1 ? parts.map(({ concept, status: s, evidence: e, files: f, excerpts: x }) => ({ concept, status: s, evidence: e, files: f, excerpts: x })) : undefined,
      rank: RANK[status] * 10 + sup,
    };
    if (!best || audit.rank > best.rank) best = audit;
  }
  const { rank: _r, ...out } = best!;
  void _r;
  return out;
}

const RANK: Record<ClaimStatus, number> = { Supported: 5, "Partially Supported": 4, Contradicted: 3, "Not Found": 2, "Unable to Verify": 1 };

/** Combine audits of the same claim list from several repositories, keeping the strongest finding for each claim. */
export function mergeAudits(existing: ClaimAudit[], incoming: ClaimAudit[]): ClaimAudit[] {
  const out = existing.map((e) => ({ ...e }));
  for (const inc of incoming) {
    const i = out.findIndex((e) => e.claim === inc.claim);
    if (i === -1) out.push(inc);
    else if (RANK[inc.status] > RANK[out[i].status]) out[i] = inc;
  }
  return out;
}

/** Kept for API compatibility. Authorship or AI-assistance "signals" are not produced (F6): they are not evidence. */
export function aiIndicators(_snaps: Snap[]): string[] {
  void _snaps;
  return [];
}

const shortClaim = (c: string, n = 120) => {
  const t = c.replace(/\s+/g, " ").trim();
  if (t.length <= n) return t;
  const cut = t.slice(0, n);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), 40))}…`;
};
const asVerbPhrase = (c: string) => { const t = shortClaim(c); return /^[A-Z][a-z]/.test(t) ? t[0].toLowerCase() + t.slice(1) : t; };

/**
 * Interview questions about the candidate's OWN stated work (ATS-005, ATS-013). Questions never ask about
 * arbitrary functions in a repository, and never about third-party code the candidate only referenced.
 */
export function repoAnchoredQuestions(snaps: Snap[], claims: ClaimAudit[], relation?: RepoRelation): { q: string; anchor: string }[] {
  const qs: { q: string; anchor: string }[] = [];
  if (relation === "third_party" || relation === "fork_or_tutorial") {
    const s = snaps[0];
    if (s) qs.push({ q: `You listed ${s.owner}/${s.repo} as a reference. What did you build yourself using what you learned from it, and where can we see it?`, anchor: repoUrlOf(s) });
    return qs;
  }
  for (const c of claims) {
    if (qs.length >= 5) break;
    if (c.status === "Supported" && c.files[0]) {
      qs.push({ q: `In ${c.files[0]}, walk me through how you ${asVerbPhrase(c.claim)}. Which parts did you write, and what would you change now?`, anchor: c.files[0] });
    } else if (c.status === "Partially Supported" && c.parts?.length) {
      const has = c.parts.filter((p) => p.status === "Supported").map((p) => p.concept);
      const lacks = c.parts.filter((p) => p.status !== "Supported").map((p) => p.concept);
      qs.push({ q: has.length
        ? `You wrote that you ${asVerbPhrase(c.claim)}. The repository shows ${has.join(" and ")} but not ${lacks.join(" or ")}. Where is that part, and what was your role?`
        : `You wrote that you ${asVerbPhrase(c.claim)}. Only generic library use is visible in the code. How did you implement the specific part?`, anchor: c.files[0] ?? c.repoUrl ?? "resume" });
    } else if (c.status === "Partially Supported") {
      qs.push({ q: `You wrote that you ${asVerbPhrase(c.claim)}. The code shows only generic use so far. How did you implement it, and how did you check it worked?`, anchor: c.files[0] ?? c.repoUrl ?? "resume" });
    } else if (c.status !== "Contradicted") {
      qs.push({ q: `Walk me through how you ${asVerbPhrase(c.claim)}. Which files or commits show this work?`, anchor: c.repoUrl ?? "resume" });
    } else {
      qs.push({ q: `Your resume says: "${shortClaim(c.claim, 100)}". The repository's manifest suggests a different stack. Can you explain?`, anchor: c.files[0] ?? c.repoUrl ?? "resume" });
    }
  }
  return qs.slice(0, 5);
}

export interface RepoAnalysis {
  claims: ClaimAudit[];
  evidencedSkills: string[];
  aiIndicators: string[];
  questions: { q: string; anchor: string }[];
  inspection: { sourceFiles: number; docFiles: number; meaningful: boolean };
}

export function analyze(claimTexts: string[], snaps: Snap[], relation?: RepoRelation): RepoAnalysis {
  const ledger: CitationLedger = new Map();
  const claims = claimTexts.map((c) => verifyClaim(c, snaps, { ledger, relation }));
  const ev = new Set<string>();
  for (const s of snaps) evidencedSkills(s.deps, Object.fromEntries(Object.entries(s.files).filter(([p]) => fileKind(p) === "source")), s.tree).forEach((x) => ev.add(x));
  const insp = snaps.map(inspectionOf);
  return {
    claims, evidencedSkills: [...ev], aiIndicators: [], questions: repoAnchoredQuestions(snaps, claims, relation),
    inspection: { sourceFiles: insp.reduce((a, i) => a + i.source, 0), docFiles: insp.reduce((a, i) => a + i.docs, 0), meaningful: insp.some((i) => i.meaningful) },
  };
}

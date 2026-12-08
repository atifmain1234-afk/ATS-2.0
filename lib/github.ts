import type { RepoSnapshot } from "./types";

/** Strict allow-list: https://github.com/<owner>/<repo> only. Prevents SSRF / open-fetch abuse. */
const REPO_RE = /^https:\/\/github\.com\/([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9._-]{1,100})\/?$/;

export function parseRepoUrl(url: string): { owner: string; repo: string } | null {
  const clean = url.trim().replace(/\.git$/, "").replace(/#.*$/, "").replace(/\?.*$/, "");
  const m = REPO_RE.exec(clean);
  if (!m) return null;
  const repo = m[2];
  if (repo === "." || repo === ".." || repo.startsWith(".")) return null;
  return { owner: m[1], repo };
}

/** Pull public GitHub repo URLs out of free text (resume). */
export function extractRepoUrls(text: string, max = 3): string[] {
  const found = new Set<string>();
  // Resumes often omit the scheme ("github.com/user/repo").
  const re = /(?<![\w.@/])(?:https?:\/\/)?(?:www\.)?github\.com\/[A-Za-z0-9-]+\/[A-Za-z0-9._-]+/gi;
  for (const m of text.matchAll(re)) {
    const p = parseRepoUrl(`https://${m[0].replace(/^https?:\/\//i, "").replace(/^www\./i, "")}`);
    if (p) found.add(`https://github.com/${p.owner}/${p.repo}`);
    if (found.size >= max) break;
  }
  return [...found];
}

const API = "https://api.github.com";
const MAX_FILE_BYTES = 60_000;
const MAX_TOTAL_BYTES = 450_000;
const MAX_REQUESTS = 28;
const DEADLINE_MS = 20_000;
const MAX_SOURCE_FILES = 12;
const MAX_DOC_FILES = 4;
export const SOURCE_EXT = /\.(ts|tsx|js|jsx|mjs|cjs|py|ipynb|java|go|rb|rs|cpp|cc|c|h|hpp|cs|php|kt|swift|vue|svelte|scala|r|sql|sh)$/i;
/** Documentation and build/config files, including extensionless ones (README, Dockerfile, Procfile, Makefile). */
export const DOC_RE = /(^|\/)(readme|license|contributing|changelog)(\.[a-z]+)?$|\.(md|rst|txt)$/i;
export const CONFIG_RE = /(^|\/)(Dockerfile|Containerfile|Procfile|Makefile|docker-compose\.ya?ml|compose\.ya?ml|vercel\.json|netlify\.toml|fly\.toml|render\.ya?ml|app\.ya?ml)$|(^|\/)\.github\/workflows\/[^/]+\.ya?ml$/i;
export const MANIFEST_RE = /(^|\/)(package\.json|requirements\.txt|pyproject\.toml|pom\.xml|go\.mod|Cargo\.toml|Gemfile|environment\.ya?ml|setup\.py)$/;
export type FileKind = "source" | "doc" | "config" | "manifest" | "other";
export const fileKind = (p: string): FileKind => MANIFEST_RE.test(p) ? "manifest" : CONFIG_RE.test(p) ? "config" : DOC_RE.test(p) ? "doc" : SOURCE_EXT.test(p) ? "source" : "other";
const SKIP_DIRS = /(^|\/)(node_modules|dist|build|\.next|vendor|__pycache__|\.git|coverage|public|assets)\//;
const TRUNCATION_DIRS = ["src", "app", "lib", "server", "backend", "api", "routes", "tests", "test", "models", "services", "components"];

export class RepoError extends Error {
  constructor(public code: "invalid" | "not_found" | "rate_limited" | "failed" | "limit", msg: string) {
    super(msg);
  }
}

/** Every request in one analysis shares a budget: request count, bytes and wall-clock time. */
class Budget {
  requests = 0;
  bytes = 0;
  readonly started = Date.now();
  spend() {
    if (++this.requests > MAX_REQUESTS) throw new RepoError("limit", "Request budget for this analysis was exhausted.");
    if (Date.now() - this.started > DEADLINE_MS) throw new RepoError("limit", "Analysis time budget was exhausted.");
  }
  addBytes(n: number) {
    this.bytes += n;
  }
  get bytesLeft() {
    return Math.max(0, MAX_TOTAL_BYTES - this.bytes);
  }
}

const GH_HOST = "api.github.com";

/** Redirects are followed manually and only to api.github.com over https. */
async function gh(b: Budget, path: string, raw = false): Promise<Response> {
  b.spend();
  const headers: Record<string, string> = {
    "User-Agent": "ats-2-0-forensics",
    Accept: raw ? "application/vnd.github.raw" : "application/vnd.github+json",
  };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  let url = `${API}${path}`;
  for (let hop = 0; hop < 3; hop++) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 8000);
    try {
      const res = await fetch(url, { headers, signal: ctl.signal, cache: "no-store", redirect: "manual" });
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get("location");
        const next = loc ? new URL(loc, url) : null;
        if (!next || next.protocol !== "https:" || next.hostname !== GH_HOST) throw new RepoError("failed", "Blocked a redirect outside api.github.com.");
        url = next.toString();
        continue;
      }
      return res;
    } finally {
      clearTimeout(t);
    }
  }
  throw new RepoError("failed", "Too many redirects.");
}

/** Reads a text body but never more than the per-file and remaining total budget. */
async function readCapped(b: Budget, res: Response): Promise<string> {
  // Stream and stop at the cap: an oversized body is never downloaded in full.
  const limit = Math.min(MAX_FILE_BYTES, b.bytesLeft);
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let got = 0;
  try {
    while (got < limit) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      const take = value.subarray(0, Math.max(0, limit - got));
      chunks.push(take);
      got += take.length;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  b.addBytes(got);
  const buf = new Uint8Array(got);
  let off = 0;
  for (const c of chunks) { buf.set(c, off); off += c.length; }
  return new TextDecoder("utf-8", { fatal: false }).decode(buf);
}

function rankSource(p: string): number {
  let s = 0;
  if (/(^|\/)(src|app|lib|server|api|routes|controllers|models|services|components)\//.test(p)) s += 3;
  if (/(index|main|app|server|route|handler|service|model)\.[a-z]+$/i.test(p)) s += 2;
  if (/(test|spec|__tests__)/i.test(p)) s += 1;
  s -= p.split("/").length * 0.3;
  return s;
}

export interface Snapshot extends RepoSnapshot {
  commits: number | null;
  defaultBranch: string;
  filesInspected: number;
  /** Every file was read at this commit, so the report can be reproduced and cited. */
  commitSha: string;
  bytesRead: number;
  requests: number;
  /** Inspected file counts by kind, so "nothing inspected" is never confused with "nothing found". */
  sourceFiles: number;
  docFiles: number;
  /** GitHub metadata used to describe the repository's relationship to the candidate (never as proof). */
  fork: boolean;
  parent: string | null;
  stars: number;
  ownerType: string | null;
}

/** Static inspection only: files are read as text through the GitHub API and never executed. */
export async function snapshotRepo(url: string): Promise<Snapshot> {
  const parsed = parseRepoUrl(url);
  if (!parsed) throw new RepoError("invalid", "Only https://github.com/<owner>/<repo> URLs are accepted.");
  const { owner, repo } = parsed;
  const b = new Budget();
  const base = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;

  const meta = await gh(b, base);
  if (meta.status === 404) throw new RepoError("not_found", "Repository not found or private.");
  if (meta.status === 403 || meta.status === 429) throw new RepoError("rate_limited", "GitHub rate limit reached. Try again later or configure GITHUB_TOKEN.");
  if (!meta.ok) throw new RepoError("failed", `GitHub returned ${meta.status}.`);
  const info = (await meta.json()) as { default_branch: string; description?: string | null; language?: string | null; size?: number; fork?: boolean; parent?: { full_name?: string }; stargazers_count?: number; owner?: { type?: string } };
  const branch = info.default_branch;

  // Pin the snapshot: resolve the branch head once and read everything at that commit.
  const commitsRes = await gh(b, `${base}/commits?per_page=1&sha=${encodeURIComponent(branch)}`);
  if (commitsRes.status === 403 || commitsRes.status === 429) throw new RepoError("rate_limited", "GitHub rate limit reached. Try again later or configure GITHUB_TOKEN.");
  if (!commitsRes.ok) throw new RepoError("failed", "Could not resolve the latest commit.");
  const head = ((await commitsRes.json().catch(() => [])) as { sha?: string }[])[0]?.sha ?? "";
  if (!/^[0-9a-f]{40}$/.test(head)) throw new RepoError("failed", "The repository has no commits to inspect.");
  const ref = `ref=${head}`;
  const [treeRes, readmeRes] = await Promise.all([
    gh(b, `${base}/git/trees/${head}?recursive=1`),
    gh(b, `${base}/readme?${ref}`, true),
  ]);
  if (!treeRes.ok) throw new RepoError("failed", "Could not read repository tree.");
  const treeJson = (await treeRes.json()) as { tree: { path: string; type: string; size?: number }[]; truncated?: boolean };
  const blobs = treeJson.tree.filter((n) => n.type === "blob" && !SKIP_DIRS.test(n.path));

  // A truncated recursive tree is incomplete. Fetch the most relevant directories individually instead.
  if (treeJson.truncated) {
    const seen = new Set(blobs.map((x) => x.path));
    const roots = (await (await gh(b, `${base}/contents?${ref}`)).json().catch(() => [])) as { name: string; path: string; type: string; size?: number }[];
    const dirs = Array.isArray(roots) ? roots.filter((r) => r.type === "dir" && TRUNCATION_DIRS.includes(r.name)).slice(0, 6) : [];
    if (Array.isArray(roots)) for (const r of roots) if (r.type === "file" && !seen.has(r.path)) { blobs.push({ path: r.path, type: "blob", size: r.size }); seen.add(r.path); }
    for (const d of dirs) {
      const list = (await (await gh(b, `${base}/contents/${encodeURIComponent(d.path)}?${ref}`)).json().catch(() => [])) as { path: string; type: string; size?: number }[];
      if (Array.isArray(list)) for (const f of list) if (f.type === "file" && !seen.has(f.path) && !SKIP_DIRS.test(f.path)) { blobs.push({ path: f.path, type: "blob", size: f.size }); seen.add(f.path); }
    }
  }
  const tree = blobs.map((x) => x.path).slice(0, 3000);

  let commits: number | null = null;
  if (commitsRes.ok) {
    const link = commitsRes.headers.get("link");
    const last = link?.match(/[?&]page=(\d+)>; rel="last"/);
    commits = last ? parseInt(last[1], 10) : 1;
  }
  const readme = readmeRes.ok ? await readCapped(b, readmeRes) : "";

  const depPaths = blobs.filter((x) => MANIFEST_RE.test(x.path)).slice(0, 4);
  const srcPaths = blobs
    .filter((x) => fileKind(x.path) === "source" && (x.size ?? 0) < MAX_FILE_BYTES && (x.size ?? 1) > 0)
    .sort((p, q) => rankSource(q.path) - rankSource(p.path))
    .slice(0, MAX_SOURCE_FILES);
  // Documentation and build files are read too (extensionless README, Dockerfile …). They describe the
  // repository but are never treated as implementation evidence on their own.
  const docPaths = blobs
    .filter((x) => (fileKind(x.path) === "config" || fileKind(x.path) === "doc") && (x.size ?? 1) > 0 && (x.size ?? 0) < MAX_FILE_BYTES)
    .sort((p, q) => p.path.split("/").length - q.path.split("/").length || (fileKind(q.path) === "config" ? 1 : 0) - (fileKind(p.path) === "config" ? 1 : 0))
    .slice(0, MAX_DOC_FILES);

  const files: Record<string, string> = {};
  const deps: string[] = [];
  for (const f of [...depPaths, ...srcPaths, ...docPaths]) {
    if (b.bytesLeft <= 0) break;
    try {
      const r = await gh(b, `${base}/contents/${f.path.split("/").map(encodeURIComponent).join("/")}?${ref}`, true);
      if (!r.ok) continue;
      const text = await readCapped(b, r);
      if (depPaths.includes(f)) deps.push(...extractDeps(f.path, text));
      files[f.path] = text; // manifests are kept too so excerpts from them can be validated
    } catch (e) {
      if (e instanceof RepoError && e.code === "limit") break;
    }
  }
  return {
    owner, repo, tree, readme, deps: [...new Set(deps)], files, truncated: !!treeJson.truncated,
    description: info.description ?? undefined, language: info.language ?? null,
    commits, defaultBranch: branch, filesInspected: Object.keys(files).length,
    commitSha: head, bytesRead: b.bytes, requests: b.requests,
    sourceFiles: Object.keys(files).filter((p) => fileKind(p) === "source").length,
    docFiles: Object.keys(files).filter((p) => fileKind(p) === "doc" || fileKind(p) === "config").length + (readme && !Object.keys(files).some((p) => /(^|\/)readme/i.test(p)) ? 1 : 0),
    fork: !!info.fork, parent: info.parent?.full_name ?? null, stars: info.stargazers_count ?? 0, ownerType: info.owner?.type ?? null,
  };
}

export function extractDeps(path: string, text: string): string[] {
  if (path.endsWith("package.json")) {
    try {
      const j = JSON.parse(text);
      return Object.keys({ ...(j.dependencies ?? {}), ...(j.devDependencies ?? {}) }).map((d) => d.toLowerCase());
    } catch {
      return [];
    }
  }
  if (path.endsWith("requirements.txt")) {
    return text.split("\n").map((l) => l.trim().split(/[=<>~! \[]/)[0].toLowerCase()).filter((l) => l && !l.startsWith("#"));
  }
  return (text.toLowerCase().match(/[a-z][a-z0-9_.-]{2,}/g) ?? []).slice(0, 200);
}

"use client";
import { useState } from "react";
import type { ClaimAudit, RepoRun } from "@/lib/types";
import ClaimTable from "./ClaimTable";
import { Chip } from "./ui";

interface Res { claims: ClaimAudit[]; evidencedSkills: string[]; aiIndicators: string[]; questions: { q: string; anchor: string }[]; run: RepoRun; error?: string }

export default function LiveCheck() {
  const [url, setUrl] = useState("");
  const [claims, setClaims] = useState("Built a REST API with Express and authentication.\nImplemented unit tests for the core logic.\nDeveloped a responsive React frontend.");
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<Res | null>(null);

  async function run() {
    setBusy(true); setRes(null);
    const list = claims.split("\n").map((l) => l.trim()).filter((l) => l.length >= 5).slice(0, 10);
    try {
      const r = await fetch("/api/verify", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ repoUrl: url.trim(), claims: list }) });
      setRes(await r.json());
    } catch { setRes({ error: "Network error. The live check is unavailable, but the demo batch still works." } as Res); }
    setBusy(false);
  }

  return (
    <div className="panel p-5">
      <h2 className="text-base font-semibold text-white">Live forensic check</h2>
      <p className="mt-1 text-sm text-neutral-400">Audit claims against any one public GitHub repository. Static analysis only: files are read through the GitHub API and never executed. Live results depend on GitHub availability and rate limits.</p>
      <div className="mt-4 grid gap-3">
        <label className="grid gap-1 text-xs text-neutral-400">Repository URL
          <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://github.com/owner/repo" className="rounded-lg border border-ink-600 bg-ink-950 px-3 py-2 font-mono text-sm text-neutral-100" />
        </label>
        <label className="grid gap-1 text-xs text-neutral-400">Resume claims, one per line
          <textarea value={claims} onChange={(e) => setClaims(e.target.value)} rows={4} className="rounded-lg border border-ink-600 bg-ink-950 px-3 py-2 text-sm text-neutral-100" />
        </label>
        <button className="btn btn-primary w-fit" disabled={busy || !url.trim()} onClick={run}>{busy ? "Inspecting repository…" : "Run forensic audit"}</button>
      </div>
      {res?.error && <p className="mt-3 rounded-lg border border-warn/40 bg-warn/10 p-3 text-sm text-warn" role="alert">{res.error}</p>}
      {res && !res.error && (
        <div className="mt-5 space-y-5">
          <p className="text-xs text-neutral-400">{res.run.filesInspected} of {res.run.filesInTree} files inspected{res.run.commits ? ` · ${res.run.commits} commits` : ""}{res.run.truncated ? " · tree was truncated, key directories fetched individually" : ""} · questions by {res.run.ai === "gemini" ? "Gemini (validated)" : "deterministic rules"}</p>
          <ClaimTable claims={res.claims} />
          {res.evidencedSkills.length > 0 && <div className="flex flex-wrap gap-1.5">{res.evidencedSkills.map((s) => <Chip key={s} tone="ok">{s}</Chip>)}</div>}
          {res.questions.length > 0 && <ol className="list-decimal space-y-2 pl-5 text-sm text-neutral-200">{res.questions.map((q, i) => <li key={i}>{q.q}</li>)}</ol>}
          {res.aiIndicators.length > 0 && <ul className="space-y-1 text-xs text-neutral-400">{res.aiIndicators.map((a) => <li key={a}>· {a}</li>)}</ul>}
        </div>
      )}
    </div>
  );
}

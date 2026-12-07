import type { ClaimAudit } from "@/lib/types";
import { StatusPill } from "./ui";

export function fileHref(repoUrl: string | undefined, file: string, line?: number): string | null {
  if (!repoUrl) return null;
  return `${repoUrl}/blob/HEAD/${file.split("/").map(encodeURIComponent).join("/")}${line ? `#L${line}` : ""}`;
}

export default function ClaimTable({ claims, sample }: { claims: ClaimAudit[]; sample?: boolean }) {
  if (claims.length === 0) return <p className="text-sm text-neutral-500">No checkable claims were extracted from this resume.</p>;
  return (
    <ul className="divide-y divide-ink-800">
      {claims.map((c, i) => (
        <li key={i} className="py-4 first:pt-0 last:pb-0">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <p className="max-w-[44ch] flex-1 text-sm text-neutral-100">{c.claim}</p>
            <StatusPill s={c.status} />
          </div>
          <p className="mt-2 text-sm text-neutral-400">{c.evidence}</p>

          {c.files.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5" aria-label="Cited files">
              {c.files.map((f) => {
                const href = sample ? null : fileHref(c.repoUrl, f);
                return href ? (
                  <a key={f} href={href} target="_blank" rel="noopener noreferrer" className="rounded border border-ink-600 px-1.5 py-0.5 font-mono text-[11px] text-info hover:bg-ink-800">{f}</a>
                ) : (
                  <span key={f} title={sample ? "Path in a synthetic demo snapshot" : undefined} className="rounded border border-ink-700 px-1.5 py-0.5 font-mono text-[11px] text-neutral-300">{f}</span>
                );
              })}
            </div>
          )}

          {c.excerpts.map((e) => (
            <figure key={`${e.file}:${e.line}`} className="mt-2 overflow-hidden rounded-lg border border-ink-700 bg-ink-950">
              <figcaption className="border-b border-ink-700 px-3 py-1 font-mono text-[11px] text-neutral-500">{e.file}:{e.line} <span className="text-ok">· validated in snapshot</span></figcaption>
              <pre className="scroll-thin overflow-x-auto px-3 py-2 font-mono text-xs text-neutral-200"><code>{e.text}</code></pre>
            </figure>
          ))}

          <p className="mt-2 text-xs leading-relaxed text-neutral-500"><span className="font-medium text-neutral-400">Limitations: </span>{c.limitations}</p>
        </li>
      ))}
    </ul>
  );
}

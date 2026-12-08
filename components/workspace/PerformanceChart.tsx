"use client";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";

export interface Bar {
  id: string; name: string; href: string; rank: number;
  score: number; like: number | null; coverage: number; awarded: number; assessable: number;
  provisional: boolean; status: string;
}

const TOP = 15;
const H = 300, PAD_L = 40, PAD_R = 12, PAD_T = 18, PAD_B = 78;

const short = (n: string) => (n.length > 16 ? `${n.slice(0, 15)}…` : n);

/**
 * Automatic candidate performance chart: one column per ranked candidate, ordered by rank, from stored
 * evaluations only. Solid columns are complete assessments; hatched columns are provisional (some criteria are
 * still pending). Unranked candidates are listed separately and never drawn as zero.
 */
export function PerformanceChart({ bars, like, scoreLabel, onSelect }: {
  bars: Bar[];
  like: { ok: boolean; criteria: string[]; assessable: number };
  scoreLabel: string;
  /** Opens a candidate in place (the public demo) instead of navigating to its profile. */
  onSelect?: (id: string) => void;
}) {
  const router = useRouter();
  const [mode, setMode] = useState<"overall" | "like">("overall");
  const [all, setAll] = useState(false);
  const [hover, setHover] = useState<number | null>(null);

  const data = useMemo(() => {
    const list = mode === "like"
      ? bars.filter((b) => b.like !== null).slice().sort((a, b) => b.like! - a.like! || b.coverage - a.coverage || a.name.localeCompare(b.name))
      : bars;
    return all ? list : list.slice(0, TOP);
  }, [bars, mode, all]);

  const slot = 56;
  const W = Math.max(560, PAD_L + PAD_R + data.length * slot);
  const plotH = H - PAD_T - PAD_B;
  const y = (v: number) => PAD_T + plotH - (v / 100) * plotH;
  const colW = Math.min(36, slot * 0.62);
  const value = (b: Bar) => (mode === "like" ? b.like ?? 0 : b.score);
  const total = mode === "like" ? bars.filter((b) => b.like !== null).length : bars.length;

  return (
    <figure className="panel p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <figcaption className="text-sm text-muted">
          {mode === "overall"
            ? <>{scoreLabel} out of 100 on the current criteria. Showing {data.length} of {total} ranked candidates.</>
            : <>Compared only on the {like.criteria.length} criteria assessed for every candidate ({like.assessable} points).</>}
        </figcaption>
        <div role="group" aria-label="Score to show" className="inline-flex rounded-md border border-line-strong p-0.5 text-sm">
          {(["overall", "like"] as const).map((m) => (
            <button key={m} type="button" aria-pressed={mode === m} onClick={() => { setMode(m); setHover(null); }}
              className={`rounded px-2.5 py-1 ${mode === m ? "bg-accent text-white" : "text-fg-2 hover:bg-sunken"}`}>
              {m === "overall" ? "Overall" : "Like-for-like"}
            </button>
          ))}
        </div>
      </div>

      {mode === "like" && !like.ok ? (
        <p className="rounded-md bg-sunken px-4 py-6 text-center text-sm text-muted">Too few criteria are assessed for every candidate to compare them like for like. Add reviewer scores to the pending criteria first.</p>
      ) : (
        <div className="relative overflow-x-auto">
          <svg viewBox={`0 0 ${W} ${H}`} width="100%" style={{ minWidth: data.length > 8 ? W : undefined }} className="block h-auto" aria-labelledby="perf-title perf-desc" role="group">
            <title id="perf-title">Candidate scores by rank</title>
            <desc id="perf-desc">Column chart of normalised scores from 0 to 100. The same data is in the ranked table below.</desc>
            <defs>
              <pattern id="hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                <rect width="6" height="6" fill="rgb(var(--accent) / 0.18)" />
                <line x1="0" y1="0" x2="0" y2="6" stroke="rgb(var(--accent))" strokeWidth="2.2" />
              </pattern>
            </defs>
            {[0, 25, 50, 75, 100].map((t) => (
              <g key={t}>
                <line x1={PAD_L} x2={W - PAD_R} y1={y(t)} y2={y(t)} stroke="rgb(var(--line))" strokeDasharray={t === 0 ? undefined : "3 3"} />
                <text x={PAD_L - 8} y={y(t) + 4} textAnchor="end" fontSize="11" fill="rgb(var(--muted))" className="num">{t}</text>
              </g>
            ))}
            {data.map((b, i) => {
              const v = value(b);
              const cx = PAD_L + i * slot + slot / 2;
              const top = y(v);
              return (
                <a key={b.id} href={b.href} aria-label={`Rank ${b.rank}: ${b.name}, ${mode === "like" ? "like-for-like" : ""} score ${v}, coverage ${b.coverage}%${b.provisional ? ", provisional" : ""}, ${b.status}`}
                  onClick={(e) => { e.preventDefault(); if (onSelect) onSelect(b.id); else router.push(b.href); }}
                  onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} onFocus={() => setHover(i)} onBlur={() => setHover(null)}
                  className="cursor-pointer outline-none">
                  <rect x={cx - slot / 2} y={PAD_T} width={slot} height={plotH} fill={hover === i ? "rgb(var(--sunken))" : "transparent"} />
                  <rect x={cx - colW / 2} y={top} width={colW} height={Math.max(1, y(0) - top)} rx="3"
                    fill={b.provisional ? "url(#hatch)" : "rgb(var(--accent))"} stroke={b.provisional ? "rgb(var(--accent))" : "none"} strokeWidth="1" />
                  {colW >= 22 && <text x={cx} y={top - 5} textAnchor="middle" fontSize="11" fontWeight="600" fill="rgb(var(--fg))" className="num">{v}</text>}
                  <text x={cx} y={y(0) + 14} textAnchor="end" fontSize="11" fill={hover === i ? "rgb(var(--fg))" : "rgb(var(--fg-2))"} transform={`rotate(-38 ${cx} ${y(0) + 14})`}>{short(b.name)}</text>
                </a>
              );
            })}
          </svg>
          {hover !== null && data[hover] && (() => {
            const b = data[hover];
            const left = ((PAD_L + hover * slot + slot / 2) / W) * 100;
            return (
              <div role="tooltip" className="pointer-events-none absolute top-1 z-10 w-56 -translate-x-1/2 rounded-md border border-line bg-surface p-2.5 text-sm shadow-pop" style={{ left: `clamp(7rem, ${left}%, calc(100% - 7rem))` }}>
                <p className="font-medium text-fg">#{b.rank} {b.name}</p>
                <p className="num text-fg-2">{mode === "like" ? `Like-for-like ${b.like}` : `Score ${b.score}`} · {b.awarded}/{b.assessable} points</p>
                <p className="text-muted">Coverage {b.coverage}%{b.provisional ? ", provisional" : ", complete"}</p>
                <p className="text-muted">{b.status}</p>
              </div>
            );
          })()}
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-sm text-muted">
        <span className="flex flex-wrap items-center gap-4">
          <span className="inline-flex items-center gap-1.5"><svg width="14" height="14" aria-hidden="true"><rect width="14" height="14" rx="2" fill="rgb(var(--accent))" /></svg>All criteria assessed</span>
          <span className="inline-flex items-center gap-1.5"><svg width="14" height="14" aria-hidden="true"><rect width="14" height="14" rx="2" fill="url(#hatch)" stroke="rgb(var(--accent))" /></svg>Provisional: some criteria pending</span>
        </span>
        {total > TOP && <button type="button" className="link" onClick={() => setAll((x) => !x)}>{all ? `Show top ${TOP}` : `Show all ${total}`}</button>}
      </div>
    </figure>
  );
}

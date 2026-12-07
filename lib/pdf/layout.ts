/** Shared PDF text layout and diagnostics, used by the server ingestion pipeline and the in-browser demo. */

export interface TextItemLike { str: string; transform: number[] }

export type DiagnosticCode = "multi_column" | "low_text" | "no_text" | "truncated" | "encrypted" | "invalid" | "not_pdf" | "too_large" | "hash_mismatch" | "note";

export interface Diagnostic { code: DiagnosticCode; page?: number; message: string }

export const MAX_PAGES = 10;

/** Groups text items into visual lines (top to bottom, left to right) and measures wide horizontal gaps. */
export function layoutPage(items: TextItemLike[]): { text: string; lines: number; wideRatio: number } {
  const rows = new Map<number, { x: number; s: string }[]>();
  for (const it of items) {
    if (!it.str?.trim()) continue;
    const y = Math.round(it.transform[5] / 3);
    const arr = rows.get(y) ?? [];
    arr.push({ x: it.transform[4], s: it.str });
    rows.set(y, arr);
  }
  let wide = 0;
  const lines: string[] = [];
  for (const y of [...rows.keys()].sort((a, b) => b - a)) {
    const row = rows.get(y)!.sort((a, b) => a.x - b.x);
    if (row.some((it, i) => i > 0 && it.x - row[i - 1].x > 150)) wide++;
    lines.push(row.map((i) => i.s).join(" "));
  }
  return { text: lines.join("\n"), lines: lines.length, wideRatio: lines.length ? wide / lines.length : 0 };
}

/** Per-page warnings. None of them lowers a score; they tell the recruiter what to check by hand. */
export function pageDiagnostics(page: number, l: { text: string; lines: number; wideRatio: number }): Diagnostic[] {
  const out: Diagnostic[] = [];
  const chars = l.text.replace(/\s/g, "").length;
  if (chars === 0) out.push({ code: "no_text", page, message: `Page ${page}: no text layer (likely a scanned image). OCR is not supported; enter details by hand. Not penalised.` });
  else if (chars < 25) out.push({ code: "low_text", page, message: `Page ${page}: very little text extracted. It may be partly scanned. Not penalised.` });
  if (l.lines > 8 && l.wideRatio > 0.3) out.push({ code: "multi_column", page, message: `Page ${page}: possible multi-column layout; reading order may be mixed. Check extracted details. Not penalised.` });
  return out;
}

/** Overall extraction quality from per-page text. */
export function extractionLevel(pages: string[]): "complete" | "partial" | "none" {
  const readable = pages.filter((p) => p.replace(/\s/g, "").length >= 25).length;
  if (readable === 0) return pages.some((p) => p.trim()) ? "partial" : "none";
  return readable === pages.length ? "complete" : "partial";
}

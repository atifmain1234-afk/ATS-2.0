/** Shared PDF text layout and diagnostics, used by the server ingestion pipeline and the in-browser demo. */

export interface TextItemLike { str: string; transform: number[]; width?: number }

export type DiagnosticCode = "multi_column" | "unreliable_order" | "low_text" | "no_text" | "truncated" | "encrypted" | "invalid" | "not_pdf" | "too_large" | "hash_mismatch" | "note";

export interface Diagnostic { code: DiagnosticCode; page?: number; message: string }

export const MAX_PAGES = 10;

export interface PageLayout {
  text: string;
  lines: number;
  /** Share of lines that still contain a wide horizontal gap after layout. */
  wideRatio: number;
  /** 2 when a column gutter was found and the columns were read one after the other. */
  columns: 1 | 2;
  /** False when positions suggest side-by-side text that could not be separated: reading order may be mixed. */
  reliable: boolean;
}

interface Item { x: number; y: number; w: number; s: string; size: number; measured: boolean }

const BIN = 4;

function rowsOf(items: Item[]) {
  const rows = new Map<number, Item[]>();
  for (const it of items) {
    const k = Math.round(it.y / 3);
    const arr = rows.get(k) ?? [];
    arr.push(it);
    rows.set(k, arr);
  }
  return [...rows.entries()].sort((a, b) => b[0] - a[0]).map(([k, r]) => ({ k, items: r.sort((a, b) => a.x - b.x) }));
}

function joinRow(items: Item[]): string {
  let out = "";
  items.forEach((it, i) => {
    if (i === 0) { out = it.s; return; }
    const prev = items[i - 1];
    const gap = it.x - (prev.x + prev.w);
    // pdfjs sometimes splits one word into fragments; only glue them when the width is actually measured.
    out += prev.measured && gap < prev.size * 0.12 ? it.s : ` ${it.s}`;
  });
  return out.replace(/\s+/g, " ").trim();
}

/** Finds a vertical gutter in the middle of the page that almost no row crosses. */
function findGutter(rows: { items: Item[] }[], left: number, right: number): { g0: number; g1: number } | null {
  const width = right - left;
  if (width < 200 || rows.length < 6) return null;
  const n = Math.ceil(width / BIN);
  const cover = new Array<number>(n).fill(0);
  for (const r of rows) {
    const marked = new Uint8Array(n);
    for (const it of r.items) {
      const a = Math.max(0, Math.floor((it.x - left) / BIN));
      const b = Math.min(n - 1, Math.ceil((it.x + it.w - left) / BIN));
      for (let i = a; i <= b; i++) marked[i] = 1;
    }
    for (let i = 0; i < n; i++) cover[i] += marked[i];
  }
  const lo = Math.floor(n * 0.18), hi = Math.ceil(n * 0.82);
  const limit = Math.max(1, Math.floor(rows.length * 0.08));
  let best: [number, number] | null = null;
  for (let i = lo; i < hi; i++) {
    if (cover[i] > limit) continue;
    let j = i;
    while (j + 1 < hi && cover[j + 1] <= limit) j++;
    if (!best || j - i > best[1] - best[0]) best = [i, j];
    i = j;
  }
  if (!best || (best[1] - best[0] + 1) * BIN < 14) return null;
  const g0 = left + best[0] * BIN, g1 = left + (best[1] + 1) * BIN;
  const leftRows = rows.filter((r) => r.items.some((it) => it.x + it.w <= g0 + 2)).length;
  const rightRows = rows.filter((r) => r.items.some((it) => it.x >= g1 - 2)).length;
  return leftRows >= 4 && rightRows >= 4 ? { g0, g1 } : null;
}

/**
 * Groups text items into lines in reading order. Two-column resumes are detected from a vertical gutter and
 * read column by column (left, then right), so sentences from different columns are never interleaved.
 */
export function layoutPage(raw: TextItemLike[]): PageLayout {
  const items: Item[] = [];
  for (const it of raw) {
    if (!it.str?.trim()) continue;
    const size = Math.abs(it.transform[0]) || 10;
    const measured = typeof it.width === "number" && it.width > 0;
    items.push({ x: it.transform[4], y: it.transform[5], w: measured ? it.width! : it.str.length * size * 0.5, s: it.str, size, measured });
  }
  if (items.length === 0) return { text: "", lines: 0, wideRatio: 0, columns: 1, reliable: true };
  const rows = rowsOf(items);
  const left = Math.min(...items.map((i) => i.x));
  const right = Math.max(...items.map((i) => i.x + i.w));
  const wideGap = (r: Item[]) => r.some((it, i) => i > 0 && it.x - (r[i - 1].x + r[i - 1].w) > 60);

  const gutter = findGutter(rows, left, right);
  if (gutter) {
    const { g0, g1 } = gutter;
    const header: string[] = [], leftCol: string[] = [], rightCol: string[] = [], footer: string[] = [];
    const columnKeys = rows.filter((r) => !r.items.some((it) => it.x < g0 && it.x + it.w > g1)).map((r) => r.k);
    const top = Math.max(...columnKeys), bottom = Math.min(...columnKeys);
    for (const r of rows) {
      const spans = r.items.some((it) => it.x < g0 && it.x + it.w > g1);
      if (spans) { (r.k > top ? header : r.k < bottom ? footer : leftCol).push(joinRow(r.items)); continue; }
      const l = r.items.filter((it) => it.x + it.w / 2 < (g0 + g1) / 2);
      const rr = r.items.filter((it) => it.x + it.w / 2 >= (g0 + g1) / 2);
      if (l.length) leftCol.push(joinRow(l));
      if (rr.length) rightCol.push(joinRow(rr));
    }
    const lines = [...header, ...leftCol, ...rightCol, ...footer].filter(Boolean);
    return { text: lines.join("\n"), lines: lines.length, wideRatio: 0, columns: 2, reliable: true };
  }

  let wide = 0;
  const lines: string[] = [];
  for (const r of rows) {
    if (wideGap(r.items)) wide++;
    lines.push(joinRow(r.items));
  }
  const wideRatio = lines.length ? wide / lines.length : 0;
  return { text: lines.join("\n"), lines: lines.length, wideRatio, columns: 1, reliable: !(lines.length > 8 && wideRatio > 0.3) };
}

/** Per-page warnings. None of them lowers a score; they tell the recruiter what to check by hand. */
export function pageDiagnostics(page: number, l: Pick<PageLayout, "text" | "lines" | "wideRatio"> & Partial<Pick<PageLayout, "columns" | "reliable">>): Diagnostic[] {
  const out: Diagnostic[] = [];
  const chars = l.text.replace(/\s/g, "").length;
  if (chars === 0) out.push({ code: "no_text", page, message: `Page ${page}: no text layer (likely a scanned image). OCR is not supported; enter details by hand. Not penalised.` });
  else if (chars < 25) out.push({ code: "low_text", page, message: `Page ${page}: very little text extracted. It may be partly scanned. Not penalised.` });
  if (l.columns === 2) out.push({ code: "multi_column", page, message: `Page ${page}: two-column layout detected and read column by column. Check the extracted details.` });
  const reliable = l.reliable ?? !(l.lines > 8 && l.wideRatio > 0.3);
  if (!reliable) out.push({ code: "unreliable_order", page, message: `Page ${page}: side-by-side text could not be separated, so the reading order may be mixed. Claims from this page need a human check and are not used as evidence. Not penalised.` });
  return out;
}

/** Pages whose reading order is not trustworthy (from stored diagnostics). */
export const unreliablePages = (diagnostics: Diagnostic[] | null | undefined): number[] =>
  [...new Set((diagnostics ?? []).filter((d) => d.code === "unreliable_order" && d.page).map((d) => d.page!))];

/** Overall extraction quality from per-page text. */
export function extractionLevel(pages: string[]): "complete" | "partial" | "none" {
  const readable = pages.filter((p) => p.replace(/\s/g, "").length >= 25).length;
  if (readable === 0) return pages.some((p) => p.trim()) ? "partial" : "none";
  return readable === pages.length ? "complete" : "partial";
}

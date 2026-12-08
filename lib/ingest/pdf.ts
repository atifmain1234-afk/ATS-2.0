import "server-only";
import { MAX_PAGES, layoutPage, pageDiagnostics, extractionLevel, type Diagnostic } from "@/lib/pdf/layout";

export interface ParsedPdf {
  pages: string[];
  totalPages: number;
  diagnostics: Diagnostic[];
  extraction: "complete" | "partial" | "none";
}

export class PdfError extends Error {
  constructor(public code: "encrypted" | "invalid" | "not_pdf", message: string) { super(message); this.name = "PdfError"; }
}

export const isPdfMagic = (b: Uint8Array) => b.length > 5 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 && b[4] === 0x2d; // %PDF-

let loaded: Promise<typeof import("pdfjs-dist/legacy/build/pdf.mjs")> | null = null;

/** pdfjs in Node: the worker runs on the main thread (no worker file to locate at runtime). */
function pdfjs() {
  loaded ??= (async () => {
    const worker = await import("pdfjs-dist/legacy/build/pdf.worker.mjs");
    (globalThis as { pdfjsWorker?: unknown }).pdfjsWorker = worker;
    return import("pdfjs-dist/legacy/build/pdf.mjs");
  })();
  return loaded;
}

/** Text extraction with page numbers and layout diagnostics. Never executes document scripts. */
export async function parsePdfBytes(bytes: Uint8Array): Promise<ParsedPdf> {
  if (!isPdfMagic(bytes)) throw new PdfError("not_pdf", "The file is not a PDF.");
  const lib = await pdfjs();
  let doc;
  try {
    doc = await lib.getDocument({ data: bytes.slice(), isEvalSupported: false, disableFontFace: true, useSystemFonts: false, stopAtErrors: false, verbosity: 0 }).promise;
  } catch (e) {
    const name = (e as Error)?.name;
    if (name === "PasswordException") throw new PdfError("encrypted", "The PDF is password-protected. Ask for an unprotected copy.");
    throw new PdfError("invalid", "The PDF could not be read (damaged or unsupported).");
  }
  try {
    const count = Math.min(doc.numPages, MAX_PAGES);
    const pages: string[] = [];
    const diagnostics: Diagnostic[] = [];
    for (let p = 1; p <= count; p++) {
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      const l = layoutPage(content.items.filter((i): i is { str: string; transform: number[]; width: number } & typeof i => "str" in i));
      pages.push(l.text);
      diagnostics.push(...pageDiagnostics(p, l));
      page.cleanup();
    }
    if (doc.numPages > count) diagnostics.push({ code: "truncated", message: `Only the first ${count} of ${doc.numPages} pages were read.` });
    return { pages, totalPages: doc.numPages, diagnostics, extraction: extractionLevel(pages) };
  } finally {
    await doc.destroy();
  }
}

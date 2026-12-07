/** Builds small synthetic PDFs for tests (no real candidate data, nothing binary committed). */
export interface PdfText { x: number; y: number; text: string }

export function makePdf(pages: PdfText[][], opts: { encrypted?: boolean } = {}): Uint8Array {
  const objs: string[] = [];
  const add = (s: string) => objs.push(s);
  add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"); // 1
  const pagesId = 2 + pages.length * 2;
  const kids: string[] = [];
  const esc = (t: string) => t.replace(/[\\()]/g, (m) => "\\" + m);
  for (const items of pages) {
    const stream = items.map((i) => `BT /F1 10 Tf ${i.x} ${i.y} Td (${esc(i.text)}) Tj ET`).join("\n");
    add(`<< /Length ${Buffer.byteLength(stream, "latin1")} >>\nstream\n${stream}\nendstream`);
    const c = objs.length;
    add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 1 0 R >> >> /Contents ${c} 0 R >>`);
    kids.push(`${objs.length} 0 R`);
  }
  add(`<< /Type /Pages /Kids [${kids.join(" ")}] /Count ${pages.length} >>`);
  add(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`);
  const catalog = objs.length;
  let encrypt = "";
  if (opts.encrypted) {
    const hex = (n: number) => "<" + "ab".repeat(n) + ">";
    add(`<< /Filter /Standard /V 1 /R 2 /Length 40 /P -4 /O ${hex(32)} /U ${hex(32)} >>`);
    encrypt = ` /Encrypt ${objs.length} 0 R /ID [<0123456789abcdef0123456789abcdef> <0123456789abcdef0123456789abcdef>]`;
  }
  let out = "%PDF-1.4\n";
  const offs: number[] = [];
  objs.forEach((o, i) => { offs.push(Buffer.byteLength(out, "latin1")); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = Buffer.byteLength(out, "latin1");
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("");
  out += `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R${encrypt} >>\nstartxref\n${xref}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(out, "latin1"));
}

/** Lines stacked top-down in one column. */
export const column = (lines: string[], x = 72, top = 740): PdfText[] => lines.map((text, i) => ({ x, y: top - i * 14, text }));

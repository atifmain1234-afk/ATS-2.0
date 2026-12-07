/** Spreadsheet-safe CSV: quotes every cell and neutralises formula injection (=, +, -, @, tab, CR). */
export function toCsv(rows: Record<string, string | number | null | undefined>[], columns: string[]): string {
  const cell = (v: unknown) => {
    let s = v === null || v === undefined ? "" : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return `"${s.replace(/"/g, '""')}"`;
  };
  return [columns.map(cell).join(","), ...rows.map((r) => columns.map((c) => cell(r[c])).join(","))].join("\r\n");
}

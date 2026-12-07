import { describe, it, expect } from "vitest";
import { toCsv } from "@/lib/recruitment/export";

describe("CSV export", () => {
  it("quotes every cell, escapes quotes and neutralises spreadsheet formulas", () => {
    const csv = toCsv([{ name: '=HYPERLINK("http://x")', note: 'said "hi"', score: 74.3, empty: null }, { name: "+1", note: "-2", score: "@cmd", empty: "" }], ["name", "note", "score", "empty"]);
    const lines = csv.split("\r\n");
    expect(lines[0]).toBe('"name","note","score","empty"');
    expect(lines[1]).toBe('"\'=HYPERLINK(""http://x"")","said ""hi""","74.3",""');
    expect(lines[2]).toBe('"\'+1","\'-2","\'@cmd",""');
  });
});

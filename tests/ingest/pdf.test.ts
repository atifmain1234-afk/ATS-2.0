import { describe, it, expect } from "vitest";
import { parsePdfBytes, PdfError, isPdfMagic } from "@/lib/ingest/pdf";
import { extractCandidate } from "@/lib/ingest/extract";
import { makePdf, column } from "../fixtures/pdf";

const RESUME = ["Asha Verma", "asha.verma@example.com  +91 98765 43210", "B.Tech Computer Science, Example University 2023", "Software Engineer Intern, 6 months, React and Node.js", "Skills: SQL, REST APIs, Testing", "github.com/asha-example/shop-api"];

describe("server-side PDF parsing", () => {
  it("extracts text per page in reading order", async () => {
    const r = await parsePdfBytes(makePdf([column(RESUME), column(["Projects", "Built a REST API with JWT authentication and PostgreSQL"])]));
    expect(r.totalPages).toBe(2);
    expect(r.pages[0].split("\n")[0]).toBe("Asha Verma");
    expect(r.pages[1]).toMatch(/JWT authentication/);
    expect(r.extraction).toBe("complete");
    expect(r.diagnostics).toEqual([]);
  });
  it("flags a page with no text layer (scanned) without failing the document", async () => {
    const r = await parsePdfBytes(makePdf([column(RESUME), []]));
    expect(r.extraction).toBe("partial");
    expect(r.diagnostics).toContainEqual(expect.objectContaining({ code: "no_text", page: 2 }));
  });
  it("reports a fully scanned document as having no text", async () => {
    const r = await parsePdfBytes(makePdf([[], []]));
    expect(r.extraction).toBe("none");
    expect(r.diagnostics.filter((d) => d.code === "no_text")).toHaveLength(2);
  });
  it("detects a likely multi-column layout", async () => {
    const left = column(Array.from({ length: 12 }, (_, i) => `Left column line ${i} with text`), 40);
    const right = column(Array.from({ length: 12 }, (_, i) => `Right column ${i}`), 360);
    const r = await parsePdfBytes(makePdf([[...left, ...right]]));
    expect(r.diagnostics).toContainEqual(expect.objectContaining({ code: "multi_column", page: 1 }));
  });
  it("reads at most 10 pages and says so", async () => {
    const r = await parsePdfBytes(makePdf(Array.from({ length: 12 }, (_, i) => column([`Page ${i + 1} content with enough text to count as readable material here`]))));
    expect(r.pages).toHaveLength(10);
    expect(r.diagnostics).toContainEqual(expect.objectContaining({ code: "truncated" }));
  });
  it("rejects non-PDF bytes, damaged PDFs and password-protected PDFs with clear errors", async () => {
    await expect(parsePdfBytes(new TextEncoder().encode("hello world, not a pdf"))).rejects.toMatchObject({ code: "not_pdf" });
    await expect(parsePdfBytes(new TextEncoder().encode("%PDF-1.4\n garbage without structure"))).rejects.toBeInstanceOf(PdfError);
    await expect(parsePdfBytes(makePdf([column(RESUME)], { encrypted: true }))).rejects.toMatchObject({ code: "encrypted" });
  });
  it("checks magic bytes", () => {
    expect(isPdfMagic(new TextEncoder().encode("%PDF-1.7"))).toBe(true);
    expect(isPdfMagic(new TextEncoder().encode("<html>"))).toBe(false);
  });
});

describe("structured extraction with page references", () => {
  it("extracts contact details, skills, education, experience and repositories with their pages", async () => {
    const r = await parsePdfBytes(makePdf([column(RESUME.slice(0, 3)), column(RESUME.slice(3))]));
    const p = extractCandidate(r.pages);
    expect(p.name).toMatchObject({ value: "Asha Verma", page: 1 });
    expect(p.email).toMatchObject({ value: "asha.verma@example.com", page: 1 });
    expect(p.phone?.value).toMatch(/98765/);
    expect(p.education[0]).toMatchObject({ page: 1 });
    expect(p.experience[0]).toMatchObject({ page: 2 });
    expect(p.skills.find((s) => s.name === "SQL")).toMatchObject({ page: 2 });
    expect(p.repos).toEqual(["https://github.com/asha-example/shop-api"]);
  });
  it("invents nothing when there is no text", () => {
    const p = extractCandidate(["", ""]);
    expect(p).toMatchObject({ name: null, email: null, phone: null, skills: [], education: [], repos: [], claims: [] });
  });
});

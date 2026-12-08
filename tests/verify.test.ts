import { describe, it, expect } from "vitest";
import { verifyClaim, validateCitations, validateExcerpt, extractClaims, mergeAudits, type Snap } from "@/lib/verify";

const snap = (over: Partial<Snap> = {}): Snap => ({
  owner: "o", repo: "r", tree: ["package.json", "server.js", "tests/a.test.js"], readme: "", deps: ["express"],
  files: { "server.js": "const app = express();\napp.get('/x', (req,res)=>res.send('ok'))", "package.json": '{"dependencies":{"express":"4"}}' }, truncated: false, commits: 5, ...over,
});

describe("claim verification", () => {
  it("is Unable to Verify when no repository was analysed", () => {
    expect(verifyClaim("Built a REST API for orders", []).status).toBe("Unable to Verify");
  });
  it("is Supported only with implementation evidence, and cites a validated excerpt", () => {
    const s = snap();
    const r = verifyClaim("Developed a REST API with Express", [s]);
    expect(r.status).toBe("Supported");
    expect(r.excerpts.length).toBeGreaterThan(0);
    expect(r.excerpts.every((e) => validateExcerpt(e, s))).toBe(true);
    expect(r.limitations.length).toBeGreaterThan(10);
  });
  it("never treats a dependency declaration as implementation evidence (ATS-010)", () => {
    const s = snap({ tree: ["package.json"], files: { "package.json": '{"dependencies":{"tensorflow":"2"}}' }, deps: ["tensorflow"] });
    const r = verifyClaim("Developed a machine learning image classifier using TensorFlow", [s]);
    expect(r.status).toBe("Unable to Verify");
    expect(r.evidence).toMatch(/no source code could be inspected|not implementation evidence/i);
    expect(r.files).toEqual([]);
  });
  it("marks absent features Not Found", () => {
    expect(verifyClaim("Implemented real-time chat with WebSockets", [snap()]).status).toBe("Not Found");
  });
  it("contradicts only when the claim names the inspected repository (F3)", () => {
    const vue = snap({ repo: "shop-ui", deps: ["vue", "express"] });
    const elsewhere = verifyClaim("Designed a React frontend", [vue]);
    expect(elsewhere.status).not.toBe("Contradicted");
    expect(elsewhere.limitations).toMatch(/not treated as a contradiction/);
    expect(verifyClaim("Designed the React frontend of shop-ui", [vue]).status).toBe("Contradicted");
    expect(verifyClaim("Built github.com/o/shop-ui in React", [vue]).status).toBe("Contradicted");
  });
  it("decomposes composite claims into per-feature findings with their own citations (F7)", () => {
    const s = snap({ tree: ["package.json", "server.js", "tests/a.test.js", "auth/login.js"], deps: ["express", "jsonwebtoken"],
      files: { "server.js": "const app = express();\napp.get('/x', (req,res)=>res.send('ok'))", "auth/login.js": "const t = jwt.sign(user, k)", "package.json": "{}" } });
    const r = verifyClaim("Built a REST API with JWT authentication and real-time WebSocket updates", [s]);
    expect(r.parts?.map((p) => p.concept).sort()).toEqual(["REST API", "authentication", "real-time messaging"].sort());
    expect(r.parts?.find((p) => p.concept === "real-time messaging")?.status).toBe("Not Found");
    expect(r.parts?.find((p) => p.concept === "authentication")?.files).toContain("auth/login.js");
    expect(r.status).toBe("Partially Supported"); // not every part is supported
    for (const p of r.parts ?? []) if (p.status === "Supported" || p.status === "Partially Supported") expect(p.files.length).toBeGreaterThan(0);
  });
  it("does not verify quantitative outcomes statically", () => {
    expect(verifyClaim("Improved revenue by 40%", [snap()]).status).toBe("Unable to Verify");
  });
});

describe("citation validation", () => {
  const s = snap();
  it("accepts an existing file path and drops a non-existing one", () => {
    expect(validateCitations(["server.js", "ghost.ts"], s.tree)).toEqual(["server.js"]);
  });
  it("accepts a real excerpt", () => {
    expect(validateExcerpt({ file: "server.js", line: 1, text: "const app = express();" }, s)).toBe(true);
  });
  it("rejects a fabricated excerpt in a real file", () => {
    expect(validateExcerpt({ file: "server.js", line: 1, text: "app.use(helmet())" }, s)).toBe(false);
  });
  it("rejects an excerpt that cites a path outside the tree", () => {
    expect(validateExcerpt({ file: "evil/secret.js", line: 1, text: "const app = express();" }, s)).toBe(false);
  });
  it("rejects an excerpt for a file whose content was not retrieved", () => {
    expect(validateExcerpt({ file: "tests/a.test.js", line: 1, text: "describe(" }, s)).toBe(false);
  });
});

describe("claim handling", () => {
  it("keeps action statements and ignores headings", () => {
    expect(extractClaims("Projects\nBuilt a booking API with Express and PostgreSQL.\nSkills: React")).toHaveLength(1);
  });
  it("merges per-repository audits keeping the strongest finding", () => {
    const base = (status: "Not Found" | "Supported") => ({ claim: "c", status, evidence: "", files: [], excerpts: [], limitations: "" });
    expect(mergeAudits([base("Not Found")], [base("Supported")])[0].status).toBe("Supported");
    expect(mergeAudits([base("Supported")], [base("Not Found")])[0].status).toBe("Supported");
  });
});

import { describe, it, expect, vi, afterEach } from "vitest";
import { snapshotRepo, RepoError } from "@/lib/github";
import { analyze, validateExcerpt } from "@/lib/verify";

const files: Record<string, string> = {
  "package.json": JSON.stringify({ dependencies: { express: "4", jsonwebtoken: "9" }, devDependencies: { vitest: "2" } }),
  "src/server.js": "const app = express();\napp.get('/orders', (req,res)=>res.json([]));\nfunction signToken(u){ return jwt.sign(u, process.env.S) }",
  "tests/orders.test.js": "describe('orders', () => { it('lists', () => {}) })",
};
const json = (o: unknown, h: Record<string, string> = {}) => new Response(JSON.stringify(o), { status: 200, headers: h });

function mockGitHub(extra?: (u: string) => Response | undefined) {
  const f = vi.fn(async (input: string | URL) => {
    const u = String(input);
    expect(new URL(u).hostname).toBe("api.github.com"); // nothing else is ever fetched
    const x = extra?.(u); if (x) return x;
    if (/\/repos\/o\/r$/.test(u)) return json({ default_branch: "main", description: "d", language: "JavaScript" });
    if (u.includes("/git/trees/")) return json({ tree: Object.keys(files).map((p) => ({ path: p, type: "blob", size: 400 })) });
    if (u.endsWith("/readme")) return new Response("# Orders API", { status: 200 });
    if (u.includes("/commits?")) return json([{}], { link: '<https://api.github.com/x?page=42>; rel="last"' });
    const m = u.match(/\/contents\/(.+)$/);
    if (m) { const k = decodeURIComponent(m[1]); return new Response(files[k] ?? "", { status: files[k] ? 200 : 404 }); }
    return new Response("", { status: 404 });
  });
  vi.stubGlobal("fetch", f);
  return f;
}
afterEach(() => vi.unstubAllGlobals());

describe("snapshotRepo + analyze (mocked GitHub API)", () => {
  it("inspects statically and returns validated excerpts for implementation claims", async () => {
    mockGitHub();
    const snap = await snapshotRepo("https://github.com/o/r");
    expect(snap.commits).toBe(42);
    expect(snap.deps).toContain("express");
    const res = analyze(["Built a REST API with Express and JWT authentication.", "Developed real-time chat using WebSockets."], [snap]);
    expect(res.claims[0].status).toBe("Supported");
    expect(res.claims[0].excerpts.every((e) => validateExcerpt(e, snap))).toBe(true);
    expect(res.claims[1].status).toBe("Not Found");
    expect(res.questions.length).toBeGreaterThan(0);
  });
  it("refuses non-GitHub URLs before any network call", async () => {
    const f = vi.fn(); vi.stubGlobal("fetch", f);
    await expect(snapshotRepo("https://evil.example/a/b")).rejects.toBeInstanceOf(RepoError);
    expect(f).not.toHaveBeenCalled();
  });
  it("blocks a redirect that leaves api.github.com", async () => {
    mockGitHub((u) => (/\/repos\/o\/r$/.test(u) ? new Response("", { status: 301, headers: { location: "https://169.254.169.254/latest/meta-data" } }) : undefined));
    await expect(snapshotRepo("https://github.com/o/r")).rejects.toThrow(/redirect/i);
  });
  it("reports a missing repository honestly", async () => {
    mockGitHub((u) => (/\/repos\/o\/r$/.test(u) ? new Response("", { status: 404 }) : undefined));
    await expect(snapshotRepo("https://github.com/o/r")).rejects.toMatchObject({ code: "not_found" });
  });
  it("reports rate limiting instead of failing silently", async () => {
    mockGitHub((u) => (/\/repos\/o\/r$/.test(u) ? new Response("", { status: 403 }) : undefined));
    await expect(snapshotRepo("https://github.com/o/r")).rejects.toMatchObject({ code: "rate_limited" });
  });
  it("falls back to fetching key directories individually when the tree is truncated", async () => {
    mockGitHub((u) => {
      if (u.includes("/git/trees/")) return json({ truncated: true, tree: [{ path: "README.md", type: "blob", size: 10 }] });
      if (/\/contents$/.test(u)) return json([{ name: "src", path: "src", type: "dir" }, { name: "package.json", path: "package.json", type: "file", size: 120 }]);
      if (/\/contents\/src$/.test(u)) return json([{ path: "src/server.js", type: "file", size: 200 }]);
      return undefined;
    });
    const snap = await snapshotRepo("https://github.com/o/r");
    expect(snap.truncated).toBe(true);
    expect(snap.tree).toContain("src/server.js");
    expect(Object.keys(snap.files)).toContain("src/server.js");
  });
});

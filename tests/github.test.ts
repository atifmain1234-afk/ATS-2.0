import { describe, it, expect } from "vitest";
import { parseRepoUrl, extractRepoUrls } from "@/lib/github";

describe("GitHub URL validation (SSRF guard)", () => {
  it("accepts valid public repository URLs", () => {
    expect(parseRepoUrl("https://github.com/vercel/next.js")).toEqual({ owner: "vercel", repo: "next.js" });
    expect(parseRepoUrl("https://github.com/a/b/")).toEqual({ owner: "a", repo: "b" });
    expect(parseRepoUrl("https://github.com/a/b.git")).toEqual({ owner: "a", repo: "b" });
  });
  it.each([
    ["invalid hostname", "https://github.com.evil.com/a/b"],
    ["lookalike path host", "https://evil.com/github.com/a/b"],
    ["plain http", "http://github.com/a/b"],
    ["malformed", "not a url"],
    ["empty", ""],
    ["owner only", "https://github.com/a"],
    ["unsupported deep path", "https://github.com/a/b/tree/main"],
    ["unexpected port", "https://github.com:8080/a/b"],
    ["embedded credentials", "https://user:pass@github.com/a/b"],
    ["embedded user only", "https://user@github.com/a/b"],
    ["cloud metadata SSRF", "https://169.254.169.254/latest/meta-data"],
    ["localhost SSRF", "https://localhost/a/b"],
    ["file scheme", "file:///etc/passwd"],
    ["dot-dot repo", "https://github.com/a/.."],
    ["leading dash owner", "https://github.com/-bad/repo"],
    ["api host", "https://api.github.com/repos/a/b"],
  ])("rejects %s", (_n, u) => {
    expect(parseRepoUrl(u)).toBeNull();
  });
});

describe("extractRepoUrls", () => {
  it("finds, normalises and de-duplicates repo links in resume text", () => {
    const t = "see http://www.github.com/x/y and https://github.com/x/y plus https://github.com/p/q/issues";
    expect(extractRepoUrls(t)).toEqual(["https://github.com/x/y", "https://github.com/p/q"]);
  });
  it("caps the number of repositories", () => {
    const t = [1, 2, 3, 4, 5].map((i) => `https://github.com/u/r${i}`).join(" ");
    expect(extractRepoUrls(t, 3)).toHaveLength(3);
  });
});

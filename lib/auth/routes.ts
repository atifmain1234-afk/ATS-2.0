/** Pages that require a signed-in organization member. The landing page "/" and the demo "/demo" never do. */
const PROTECTED = [/^\/orgs(\/|$)/, /^\/invite(\/|$)/];

export const isProtectedPath = (pathname: string) => PROTECTED.some((r) => r.test(pathname));

/**
 * Only same-site relative paths are allowed after sign-in (prevents open redirects such as //evil.com or /\evil.com).
 */
export function safeNextPath(next: string | null | undefined, fallback = "/orgs"): string {
  if (!next || typeof next !== "string") return fallback;
  if (next.length > 512) return fallback;
  if (!next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) return fallback;
  if (/[\u0000-\u001f\\]/.test(next)) return fallback;
  try {
    const u = new URL(next, "http://local.invalid");
    if (u.origin !== "http://local.invalid") return fallback;
    return u.pathname + u.search;
  } catch {
    return fallback;
  }
}

export const loginRedirectPath = (pathWithSearch: string) => safeNextPath(pathWithSearch);

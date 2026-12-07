export type ActionResult = { error?: string; message?: string; link?: string } | null;

const RLS = /row-level security|permission denied/i;

/** Maps database and auth errors to safe user-facing text. Unexpected errors are logged, never swallowed silently. */
export function toUserError(e: unknown, context: string): string {
  const err = e as { message?: string; code?: string; name?: string };
  const msg = err?.message ?? String(e);
  if (err?.name === "AuthzError" || err?.name === "SigningNotConfigured") return msg;
  if (err?.code === "P0001") return msg; // raised deliberately by our own SQL functions, already user-safe
  if (RLS.test(msg) || err?.code === "42501") return "You don't have permission to do that.";
  if (err?.code === "23514") return "Some of the values are not valid.";
  console.error(`[${context}]`, msg);
  return "Something went wrong. Please try again.";
}

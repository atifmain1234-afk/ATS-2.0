"use client";
import { startTransition, useActionState, useState, type ReactNode } from "react";
import type { ActionResult } from "@/lib/auth/action-result";

/** Form bound to a server action. Shows pending, error, success and one-time links (e.g. invite URLs). */
export default function ActionForm({ action, children, className, inline }: {
  action: (prev: ActionResult, form: FormData) => Promise<ActionResult>;
  children: ReactNode;
  className?: string;
  inline?: boolean;
}) {
  const [state, formAction, pending] = useActionState(action, null);
  return (
    <form
      action={formAction}
      // Dispatch manually so React does not reset the fields when the server returns an error.
      onSubmit={(e) => { e.preventDefault(); const data = new FormData(e.currentTarget); startTransition(() => formAction(data)); }}
      className={className}
      aria-busy={pending}
    >
      <fieldset disabled={pending} className={inline ? "contents" : "grid gap-3"}>{children}</fieldset>
      <div aria-live="polite">
        {state?.error && <p role="alert" className="mt-2 text-sm text-bad">{state.error}</p>}
        {state?.message && <p className="mt-2 text-sm text-ok">{state.message}</p>}
        {state?.link && <OneTimeLink link={state.link} />}
      </div>
    </form>
  );
}

function OneTimeLink({ link }: { link: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <input readOnly value={link} aria-label="Invitation link" onFocus={(e) => e.currentTarget.select()} className="input min-w-0 flex-1 font-mono text-xs" />
      <button type="button" className="btn" onClick={async () => { try { await navigator.clipboard.writeText(link); setCopied(true); } catch { setCopied(false); } }}>{copied ? "Copied" : "Copy"}</button>
    </div>
  );
}

export function Submit({ children, variant = "default", full }: { children: ReactNode; variant?: "default" | "primary" | "danger"; full?: boolean }) {
  const cls = variant === "primary" ? "btn btn-primary" : variant === "danger" ? "btn btn-danger" : "btn";
  return <button type="submit" className={`${cls} ${full ? "w-full" : "w-fit"}`}>{children}</button>;
}

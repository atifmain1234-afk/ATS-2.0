export function Field({ label, hint, ...p }: React.InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string }) {
  return (
    <label className="grid gap-1 text-xs text-neutral-400">
      {label}
      <input {...p} className="rounded-lg border border-ink-600 bg-ink-950 px-3 py-2 text-sm text-white" />
      {hint && <span className="text-[11px] text-neutral-500">{hint}</span>}
    </label>
  );
}

export function Field({ label, hint, ...p }: React.InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string }) {
  return (
    <label className="grid gap-1.5 text-sm font-medium text-fg">
      {label}
      <input {...p} className="input font-normal" />
      {hint && <span className="text-xs font-normal text-muted">{hint}</span>}
    </label>
  );
}

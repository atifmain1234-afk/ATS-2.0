import { Check } from "lucide-react";

export interface Step { label: string; done: boolean }

export default function Stepper({ steps }: { steps: Step[] }) {
  const current = steps.findIndex((s) => !s.done);
  return (
    <ol className="grid gap-2 sm:grid-cols-3 lg:grid-cols-9" aria-label="Recruitment workflow progress">
      {steps.map((s, i) => (
        <li key={s.label} aria-current={i === current ? "step" : undefined}
          className={`flex items-center gap-2 rounded-lg border px-2.5 py-2 text-xs ${s.done ? "border-ok/40 text-ok" : i === current ? "border-white text-white" : "border-ink-700 text-neutral-500"}`}>
          <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[10px] ${s.done ? "border-ok bg-ok/10" : "border-current"}`}>{s.done ? <Check size={12} /> : i + 1}</span>
          <span className="leading-tight">{s.label}</span>
        </li>
      ))}
    </ol>
  );
}

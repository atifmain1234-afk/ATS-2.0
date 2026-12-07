"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { processUpload } from "@/app/orgs/[orgId]/recruitment-actions";

/** Re-runs server processing for a document whose processing failed (the stored file is reused). */
export default function RetryButton({ orgId, docId }: { orgId: string; docId: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <span className="inline-flex items-center gap-2">
      <button type="button" className="btn !px-2 !py-1 text-xs" disabled={pending}
        onClick={() => start(async () => { const r = await processUpload(orgId, docId); setMsg(r.message); router.refresh(); })}>
        {pending ? "Retrying…" : "Retry"}
      </button>
      {msg && <span className="text-xs text-neutral-400">{msg}</span>}
    </span>
  );
}

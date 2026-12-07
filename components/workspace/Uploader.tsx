"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Upload } from "lucide-react";
import { createBrowserSupabase } from "@/lib/supabase/browser";
import { processUpload, refreshVacancy, registerUploads } from "@/app/orgs/[orgId]/recruitment-actions";
import { DOC_STATUS_LABEL } from "@/lib/recruitment/labels";

const MAX_BYTES = 5 * 1024 * 1024;
const MAX_FILES = 25;
type Row = { key: string; name: string; state: string; tone: "info" | "ok" | "warn" | "bad"; message?: string };

async function sha256Hex(buf: ArrayBuffer) {
  const d = await crypto.subtle.digest("SHA-256", buf);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Bulk resume upload. Each file is checked in the browser (type, size, PDF signature), registered with the
 * server (which fixes its private storage path), uploaded straight to the private bucket, then processed on
 * the server. Every file has its own status; one failure never blocks the others.
 */
export default function Uploader({ orgId, vacancyId }: { orgId: string; vacancyId: string }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState(false);
  const set = (key: string, patch: Partial<Row>) => setRows((r) => r.map((x) => (x.key === key ? { ...x, ...patch } : x)));

  async function run(files: File[]) {
    if (!files.length) return;
    setBusy(true);
    const picked = files.slice(0, MAX_FILES);
    const initial: Row[] = picked.map((f, i) => ({ key: `${i}-${f.name}-${f.size}`, name: f.name, state: "Checking", tone: "info" }));
    if (files.length > MAX_FILES) initial.push({ key: "over", name: `${files.length - MAX_FILES} more file(s)`, state: "Skipped", tone: "warn", message: `At most ${MAX_FILES} files per batch.` });
    setRows(initial);

    // 1. Local checks and hashing
    const ok: { key: string; file: File; sha: string }[] = [];
    for (let i = 0; i < picked.length; i++) {
      const f = picked[i], key = initial[i].key;
      if (!/\.pdf$/i.test(f.name)) { set(key, { state: "Rejected", tone: "bad", message: "Only PDF files are accepted." }); continue; }
      if (f.size === 0 || f.size > MAX_BYTES) { set(key, { state: "Rejected", tone: "bad", message: "Files must be between 1 byte and 5 MB." }); continue; }
      const buf = await f.arrayBuffer();
      const head = new TextDecoder().decode(new Uint8Array(buf.slice(0, 5)));
      if (head !== "%PDF-") { set(key, { state: "Rejected", tone: "bad", message: "This file is not a real PDF." }); continue; }
      ok.push({ key, file: f, sha: await sha256Hex(buf) });
      set(key, { state: "Ready" });
    }
    // The same file twice in one batch is handled once.
    const unique = ok.filter((x, i) => ok.findIndex((y) => y.sha === x.sha) === i);
    for (const x of ok) if (!unique.includes(x)) set(x.key, { state: "Skipped", tone: "warn", message: "Same file as another one in this batch." });
    if (!unique.length) { setBusy(false); return; }

    // 2. Register with the server
    const reg = await registerUploads(orgId, vacancyId, unique.map((x) => ({ name: x.file.name, size: x.file.size, sha256: x.sha })));
    if (reg.error || !reg.items) {
      for (const x of unique) set(x.key, { state: "Failed", tone: "bad", message: reg.error ?? "Could not register the upload." });
      setBusy(false); return;
    }
    const supabase = createBrowserSupabase();

    // 3. Upload and 4. process, three at a time
    const queue = unique.map((x) => ({ ...x, reg: reg.items!.find((r) => r.sha256 === x.sha)! }));
    const worker = async () => {
      for (let job = queue.shift(); job; job = queue.shift()) {
        const { key, file, reg: r } = job;
        if (r.error || !r.docId || !r.path) { set(key, { state: "Failed", tone: "bad", message: r.error ?? "Not registered." }); continue; }
        if (r.existing && r.status && !["awaiting_upload", "failed"].includes(r.status)) {
          set(key, { state: "Already uploaded", tone: "warn", message: `This exact file is already in this vacancy (${DOC_STATUS_LABEL[r.status] ?? r.status}).` });
          continue;
        }
        if (r.status === "awaiting_upload") {
          set(key, { state: "Uploading" });
          const up = await supabase.storage.from("resumes").upload(r.path, file, { contentType: "application/pdf", upsert: false });
          if (up.error && !/exists/i.test(up.error.message)) { set(key, { state: "Upload failed", tone: "bad", message: `${up.error.message}. Try again.` }); continue; }
        }
        set(key, { state: "Processing" });
        const out = await processUpload(orgId, r.docId);
        const tone = out.status === "parsed" ? "ok" : out.status === "failed" || out.status === "awaiting_upload" ? "bad" : "warn";
        set(key, { state: DOC_STATUS_LABEL[out.status] ?? out.status, tone, message: out.message });
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    await refreshVacancy(orgId, vacancyId);
    router.refresh();
    setBusy(false);
    if (input.current) input.current.value = "";
  }

  const toneCls = { info: "text-info", ok: "text-ok", warn: "text-warn", bad: "text-bad" } as const;
  return (
    <section className="panel p-5" aria-labelledby="upload">
      <h2 id="upload" className="text-sm font-semibold text-white">Upload resumes</h2>
      <p className="mt-1 text-xs text-neutral-500">PDF only, up to 5 MB each and {MAX_FILES} per batch. Files go straight to private storage for this organization. Text is extracted on the server with page references; scanned pages are flagged for manual review and never lower a score. Use synthetic or consented test resumes only until production sign-up hardening is complete.</p>
      <label className={`btn mt-3 ${busy ? "pointer-events-none opacity-50" : "cursor-pointer"}`}>
        <Upload size={15} />{busy ? "Working…" : "Choose PDF files"}
        <input ref={input} type="file" accept="application/pdf,.pdf" multiple className="sr-only" disabled={busy}
          onChange={(e) => run([...(e.currentTarget.files ?? [])])} />
      </label>
      {rows.length > 0 && (
        <ul className="mt-4 divide-y divide-ink-800 text-sm" aria-live="polite">
          {rows.map((r) => (
            <li key={r.key} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2">
              <span className="min-w-0 flex-1 truncate text-neutral-200">{r.name}</span>
              <span className={`text-xs font-medium ${toneCls[r.tone]}`}>{r.state}</span>
              {r.message && <span className="basis-full text-xs text-neutral-500">{r.message}</span>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

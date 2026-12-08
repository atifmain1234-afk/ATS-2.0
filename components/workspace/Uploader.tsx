"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Upload } from "lucide-react";
import { createBrowserSupabase } from "@/lib/supabase/browser";
import { registerUploads } from "@/app/orgs/[orgId]/recruitment-actions";
import { startProcessing } from "@/app/orgs/[orgId]/pipeline-actions";

const MAX_BYTES = 5 * 1024 * 1024;
const MAX_FILES = 25;
type Row = { key: string; name: string; state: string; tone: "muted" | "ok" | "warn" | "bad"; message?: string };

async function sha256Hex(buf: ArrayBuffer) {
  const d = await crypto.subtle.digest("SHA-256", buf);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Bulk resume upload. Files are checked in the browser, registered with the server (which fixes their private
 * storage path) and uploaded straight to the organization's private storage. Then every file is queued for
 * automatic processing: reading, repository checks, assessment and reading notes need no further clicks.
 */
export default function Uploader({ orgId, vacancyId, prominent }: { orgId: string; vacancyId: string; prominent?: boolean }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState(false);
  const set = (key: string, patch: Partial<Row>) => setRows((r) => r.map((x) => (x.key === key ? { ...x, ...patch } : x)));

  async function run(files: File[]) {
    if (!files.length || busy) return;
    setBusy(true);
    const picked = files.slice(0, MAX_FILES);
    const initial: Row[] = picked.map((f, i) => ({ key: `${i}-${f.name}-${f.size}`, name: f.name, state: "Checking", tone: "muted" }));
    if (files.length > MAX_FILES) initial.push({ key: "over", name: `${files.length - MAX_FILES} more file(s)`, state: "Skipped", tone: "warn", message: `Upload at most ${MAX_FILES} files at a time.` });
    setRows(initial);

    const ok: { key: string; file: File; sha: string }[] = [];
    for (let i = 0; i < picked.length; i++) {
      const f = picked[i], key = initial[i].key;
      if (!/\.pdf$/i.test(f.name)) { set(key, { state: "Not a PDF", tone: "bad", message: "Only PDF files are accepted." }); continue; }
      if (f.size === 0 || f.size > MAX_BYTES) { set(key, { state: "Too large", tone: "bad", message: "Files must be 5 MB or smaller." }); continue; }
      const buf = await f.arrayBuffer();
      if (new TextDecoder().decode(new Uint8Array(buf.slice(0, 5))) !== "%PDF-") { set(key, { state: "Not a PDF", tone: "bad", message: "This file is not a valid PDF." }); continue; }
      ok.push({ key, file: f, sha: await sha256Hex(buf) });
    }
    const unique = ok.filter((x, i) => ok.findIndex((y) => y.sha === x.sha) === i);
    for (const x of ok) if (!unique.includes(x)) set(x.key, { state: "Duplicate", tone: "warn", message: "Same file as another one in this batch." });
    if (!unique.length) { setBusy(false); return; }

    const reg = await registerUploads(orgId, vacancyId, unique.map((x) => ({ name: x.file.name, size: x.file.size, sha256: x.sha })));
    if (reg.error || !reg.items) {
      for (const x of unique) set(x.key, { state: "Failed", tone: "bad", message: reg.error ?? "Could not start the upload." });
      setBusy(false); return;
    }
    const supabase = createBrowserSupabase();
    const queued: string[] = [];
    const queue = unique.map((x) => ({ ...x, reg: reg.items!.find((r) => r.sha256 === x.sha)! }));
    const worker = async () => {
      for (let job = queue.shift(); job; job = queue.shift()) {
        const { key, file, reg: r } = job;
        if (r.error || !r.docId || !r.path) { set(key, { state: "Failed", tone: "bad", message: r.error ?? "Could not start the upload." }); continue; }
        if (r.existing && r.status && !["awaiting_upload", "failed"].includes(r.status)) { set(key, { state: "Already added", tone: "warn", message: "This exact file is already in this vacancy." }); continue; }
        if (r.status === "awaiting_upload") {
          set(key, { state: "Uploading" });
          const up = await supabase.storage.from("resumes").upload(r.path, file, { contentType: "application/pdf", upsert: false });
          if (up.error && !/exists/i.test(up.error.message)) { set(key, { state: "Upload failed", tone: "bad", message: "The upload did not finish. Try again." }); continue; }
        }
        queued.push(r.docId);
        set(key, { state: "Queued", tone: "ok" });
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    if (queued.length) {
      const out = await startProcessing(orgId, vacancyId, queued);
      if (out.error) for (const r of initial) set(r.key, { message: out.error });
    }
    router.refresh();
    setBusy(false);
    if (input.current) input.current.value = "";
  }

  const tone = { muted: "text-muted", ok: "text-ok", warn: "text-warn", bad: "text-bad" } as const;
  return (
    <section id="upload" aria-label="Upload resumes" className="scroll-mt-20">
      <div
        onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
        onDrop={(e) => { e.preventDefault(); setDrag(false); void run([...e.dataTransfer.files]); }}
        className={`flex flex-wrap items-center gap-4 rounded-lg border border-dashed bg-surface ${prominent ? "px-6 py-10 justify-center text-center flex-col" : "px-4 py-3"} ${drag ? "border-accent bg-accent-soft/40" : "border-line-strong"}`}>
        <div className={prominent ? "" : "min-w-0 flex-1"}>
          <p className="text-sm font-medium text-fg">{prominent ? "Upload resumes to start" : "Add more resumes"}</p>
          <p className="text-sm text-muted">PDF, up to 5 MB each, {MAX_FILES} at a time. Each resume is read, checked and assessed automatically.</p>
        </div>
        <label className={`btn ${prominent ? "btn-primary" : ""} ${busy ? "pointer-events-none opacity-60" : "cursor-pointer"}`}>
          <Upload size={15} aria-hidden="true" />{busy ? "Uploading…" : "Choose PDF files"}
          <input ref={input} type="file" accept="application/pdf,.pdf" multiple className="sr-only" disabled={busy} onChange={(e) => void run([...(e.currentTarget.files ?? [])])} />
        </label>
      </div>
      {rows.length > 0 && (
        <ul className="panel mt-3 divide-y divide-line text-sm" aria-live="polite">
          {rows.map((r) => (
            <li key={r.key} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 px-4 py-2">
              <span className="min-w-0 flex-1 truncate text-fg">{r.name}</span>
              <span className={`text-sm font-medium ${tone[r.tone]}`}>{r.state}</span>
              {r.message && <span className="basis-full text-sm text-muted">{r.message}</span>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

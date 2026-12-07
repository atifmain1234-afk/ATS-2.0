# Decision log

Append new decisions at the bottom. One entry: date, decision, reason. Earlier detail lives in
`docs/phase0-audit.md` (sections 5–6) and `docs/phase1-audit.md`.

| Date | Decision | Reason |
|---|---|---|
| 2026-12-07 | Next.js 16 App Router with `proxy.ts`; `@supabase/ssr`; `getClaims()` on the server, never `getSession()` | Current Supabase guidance; JWT signature verified server-side |
| 2026-12-07 | Roles owner > admin > recruiter > reviewer > viewer; one permission matrix in `lib/auth/permissions.ts`, mirrored by RLS and checked by a parity test | One source of truth; UI hiding is never the only protection |
| 2026-12-07 | Invitations: 256-bit tokens, SHA-256 stored only; single use with row lock; email-restricted invites need proof of mailbox control (`email_confirmed_at` AND `confirmation_sent_at`) | Confirm email is off during testing, so `email_confirmed_at` alone proves nothing |
| 2026-12-07 | DB tests run the real migrations on PGlite; concurrency tests on a throwaway real Postgres | PGlite is single-connection |
| 2026-12-08 | Milestone-based delivery replaces per-phase approval | User instruction; reduce review cycles |
| 2026-12-08 | Resumes upload from the browser straight to the private `resumes` bucket, at a path the server registered first; the server then downloads, validates and parses | Avoids Vercel/server-action body limits for bulk upload; the storage policy only accepts paths of registered documents |
| 2026-12-08 | PDF text extraction runs on the server (pdfjs-dist legacy build) and stores per-page text | Trustworthy page references; ingestion survives the browser closing. The demo keeps its in-browser parser |
| 2026-12-08 | No OCR, no DOCX | Not required by the spec; scanned PDFs are flagged for manual entry and never penalised |
| 2026-12-08 | Deduplication: same file (SHA-256) in a vacancy is one document; same normalised email (else phone) in an organization is one candidate | Organization is the data boundary; candidates may apply to several vacancies |
| 2026-12-08 | Scoring is deterministic TypeScript; criteria are `scored`, `not_available` or `pending`; normalised = awarded / assessable × 100; coverage = assessable / 100 | Fixes F1, F2, F4, F5; explainable and reproducible |
| 2026-12-08 | Rubric versions are immutable; evaluations reference a version; rankings and comparisons only include evaluations on the vacancy's current version | Scores from different rubrics are not comparable |
| 2026-12-08 | Evaluations, assessments and decisions are append-only history; latest row is current | Audit trail without extra tables |
| 2026-12-08 | Evaluations are computed on the server and written with the staff member's session (no service-role key). A staff member with evaluate rights could write rows through the API directly; rows are attributed (`created_by = auth.uid()`), internally consistency-checked by the database, and recomputable from stored inputs | Avoids introducing a service-role secret; accepted insider risk within one organization |
| 2026-12-08 | Project-evidence criteria and claim verification are `pending integration` until Milestone 3 (GitHub); AI extraction is off until Milestone 3 (Gemini) | No fabricated verification |
| 2026-12-08 | Skills in rubrics and corrections are limited to the engine's skill catalogue | A skill the engine cannot detect would always read "not found" and silently lower everyone's score |
| 2026-12-08 | A duplicate upload (same person, same vacancy) keeps the earlier resume and profile; a known person applying to another vacancy refreshes resume-sourced profile fields, keeping manual corrections | Predictable behaviour; corrections are never lost |
| 2026-12-08 | Reviewers record human scores but do not write evaluations; their score enters at the next evaluation run by a recruiter | Keeps `evaluations.run` as approved in the Milestone 1 role matrix |
| 2026-12-08 | End-to-end workflow tests run the real service code on PGlite through a small supabase-js stand-in, not a local PostgREST | Running a downloaded PostgREST binary was blocked by the safety check; PGlite keeps real RLS, triggers and constraints |
| 2026-12-08 | The dashboard shows a notice instead of an error while the recruitment migration is not applied | Code can ship before the hosted migration without breaking existing workspaces |
| 2026-12-08 | Computed records (evaluations, forensic reports, AI notes) are written only through SECURITY DEFINER functions that require an HMAC-SHA256 signature with a key generated inside the database (`private.app_secrets`) and held by the server (`EVALUATION_SIGNING_KEY`); the database re-validates each result against the rubric, reviewer scores and stored evidence, recomputes totals, binds the payload to the caller and blocks replays | Replaces the Milestone 2 accepted risk: staff can no longer write or alter computed scores through the API; no service-role key |
| 2026-12-08 | Candidates are ranked only with at least 50% rubric coverage; comparisons add a like-for-like score over criteria assessed for everyone and flag coverage spreads over 20 points | A normalised score is misleading without its coverage |
| 2026-12-08 | GitHub snapshots are pinned to the head commit; bodies are streamed with byte caps; "Contradicted" only when the claim names the inspected repository; composite claims are split per feature; no authorship/AI-assistance signals are stored | Fixes F3, F6, F7 and the streaming-cap gap |
| 2026-12-08 | Gemini default `gemini-3.5-flash-lite` (configurable); resume text is stripped of name, contact details and all links before sending; replies are schema-validated, quotes must occur verbatim, the model can never mark code evidence; AI notes never change scores | Data minimisation and no fabricated evidence |
| 2026-12-08 | Audit events are written by database triggers (actor, entity, state changes, no candidate personal data); deletion removes stored files first and aborts if storage removes fewer files than requested | Audit cannot be bypassed via the API; no orphaned personal files |

# Project state

_Updated: 2026-12-08 — Milestone 2 code complete; one deployment step pending approval._

**Current milestone:** 2 — Core Recruitment Engine (Phases 2–4). Code, tests and docs are done. The hosted
database migration still has to be applied (blocked by an automated safety check; needs the user's go-ahead).
**Next:** Milestone 3 (not started; needs approval).

## Completed

**Milestone 1 — Foundation** (verified; do not re-audit unless changed): email/password auth, organizations
(Corporate/Campus), five roles, invitations (hashed single-use tokens, verified-email restriction, real
concurrency tested), RLS tenant isolation (hosted check 68/68), security headers, public demo.
Manual acceptance tests passed (user, 2026-12-08). Details: `docs/phase1-audit.md`.

**Milestone 2 — Core Recruitment Engine**
- Phase 2: vacancies/positions with immutable rubric versions; organization-scoped candidates, documents,
  applications, evaluations, reviewer assessments, decisions (append-only history); private `resumes`
  bucket with path-bound upload policy; workspace dashboard; Team and settings page; Corporate and Campus
  wording on one backend. Migration `20261207224753_recruitment_core.sql`.
- Phase 3: bulk PDF upload (≤ 25 per batch, ≤ 5 MB, PDF signature, SHA-256) straight to private storage;
  server-side per-page extraction (pdfjs); multi-column, low-text and scanned-page diagnostics; encrypted
  and damaged PDFs fail with clear messages and a Retry; structured extraction with page references;
  manual correction (stored as manual entries); deduplication by file per vacancy and by email/phone per
  organization; per-file status in the uploader and in the document list.
- Phase 4: engine 2.0.0 (`lib/engine/evaluate.ts`) shared with the demo — criteria scored / not available /
  pending; awarded, assessable, normalised and coverage shown together; requirement-to-evidence mapping
  with pages; confidence indicators; reviewer scoring of human criteria; rankings and comparisons only on
  the current rubric version; evaluation history; human decisions with reasons and previous status.
  Fixes fairness findings F1, F2, F4, F5 (also in the demo).

## Verified (2026-12-08)

- `tsc` clean · ESLint clean · Vitest **256/256** in 19 files (was 196) · `npm audit` 0 (all and prod).
- Production build clean with and without Supabase env; pdfjs files traced into server bundles.
- New tests: workflow end to end through the real service code on the real migrations (12),
  recruitment RLS/storage/parity (24), server PDF parsing and extraction (9), engine fairness incl. the
  spec's worked example 52/70 → 74.3, 70% (11), hosted check scripts run locally (2), unrestricted invites (5).
- Local production server: all new routes redirect signed-out users to login; document route never leaks.
- `supabase/tests/hosted_recruitment_check.sql` passes locally (0 failures); not yet run on hosted (needs migration).

## Pending / blockers

1. **Apply the recruitment migration to the hosted project** (additive: 8 new tables, functions, policies,
   private bucket; no existing data touched). Blocked by the automated safety check; needs approval. Until then the
   deployed dashboard shows a notice and Team and settings works as before.
2. After that: run `hosted_recruitment_check.sql`, `get_advisors`, rename the migration file to the hosted version.
3. Manual browser test of the workflow by the user (I cannot sign in to the live site). Use synthetic resumes only.
4. Revoke the old email-restricted Recruiter invitation (from before the Milestone 1 hardening).
5. Production auth hardening (Confirm email, SMTP, min password 8) before any real candidate data.

## Known limitations (accepted for now)

- Evaluations are written with the staff member's session; a member with evaluate rights could write rows via
  the API directly (attributed and recomputable). See `docs/DECISIONS.md`.
- No candidate/file deletion, audit page, search/pagination or export yet (Milestone 3 recruiter workflows).
- Deleting an organization removes its rows but not its stored files (cleanup job planned with deletion).
- The browser uploader and pages were not exercised in a real browser against a live session.

## Deployment

Vercel `ats-2-0`, production https://ats-2-0.vercel.app, builds from `main`. Supabase `mntjexxluididyuemoiv` (Postgres 17).
Hosted migrations applied: `20261207190416`, `20261207201139`, `20261207224753` (recruitment core; hosted check 25/25).

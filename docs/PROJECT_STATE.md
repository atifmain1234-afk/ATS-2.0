# Project state

_Updated: 2026-12-08 — Milestones 1–3 deployed and verified; Milestone 4 verification and packaging complete. Remaining: manual browser tests by the user, production auth hardening, final submission (not done by Claude)._

**Next:** user runs the manual browser tests below; then production auth hardening (`docs/production-auth-plan.md`) before any real candidate data.

## Completed

- **M1 Foundation** (verified; do not re-audit): email/password auth, organizations (Corporate/Campus), five roles, invitations, RLS isolation, security headers, public demo. `docs/phase1-audit.md`.
- **M2 Core engine**: vacancies with immutable rubric versions, private resume storage, server PDF ingestion with page references, deterministic scoring (scored / not available / pending; coverage-aware), reviewer scores, human decisions with reasons.
- **Step 2 Evaluation integrity**: evaluations, forensic reports and AI notes are written only through signed `record_*` functions (HMAC key generated inside the database; no service-role key). Ranking requires ≥ 50% coverage; comparisons are like-for-like.
- **M3 Intelligence**: GitHub forensics pinned to commit SHA (streaming caps, F3/F6/F7 fixes); Gemini assistance (`gemini-3.5-flash-lite`, PII/link redaction, Zod, verbatim-quote validation, DB quota 200/org/day and 500/deployment/day); candidate search with pagination, CSV/JSON export (logged), audit page, candidate/document deletion with file removal, campus insights.
- **M4 (Phases 8–9)**: regression, hosted checks, credential diagnostics, deployment and demo checks, docs and README packaging (this update).

## Verified (2026-12-08, actual results)

- `tsc` clean · ESLint clean · Vitest **295/295** in 26 files · `npm audit` 0 (all and prod).
- Production build clean with and without Supabase env (21 routes).
- Hosted DB `mntjexxluididyuemoiv`: migrations `20261207190416`, `…201139`, `…224753`, `…234506`, `…234600` applied, checksums match the repo; existing data intact (2 users, 3 orgs, 5 members, 4 invites); all public tables have RLS.
- Hosted checks (rolled back): recruitment **28/28**, Milestone 3 **14/14** (signed evaluation recorded; forged/tampered rejected; direct writes refused; quota; audit; deletion; isolation).
- Security advisors: no errors. Warnings: SECURITY DEFINER RPCs callable by `authenticated` (intentional; each checks `auth.uid()` and role), leaked-password protection disabled (Auth setting, plan-dependent), INFO RLS-no-policy on `private.*` tables (intentional: no access at all). Performance INFO: unindexed composite FKs and unused indexes; no impact at current volume.
- Production deployment `a89862e` READY. `/api/diagnostics` (HMAC-gated): signing key **matches** the database; GitHub token authenticated (fine-grained, limit 5000/h, public repo + pinned commit retrieval OK, app issues GET requests only); Gemini key valid, `gemini-3.5-flash-lite` available, structured output schema-valid (8.3 s latency). Forged signature → 404. `/orgs` redirects signed-out users to login. No runtime errors. Demo loads and ranks on a 375 px viewport.
- Repo: public, one branch (`main`), ~1.3 MB, no tracked secrets (`.env.example` only).

## Pending / blockers

1. **Manual browser tests by the user** (cannot sign in from here; synthetic data only): sign in → create vacancy → upload 2–3 synthetic PDFs → check extraction and ranking → add a public repo to a candidate and run verification → run an AI assessment → record a decision → export CSV → open Audit → delete a candidate. Repeat once in Campus mode and on a phone.
2. Production auth hardening before real data: Confirm email on, SMTP, minimum password 8, leaked-password protection (`docs/production-auth-plan.md`). Revoke the old email-restricted Recruiter invitation.
3. Not exercised against live data from here: a real GitHub verification of a real candidate repo and a real Gemini assessment of a real resume (the credentials themselves are verified; the workflows are covered by tests with mocked services).
4. Latest fix (Gemini timeout 25 s, demo copy) is committed with this update; confirm the new deployment is READY.
5. Submit the hackathon entry (the user does this; max 2 attempts).

## Known limitations (accepted)

- Public GitHub repositories only; static analysis of a bounded sample; no OCR or DOCX.
- Deduplication by email within an organization.
- Performance: composite foreign keys lack covering indexes (advisor INFO); fine at hackathon scale.

## Deployment

Vercel `ats-2-0` (production https://ats-2-0.vercel.app, builds from `main`). Supabase `mntjexxluididyuemoiv`. Vercel Production env: Supabase URL and publishable key, `GITHUB_TOKEN`, `GEMINI_API_KEY`, `EVALUATION_SIGNING_KEY` (Sensitive). Diagnostics: compute `encode(private.hmac_sha256(convert_to(value,'UTF8'), convert_to('ats-diagnostics:'||<ms timestamp>,'UTF8')),'hex')` from `private.app_secrets` and call `/api/diagnostics?ts=…&sig=…` within 5 minutes.

# Project state

_Updated: 2026-12-08: final stabilization (UAT defects ATS-001…018, automated processing pipeline, automatic leaderboard and comparison, interface redesign) deployed. Remaining: manual Supabase Auth settings, authenticated browser tests by the user, final submission (not done by Claude)._

**Next:** the user applies the Supabase Auth settings below, then runs the authenticated browser tests; then production auth hardening (`docs/production-auth-plan.md`) before any real candidate data.

## Completed

- **M1 Foundation** (verified; do not re-audit): email/password auth, organizations (Corporate/Campus), five roles, invitations, RLS isolation, security headers, public demo. `docs/phase1-audit.md`.
- **M2 Core engine**: vacancies with immutable rubric versions, private resume storage, server PDF ingestion with page references, deterministic scoring (scored / not available / pending; coverage-aware), reviewer scores, human decisions with reasons.
- **Step 2 Evaluation integrity**: evaluations, forensic reports and AI notes are written only through signed `record_*` functions (HMAC key generated inside the database; no service-role key). Ranking requires ≥ 50% coverage; comparisons are like-for-like.
- **M3 Intelligence**: GitHub forensics pinned to commit SHA; Gemini notes (`gemini-3.5-flash-lite`, redaction, Zod, verbatim-quote validation, DB quota); search, export, audit, deletion, campus insights.
- **M4**: regression, hosted checks, credential diagnostics, README packaging.
- **Final stabilization** (commits `e8d36f2`, `1d4ce02`, `b9482c9`):
  - Auth: cross-device `token_hash` links behind a POST confirmation page (mail scanners can't consume them), PKCE fallback, resend confirmation, forgot/reset password, safe `next` paths.
  - Extraction: two-column layout detection with gutter histogram and reading order; unreliable pages flagged and excluded from AI quotes; atomic claim splitting with context and page.
  - Forensics (`forensics-2.0.0`): claim-specific aspects; imports/comments/dependencies/docs/file names never count as implementation; citation ledger; zero source files → Unable to Verify; repository relationship (personal, collaborative, fork/tutorial, third-party, unclear; only the first two count); GitHub fork flag honoured.
  - Scoring (`2.1.0`): no cross-criterion contamination; experience from dated ranges; project evidence = share of supported checked claims; `provisional` + `missingCriteria`; competition ranks.
  - Pipeline: `processing_jobs` (migration `20261208081538`), leases, generations, retries with backoff, partial completion, per-candidate retry, `after()` + resume on visit; rubric change and corrections re-queue only affected stages.
  - Interface: light design system (Geist, indigo accent), workspace shell, Overview, vacancy dashboard (progress, SVG performance chart with like-for-like toggle, leaderboard, unranked list, criterion comparison), tabbed candidate profile, landing page `/`, demo moved to `/demo` with the same automatic chart and comparison. Manual verify/AI buttons and the checkbox comparison removed; no AI-authorship signals anywhere.

## Verified (2026-12-08, actual results)

- `tsc` clean · ESLint clean · Vitest **333/333** in 29 files · `npm audit --omit=dev` 0 vulnerabilities.
- Production build clean with and without Supabase env (29 routes).
- Hosted DB `mntjexxluididyuemoiv`: 6 migrations applied (latest `20261208081538`, file renamed to match); existing data intact (3 users, 3 orgs, 5 members, 4 invites); every public table has RLS; `processing_jobs` has RLS with select/insert/update policies. Security advisors unchanged from M4 (intentional SECURITY DEFINER RPCs, private tables without policies, leaked-password protection off).
- Production deployment `b9482c9` (`dpl_DZCM7K76CBS3xXqQXDKCV2mKtwqD`) READY; `1d4ce02` (`dpl_dg7KHrpUVt4aPt6A593Dxc162iwe`) READY before it.
- On `1d4ce02`: `/api/diagnostics` signing key **matches**; GitHub fine-grained token authenticated (5000/h, public repo and pinned commit OK, GET only); Gemini model available, schema-valid generation (647 ms). `/` serves the landing page (preview computed by the engine, labelled demonstration data); `/orgs` → `/login?next=/orgs`; `/auth/confirm?token_hash=…&next=https://evil.example` → confirmation page with `next=/orgs` (token not consumed on GET). Security headers present.
- Built-in browser at 1440 px: landing page and demo render with Geist; demo sample batch ranks 85 / 73.3 / 50, matching the landing preview. A stale stored demo workspace from an older engine showed different scores; fixed by versioning the storage key (`b9482c9`).
- Repo: public, one branch (`main`), ~2.1 MB working tree, no tracked secrets (`.env.example` only).

## Pending / blockers

1. **Supabase Auth settings (dashboard; no tool available here):** Confirm signup template link `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email&next=/orgs`; Reset password link `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=recovery&next=/reset-password`; Site URL `https://ats-2-0.vercel.app`; Redirect URLs `https://ats-2-0.vercel.app/auth/confirm` and `http://localhost:3000/auth/confirm`; custom SMTP; leaked-password protection. Until the templates change, links still use the PKCE fallback (works on the same device only).
2. **Not verified in a browser:** 375 px layouts of the redesigned pages (the built-in browser and Claude in Chrome both went offline mid-check), and every authenticated page (no sign-in from here). The user should run: sign in → create vacancy → upload 2–3 synthetic PDFs → watch processing → check chart, leaderboard, comparison → open a candidate (all tabs) → change a repository relationship → record a decision → export → audit; once in Campus mode and once on a phone.
3. Not exercised against live data from here: an unattended pipeline run on production with real GitHub and Gemini calls (covered by tests with mocked services; credentials verified live).
4. Revoke the old email-restricted Recruiter invitation.
5. Submit the hackathon entry (the user does this).

## Known limitations (accepted)

- Processing runs in `after()` within one request (≤ 300 s) and resumes when staff open the workspace; no scheduled worker.
- Public GitHub repositories only; static analysis of a bounded sample (12 source, 4 doc files, 28 requests); no OCR or DOCX.
- Deduplication by email within an organization.
- Performance: composite foreign keys lack covering indexes (advisor INFO); fine at hackathon scale.

## Deployment

Vercel `ats-2-0` (production https://ats-2-0.vercel.app, builds from `main`). Supabase `mntjexxluididyuemoiv`. Vercel Production env: Supabase URL and publishable key, `GITHUB_TOKEN`, `GEMINI_API_KEY`, `EVALUATION_SIGNING_KEY` (Sensitive). Diagnostics: in SQL, `encode(extensions.hmac(('ats-diagnostics:'||<ms timestamp>)::bytea, convert_to(value,'UTF8'), 'sha256'),'hex')` from `private.app_secrets where name = 'evaluation_signing_key'`, then call `/api/diagnostics?ts=…&sig=…` within 5 minutes.

# ATS 2.0: Phase 0 Audit and Implementation Plan

Date: 2026-12-07. Scope: inspection, checks and planning only. No product code was changed in Phase 0.

## 1. What was checked and how

| Check | Command / method | Actual result |
|---|---|---|
| Git state | `git status`, `git branch -a`, `git log`, `git remote -v` | Repo initialised on `main`, **0 commits**, **no remote**, 41 untracked files. One branch (no commits yet). |
| Type-check | `tsc --noEmit` | Pass |
| Unit tests | `vitest run` | 77/77 pass (6 files) |
| Lint | `next lint` | **Not configured.** No ESLint config exists; `next lint` stops at an interactive setup prompt. No lint result can be claimed. |
| Production build | `next build` | Pass (Next 15.5.29) |
| Dependency audit | `npm audit --omit=dev` | **2 findings (1 high, 1 moderate)** in the PostCSS copy bundled inside `next@15`. The only fix is `next@16` (major upgrade). |
| External services from build sandbox | `curl` | GitHub API, Gemini and Supabase are **not reachable** from this sandbox (proxy refuses). No Docker daemon, so no local Supabase stack. |
| Gemini model status | Google deprecations page | The code's default model **`gemini-2.0-flash` was shut down on June 1, 2026**. Google recommends `gemini-3.5-flash-lite` or `gemini-3.8-flash` for new projects. |
| Current SDK versions | `npm view` | `next` 16.5.1, `@supabase/ssr` 0.12.7, `@supabase/supabase-js` 2.120.0, `@google/genai` 3.7.0 |

Code size: about 2,750 lines across 16 source files and 6 test files.

## 2. Hackathon requirements vs. current state

Source: `Challenge.pdf` (Campus & Industries | Build Smarter Ecosystems).

| Requirement (from the PDF) | Status today | Gap |
|---|---|---|
| Real-world problem in campus or industry | Met (both, one engine) | — |
| Functional web app (React / Next) | Met (Next.js) | — |
| Meaningful functionality and practical usability | **Partly.** Works only as a single-browser tool; data lives in `localStorage`. | Persistence, auth, multi-user |
| Deployed, public access link | **Not done** | User must deploy (Vercel) |
| Public GitHub repo, < 10 MB | Repo ~0.6 MB, **not pushed** | User must create repo and push |
| Exactly ONE branch | Satisfied locally (`main`) | Keep it that way; no feature branches |
| "Git and GitHub must be configured before development" | **At risk.** Development happened before any commit or remote existed. | Configure identity and remote now; commit every phase so history is visible from here on. Disclose honestly if asked. |
| Max 2 submission attempts | — | Submit only after acceptance tests pass |
| README: problem, vertical, solution, approach, stack, assumptions | Present | Must be rewritten to match what is really built after each phase; placeholders for links remain |
| Judging, high impact: alignment, working functionality, innovation, usability | Strong demo; backend thin | Phases 1–4 close this |
| Medium: code quality, security, efficiency, testing | Good unit tests; no lint; API routes are unauthenticated | Phases 1, 5, 9 |
| Low: UI/UX, accessibility, docs | Acceptable | Keep, do not over-invest |

## 3. Architecture today (verified in code, not from the README)

```
Browser (single page app/page.tsx, ~420 lines)
  ├─ lib/store.ts        localStorage only ("demo mode" label shown)
  ├─ lib/resume.ts       PDF parsing in the browser (pdfjs, worker from CDN)
  ├─ lib/profile.ts      regex profile extraction (no page references)
  ├─ lib/scoring.ts      deterministic scoring, runs in the browser
  └─ lib/sample.ts       synthetic demo batch + synthetic repo snapshots
Server (2 unauthenticated route handlers)
  ├─ POST /api/extract   claims via Gemini (optional) or rules
  └─ POST /api/verify    ONE GitHub repo per request → lib/github.ts + lib/verify.ts
supabase/schema.sql      NOT used by any code
```

What really works: the demo batch, scoring, rubric validation, the forensic engine (against mocked GitHub in tests), citation and excerpt validation, Zod-validated AI with rule fallback, the comparison view, the decision log (in browser), and campus analytics.

What does not exist despite appearing in docs or the schema: database persistence, authentication, organizations, roles, storage, audit logs, rubric versioning, duplicate detection, reviewer assessments, report export, search and pagination.

## 4. Prioritised findings

### 4.1 Critical: security

| # | Finding | Evidence | Impact |
|---|---|---|---|
| S1 | API routes have **no authentication or authorization**. Anyone on the internet can spend the server's `GITHUB_TOKEN` and Gemini quota. | `app/api/*/route.ts` | Quota theft, abuse, cost |
| S2 | **Request bodies are fully parsed before any size check** (`await req.json()`). | `app/api/extract/route.ts:12`, `app/api/verify/route.ts:23` | Memory exhaustion with a large body |
| S3 | **GitHub responses are fully buffered before capping**: `res.text()` then slice, plus unbounded `meta.json()` and `treeRes.json()`. The spec requires streaming caps. | `lib/github.ts:93, 126, 135` | Large tree or file responses consumed in full |
| S4 | **Full resume text, including email and phone, is sent to Gemini.** No minimisation. | `lib/ai.ts:91` | Personal data sent to a third party unnecessarily |
| S5 | Rate-limit key is the first `x-forwarded-for` value, which a client can set on non-Vercel hosts. Limits and AI quota are per instance only. | both routes, `lib/limits.ts` | Rate limit bypass; quota is not global |
| S6 | No security headers (CSP, frame-ancestors, referrer policy). | `next.config.mjs` | Clickjacking and XSS hardening missing |
| S7 | `npm audit`: high and moderate PostCSS advisories via `next@15`. These matter for attacker-controlled CSS at build time, which this app does not process, so real exposure is low. Fix requires Next 16. | `npm audit` | Low practical risk, but reported to judges by any scanner |

### 4.2 Critical: fairness and accuracy (spec violations)

| # | Finding | Evidence | Why it violates the spec |
|---|---|---|---|
| F1 | **A candidate with no checkable evidence gets 0 on "Verified project evidence", and that 0 counts in the denominator.** | `lib/scoring.ts:86` | "If evidence is unavailable … it must not automatically receive zero." Candidates without public GitHub are penalised. |
| F2 | **Having a public repo lowers credit for claimed skills** (0.25 instead of 0.5 once any repo is analysed). | `lib/scoring.ts:40` | Penalises candidates for sharing code; inspection is a limited sample. |
| F3 | **"Contradicted" is issued when a framework or TypeScript is absent from one repo**, although the claim may refer to another project. | `lib/verify.ts:148-152`; sample Rohan claim `lib/sample.ts:175` | "Not finding a claim in a limited inspection is not contradiction." |
| F4 | Education with no detected degree is scored 15% instead of "not available"; experience and teaching not detected score 0. | `lib/scoring.ts` `degree()`, `years()`, teaching | Missing optional information is penalised |
| F5 | Scorecard shows only the normalised number. Awarded points, assessable weight and coverage are not shown together. | `ScorecardDrawer.tsx` | Spec requires all four side by side |
| F6 | "AI-assistance observations" (AI config file, single large commit, marketing phrasing) are presented about the candidate. | `lib/verify.ts aiIndicators`, sample Rohan | Spec: do not claim AI-generated code or authorship from static inspection. These should become neutral "repository context" or be removed. |
| F7 | Composite claims are not decomposed ("REST APIs, JWT auth and PostgreSQL schema" is one finding). Findings carry no snapshot id or commit SHA. | `lib/verify.ts` | Spec requires per-sub-claim findings and an inspection snapshot |

### 4.3 Functional defects

| # | Finding | Evidence |
|---|---|---|
| D1 | **Gemini default model is retired** (`gemini-2.0-flash`, shut down 2026-06-01). With a key set, every call fails silently into rule fallback. | `lib/ai.ts:61`, `.env.example` |
| D2 | Candidate `analyze` callback closes over a stale candidates array; two concurrent analyses can overwrite each other. | `app/page.tsx` `analyze` |
| D3 | A bad `GITHUB_TOKEN` (401) surfaces as a generic "GitHub returned 401" instead of a configuration error. | `lib/github.ts` |
| D4 | Phone regex can match non-phone digit runs; name detection takes the first short line. Neither marks its source line or page. | `lib/profile.ts`, `lib/resume.ts` |
| D5 | Duplicate uploads create duplicate candidates. | `lib/resume.ts` |
| D6 | Decisions store no previous state; there is no audit log. | `lib/types.ts Decision` |
| D7 | No ESLint configuration, so "code quality" cannot be evidenced. | repo root |

### 4.4 Incomplete features (required by the master spec)

Supabase Auth and organizations; roles (Owner, Admin, Recruiter, Reviewer, Viewer); invitations and org switching; database persistence; private Storage with signed URLs; rubric versioning and snapshots; server-side PDF processing with page references; per-file bulk status and retry; reviewer manual assessments; audit history; vacancy edit, archive and delete; search, filter, pagination; exportable reports; RLS and storage-policy tests; end-to-end tests.

### 4.5 Optional improvements

DOCX and OCR (spec defers these); commit-history growth signals; ORCID/Scopus checks for faculty; GitHub Actions CI; accessibility pass; replacing hand-written sample findings with engine-generated ones over the synthetic snapshots (makes the demo provably consistent with the engine).

## 5. Target architecture

```
Next.js 16 App Router (Vercel)
  proxy.ts                       session refresh via @supabase/ssr (Next 16 renamed middleware → proxy)
  app/(public)/                  landing, login, signup, accept-invite, DEMO (no login, synthetic, client-only)
  app/(app)/[org]/...            dashboard, vacancies, candidates, compare, audit (server components)
  app/api/...                    route handlers: every one does auth → role check → Zod (with body-size cap) → service
  lib/supabase/{server,browser}  anon/publishable key + user session only. Service-role key never imported by app code.
  lib/services/*                 vacancy, candidate, ingestion, evaluation, decision, audit (server-only)
  lib/engine/*                   existing deterministic engine: github, verify, scoring, rubrics, skills (kept, fixed)
  lib/ai/*                       Gemini via @google/genai, current model, PII redaction, Zod, retry, quota table in DB
Supabase
  Postgres + RLS (all access through organization membership and role)
  Storage: private bucket "resumes", path <org_id>/<candidate_id>/<sha256>.pdf, own policies
  Auth: email + password; invites via admin-generated single-use tokens (no SMTP dependency)
```

Key decisions (open for your review):

1. **Keep the engine; move it server-side.** Scoring and verification move into server services so results are written to the database by the server, not trusted from the browser.
2. **Server-side PDF parsing** from the private bucket (pdfjs legacy build in Node). This gives trustworthy page references and lets persistence succeed even if the browser closes. Client parsing remains only for the no-login demo.
3. **Demo stays separate and credential-free.** `/demo` uses the synthetic batch in the browser, clearly labelled. Live workspaces require sign-in.
4. **Fairness rule for missing information:** a criterion whose evidence is unavailable gets status `not_available`, is excluded from the assessable weight, and lowers coverage. It is never scored 0. The UI shows awarded / assessable / normalised / coverage together.
5. **Contradiction rule:** `Contradicted` only when the inspected evidence conflicts with a claim that explicitly names that repository or project. Otherwise `Not Found` with limitations.
6. **Upgrade to Next 16** in Phase 1 (fixes the audit findings and aligns with current `@supabase/ssr` docs). This is a major upgrade; impact is described in section 8.

## 6. Database migration plan

Versioned SQL files in `supabase/migrations/`, applied in order. `supabase/schema.sql` is retired (no code uses it today).

| File | Contents |
|---|---|
| `0001_orgs_auth.sql` | `organizations`, `organization_members(role check in owner/admin/recruiter/reviewer/viewer)`, `organization_invites(token hash, role, expires_at, used_at)`, helper functions `is_member(org)`, `has_role(org, roles[])` (security definer, fixed `search_path`) |
| `0002_jobs_rubrics.sql` | `jobs(org_id, template, status active/archived, …)`, `job_rubrics` (current pointer), `rubric_versions` (immutable JSON snapshot, version number, weights-total-100 trigger) |
| `0003_candidates_docs.sql` | `candidates(org_id, job_id, …, unique(org_id, job_id, content_hash))`, `candidate_documents(storage_path, sha256, pages, status, warnings, extracted_text with per-page JSON)`, `candidate_projects(repo_url check)` |
| `0004_evaluation.sql` | `evaluation_runs(org_id, candidate_id, rubric_version_id, engine_version, ai_model, status)`, `claim_verifications(original_claim, sub_claim, status, explanation, files, excerpts, limitations, snapshot jsonb incl. commit SHA)`, `evaluation_findings`, `candidate_scorecards(run_id, awarded, assessable, normalised, coverage, criteria jsonb)`, `criterion_assessments` (reviewer manual scores) |
| `0005_decisions_audit.sql` | `hiring_decisions(previous_status, status, reason, decided_by, decided_at)`, `audit_logs(org_id, actor, action, entity, entity_id, before, after, at)` written by triggers so the UI cannot skip them; `ai_usage(day, count)` for a real global quota |
| `0006_rls.sql` | `enable row level security` on every table; separate SELECT / INSERT / UPDATE / DELETE policies per role. Audit logs are insert-by-trigger, read-only to admins and owners. |
| `0007_storage.sql` | Private bucket `resumes`; `storage.objects` policies keyed on the first path segment = org id and membership role. Independent of table RLS. |
| `seed.sql` | Two organizations, five users (one per role) plus one outsider, one vacancy each. Used by RLS tests. |

Every org-owned table carries `organization_id NOT NULL` with a foreign key, `created_at` and `updated_at`, and an index on `(organization_id, …)`.

## 7. Phase plan, acceptance tests and your actions

| Phase | Objective | Acceptance tests (must pass to proceed) | Your actions / credentials |
|---|---|---|---|
| **1. Auth and orgs** | Next 16 + `@supabase/ssr`; sign up, sign in, sign out, refresh; create org; invites; org switching; server-side role checks; ESLint configured | Unit: permission matrix for 5 roles × each action. RLS (PGlite, see §9): user in org A cannot select, insert, update or delete org B rows; viewer cannot write; reviewer cannot manage members. Lint clean. | Create a **Supabase project** (free tier) or allow me to create one via the connected Supabase connector. Provide `NEXT_PUBLIC_SUPABASE_URL` and publishable key (Vercel env). **Never share the service-role key in chat**; put it only in Vercel / your local `.env.local`. Configure Git identity, create the **public GitHub repo**, push. |
| **2. Database and storage** | Migrations 0001–0007; replace localStorage for live workspaces; private bucket; signed URLs (60 s) issued only after a server role check; retention/delete | Migrations apply cleanly to a fresh database. Storage policy tests: org B user cannot read or list org A objects; viewer cannot upload. Signed URL route refuses other orgs. | Apply migrations (I can do this through the Supabase connector if you approve, or you run `supabase db push`). |
| **3. Resume ingestion** | Bulk PDF upload to Storage; server parse with page refs; per-file status; duplicate detection (SHA-256 and normalised email); retry; import never depends on GitHub or Gemini | Tests with fixture PDFs: valid, encrypted, malformed, scanned (no text), oversized, duplicate. Partial-failure batch keeps the good files. | None |
| **4. Evaluation and scoring** | Versioned rubrics; criterion objects (points, status, explanation, evidence, source, uncertainty, missing info, reviewer assessment); fixes F1, F2, F4, F5 | Scoring neutrality: no-GitHub candidate is not scored lower than identical candidate with GitHub. Unassessed criteria excluded; coverage shown. Worked example from the spec (52 / 70 → 74.3, 70%) reproduced exactly. Cross-rubric-version comparison refused. | None |
| **5. GitHub forensics** | Streaming byte caps; claim decomposition; quantitative vs implementation split; snapshot with commit SHA; fixes F3, F6, F7, S3, D3 | Tests: oversized body cut mid-stream; deleted/private/renamed repo; truncated tree; contradiction only when claim names the repo. | `GITHUB_TOKEN` (fine-grained, public-repo read only) in Vercel env |
| **6. Gemini** | `@google/genai`; current model (default `gemini-3.5-flash-lite`, configurable); PII redaction before sending; Zod; timeout and one retry; DB-backed daily quota; honest availability flag | Mocked tests (existing 17 kept and extended). **One real-API smoke test** run by you or in CI, since this sandbox cannot reach Google. | `GEMINI_API_KEY` in Vercel env; optional run of `npm run test:gemini-live` |
| **7. Recruiter workflows** | Vacancy edit/archive/delete; reviewer notes and manual assessments; decisions with previous state and reason; audit history page; search, filter, pagination; CSV/JSON export | API tests per role for each action; decision writes an audit row; export contains only the caller's org. | None |
| **8. Campus** | Same engine; placement drives; readiness reports; cohort gaps worded as "observed in inspected repositories", not proficiency; faculty rubric | Snapshot tests on wording; cohort stats exclude candidates without inspected evidence from the denominator. | None |
| **9. Testing and security** | Full E2E of the 10 steps in the master spec; security headers; final README; deploy | Playwright E2E: create org → vacancy → upload → persisted → evaluation → findings → reviewer assesses → shortlist → audit entry → second org denied. | **Deploy on Vercel** (or approve me doing it via the Vercel connector). E2E against the live deployment runs from your computer's browser or CI, because this sandbox cannot reach Supabase or Vercel. |

## 8. Files: modify, create, leave untouched

**Leave untouched (verified working):** `lib/skills.ts`, `lib/limits.ts` (in-memory limiter kept as a second layer), `components/ui.tsx`, `components/Stepper.tsx`, `app/globals.css`, `app/icon.svg`, `tailwind.config.ts`, `postcss.config.js`, `vitest.config.ts`, `tests/github.test.ts`.

**Modify:**

| File | Change |
|---|---|
| `package.json`, lockfile | Next 16, `@supabase/ssr`, `@supabase/supabase-js`, `@google/genai`, ESLint, Playwright, PGlite (dev) |
| `next.config.mjs` | Security headers |
| `lib/types.ts` | Criterion object, statuses, sub-claims, snapshot, org/role types |
| `lib/github.ts` | Streaming caps on every body, 401 handling, commit SHA in snapshot |
| `lib/verify.ts` | Contradiction rule, claim decomposition, neutral repository context instead of AI indicators |
| `lib/scoring.ts` | Fairness rules F1, F2, F4; awarded / assessable / normalised / coverage; reviewer assessments |
| `lib/rubrics.ts` | Version snapshots |
| `lib/ai.ts` | Moves to `lib/ai/`; new SDK, current model, redaction, retry, DB quota |
| `lib/profile.ts` | Page and line provenance; stricter phone/name rules; "not available" instead of guesses |
| `lib/resume.ts` | Split: browser upload helper and server parser |
| `lib/sample.ts` | Rohan React claim → Not Found; AI indicators → neutral context; labels kept |
| `lib/store.ts` | Becomes the demo-only store; live data goes through server services |
| `app/page.tsx` | Becomes the public landing/demo; workspace UI moves to `app/(app)/…` |
| `components/ScorecardDrawer.tsx`, `Compare.tsx`, `ClaimTable.tsx`, `LiveCheck.tsx` | Reused inside new routes with the new data shapes |
| `app/api/extract`, `app/api/verify` | Auth, role check, body-size cap, trusted IP header |
| `tests/scoring.test.ts`, `sample.test.ts`, `ai.test.ts`, `snapshot.test.ts`, `verify.test.ts` | Updated to new rules; F3 test currently asserts the behaviour the spec forbids and must be changed |
| `README.md`, `.env.example`, `.gitignore` | Accurate to what is built |

**Create (main items):** `proxy.ts`; `lib/supabase/server.ts`, `browser.ts`; `lib/auth/permissions.ts`; `lib/services/*`; `lib/pdf/parse-server.ts`; `app/(public)/login`, `signup`, `invite/[token]`, `demo`; `app/(app)/[org]/…` pages; API routes for orgs, invites, vacancies, rubrics, uploads, documents (signed URL), evaluations, assessments, decisions, audit, export; `supabase/migrations/0001…0007`, `supabase/seed.sql`; `tests/rls/*.test.ts`, `tests/storage/*.test.ts`, `tests/api/*.test.ts`, `tests/fixtures/*.pdf` (small, synthetic), `e2e/workflow.spec.ts`; `eslint.config.mjs`.

**Delete (with impact):** `supabase/schema.sql`. No code reads it; it is superseded by migrations. No other deletions planned.

**Git:** no destructive operations. Nothing will be force-pushed, rebased or branched. Each phase ends with one commit on `main`, made after you have set your Git identity (commits should be under your name, not the sandbox's).

## 9. How security will actually be tested here

The sandbox cannot reach Supabase and has no Docker. To still prove RLS and storage isolation with automated tests:

- **PGlite** (Postgres compiled to WASM, installed from npm) runs the real migration files with a minimal stub of Supabase's `auth.uid()` and `storage.objects`. Tests switch between users and roles and assert that cross-org SELECT, INSERT, UPDATE and DELETE fail. This runs in `npm test` and in CI with no credentials.
- The same migrations are then applied to your real Supabase project and spot-checked with SQL through the Supabase connector (impersonating users via `request.jwt.claims`).
- Full E2E against the deployed app runs from your machine (`npx playwright test` with a URL) or through the built-in browser on your computer.

Limits of this approach: PGlite is not identical to hosted Supabase (Auth and Storage services are stubbed), which is why the real-project check is also required before submission.

## 10. Risks and decisions needed from you

1. **Timeline.** Earlier you said the deadline is "within a few hours". The master spec (auth, multi-tenant RLS, storage, ingestion, versioning, audit, E2E) is several days of careful work. Attempting all of it in hours would produce exactly the untested, partly-working backend the spec forbids. Please confirm the real submission deadline. If it is tonight, I recommend submitting the current verified demo plus the Phase 4–5 fairness fixes (F1–F7, S2–S4, D1, about 2–3 hours), with the README stating honestly that persistence and auth are not built yet.
2. **Next 16 upgrade.** Fixes the audit findings and matches current Supabase docs. Impact: `middleware.ts` is named `proxy.ts`, some config defaults change; existing code is small, so risk is low.
3. **Missing-information policy (F4).** Proposed: not stated → `not_available`, excluded, coverage reduced. Alternative: treat a required qualification that is not stated as 0. This is a policy choice for the organization; I recommend the first.
4. **Invites.** Proposed: admin-generated single-use links (no email service needed). Email invites need SMTP setup on Supabase.
5. **Supabase project.** Create it yourself, or approve me creating it through the connected Supabase account (free tier, region near India such as `ap-south-1`).

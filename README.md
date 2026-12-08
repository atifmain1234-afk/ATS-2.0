# ATS 2.0: Evidence-Based Recruitment and Placement Intelligence

**Hackathon:** Campus & Industries | Build Smarter Ecosystems
**Selected verticals:** Campus (student placement audits, faculty recruitment) and Industry (corporate hiring), served by one shared engine with two templates.

**Live app:** https://ats-2-0.vercel.app  ·  **Repository:** https://github.com/atifmain1234-afk/ATS-2.0

> **Judges:** open https://ats-2-0.vercel.app/demo and click **Load Sample Hiring Batch**. The full workflow runs on fictional data with no account, API keys or network. The landing page is at `/`; organization workspaces are behind **Sign in**.

## 1. Problem

Recruiters and placement officers screen large resume batches with keyword matching and opaque match percentages. These tools cannot tell the difference between a skill that is *listed*, a skill that is *demonstrated in a real project*, and a claim that is simply *impossible to check*. The result: inflated resumes pass, and capable people with non-traditional paths are filtered out.

## 2. Target users

Corporate recruiters and HR teams. University placement officers. Institutional recruitment committees (faculty hiring). Candidates never create accounts; the organization owns the workspace.

## 3. Solution and innovation

**Move from keyword matching to verifiable evidence.** ATS 2.0 connects each important resume claim to publicly observable evidence in the candidate's code and says plainly what is supported, partially supported, not found, contradicted, or impossible to verify. It never calls anyone dishonest because evidence is unavailable.

- **Forensic claim verification.** Each finding has the original claim, one of five statuses, an explanation, cited file paths, a source excerpt, and explicit limitations. A dependency alone (for example `tensorflow` in `requirements.txt`) can never reach "Supported"; implementation code is required.
- **Validated citations.** Every cited path must exist in the retrieved repository tree and every excerpt must really occur in the retrieved file. Anything that cannot be validated is dropped or downgraded to "Unable to Verify".
- **Explainable scoring.** Each criterion shows its score and the basis for it. Human-assessed criteria (practical task, interview, demo class, credential checks) are shown as pending and excluded, never guessed.
- **Repository relationship.** Each linked repository is classified as personal, collaborative, fork or tutorial, third-party, or unclear, from the resume wording and GitHub metadata. Only personal and collaborative repositories count towards scores; a recruiter can correct the relationship.
- **Claim-specific checks.** Each claim is matched to the aspects it actually names (training a model, an API, authentication, …). Imports, comments, dependency files, documentation and file names are never treated as implementation evidence, one excerpt cannot support unrelated claims, and a repository with no readable source files is "Unable to Verify", never "Not Found".
- **Claim-Evidence Consistency Score** with **evidence coverage** and **evidence confidence**. It describes how well checked claims match evidence; it is not an honesty detector.
- **AI reading notes are secondary.** Gemini notes are optional, quote-checked against reliable resume pages, never contain scores, and never change a score or a decision.
- **Repo-anchored interview questions** built from the candidate's own files.
- **Human control.** Scores never decide. Outcomes (Shortlisted, Interview Scheduled, On Hold, Rejected, Selected) are logged with reviewer name, reasoning and timestamp.

## 4. Core workflow

Create vacancy → Configure rubric (weights must total exactly 100) → Upload resumes → **automatic** reading, repository checks, scoring and reading notes → Review the ranked leaderboard, performance chart and criterion comparison → Human decision.

In organization workspaces, uploads create persisted processing jobs (Queued → Reading resume → Checking project evidence → Calculating assessment → Writing reading notes → Ready for review). Jobs run two at a time with leases, retry transient GitHub or Gemini failures with backoff, and end as Ready, Partially completed (an optional service was unavailable) or Needs attention, with a per-candidate Retry. A damaged file never blocks the batch. Changing a rubric or correcting a candidate re-queues only the stages that change; repository checks are not repeated.

**Templates (one shared engine):**
- **Corporate:** vacancies with Software Engineering, Data and AI, or Business and Operations rubrics.
- **Campus:** Student Placement Readiness (with cohort skill-gap analytics and a readiness distribution) and Faculty Recruitment (academic rubric: qualifications, publications, teaching, specialization, demo class, credential verification).

## 5. Architecture

```
Browser (Next.js App Router, React)             Server (Next.js route handlers)
 PDF parsing (pdfjs-dist, worker from CDN)       POST /api/extract  claim extraction (Gemini optional, rules fallback)
 Profile extraction, scoring, scorecards         POST /api/verify   ONE repo per request -> GitHub REST API (static only)
 Data store boundary (browser storage)           Validation: Zod, URL allow-list, size/request/time budgets, rate limit
```

**Organization workspaces:** server components and server actions under `app/orgs/[orgId]/` talk to Supabase as the signed-in user (RLS applies to every query). Resumes upload from the browser straight to a private Storage bucket at a path the server registered; the server then verifies, parses (pdfjs, per page), evaluates, signs the result and records it through a database function that re-validates it. Details: `docs/ARCHITECTURE.md`.

Key modules: `lib/engine/evaluate.ts` (shared deterministic scoring), `lib/ingest/` (server PDF parsing and structured extraction with page references), `lib/recruitment/` (ingestion, evaluation and data-access services), `lib/github.ts` (hardened GitHub client), `lib/verify.ts` (claim verification and citation validation), `lib/ai.ts` (Gemini, Zod, injection-safe prompts), `lib/scoring.ts` and `lib/rubrics.ts` (deterministic scoring and rubric validation), `lib/store.ts` (data-access boundary), `lib/sample.ts` (synthetic demo data).

## 6. Technology stack

Next.js 16 (App Router, `proxy.ts`) · React 19 · TypeScript · Tailwind CSS · Lucide React · Zod · Supabase Auth + Postgres (`@supabase/ssr`, versioned migrations in `supabase/migrations/`) · pdfjs-dist · GitHub REST API · Gemini API (optional) · Vitest + PGlite · ESLint · Vercel.

## 7. Security measures

| Risk | Control |
|---|---|
| Tenant isolation | Every organization table has row-level security. Access requires membership; roles are checked again on the server before every change. Organizations and memberships can only be created through validated database functions. Tested with two organizations. |
| Sessions | Supabase Auth cookies, verified with `getClaims()` (JWT signature check) in `proxy.ts`; auth-cookie responses are marked uncacheable. Post-login redirects accept same-site paths only. |
| Invitations | 256-bit single-use tokens; only a SHA-256 hash is stored; expiry up to 30 days; invite pages send no Referer. Email-restricted invites are accepted only by an account whose address was confirmed by email (an auto-confirmed sign-up cannot claim someone else's invite). Opening an invite to an organization you already belong to never consumes it. |
| SSRF | Only `https://github.com/<owner>/<repo>` is accepted (no ports, credentials, other hosts, extra paths). API requests are built from validated owner/repo. Redirects are followed only to `api.github.com` over https. Repository content is never used as a URL to fetch. |
| Running untrusted code | Never. Files are read as text. No scripts, builds or binaries are executed. |
| Resource abuse | One repository per request; caps on files, bytes, request count and time; per-IP rate limits; configurable daily AI quota. |
| Prompt injection | Resumes and repository text are untrusted data inside `<untrusted_document>` blocks that cannot be closed by their content. The system prompt forbids following instructions found in documents. Model output is Zod-validated, claims must be grounded in the resume, question anchors must be real files, and failures fall back to deterministic rules. The model never decides facts or outcomes. |
| Fabricated evidence | Paths and excerpts are verified against the retrieved snapshot; invalid evidence cannot appear as verified. |
| Secrets | `GITHUB_TOKEN` and `GEMINI_API_KEY` are server-side only. The Supabase secret key is not used at all. Gemini key is sent in a header, not a URL. `.env*` is git-ignored. |
| Candidate documents | Private `resumes` bucket (5 MB, PDF only). Object paths start with the organization id and are fixed by a registered document row; the storage policy accepts uploads only at such a path, only from uploader roles of that organization. Files are opened through 60-second signed URLs issued after a server-side membership check. The server re-checks size, SHA-256 and PDF signature before parsing. |
| Recruitment data | Vacancies, rubric versions, candidates, documents, applications, evaluations, assessments and decisions are organization-owned with RLS per role. Composite foreign keys stop any row from referencing another organization's data. Rubric versions, evaluations, assessments and decisions are append-only; an application's status changes only by recording a decision with a reason. |
| Forged or altered results | Evaluations, forensic reports and AI notes can only be written through database functions that verify an HMAC-SHA256 signature (key generated inside the database, held by the server only), the caller's role, the rubric version, reviewer scores, evidence and recomputed totals. Staff calling the API directly cannot write or edit a computed result. |
| Candidate data sent to AI | Name, email, phone and every link are removed before text goes to Gemini; replies are schema-validated, quotes must occur verbatim, and the model cannot mark anything as evidenced. Daily quotas per organization and per deployment are enforced in the database. |
| Deletion and audit | Owners and admins delete candidates and files (files first; the operation aborts if storage removes fewer files than requested). Database triggers record who did what; exports are logged. |
| Biased automation | No auto-rejection. No authorship or "AI-written" signals are produced. Parser warnings, scanned pages and unreliable layouts are never penalised. |

## 8. Demo instructions

1. Open `/demo` and click **Load Sample Hiring Batch** (or use the Candidates tab).
2. Review the ranked candidates, then **Open scorecard** or **Forensic report** for any of them.
3. Scroll to **Candidate performance** (switch between Overall and Like-for-like) and the **criterion-by-criterion comparison**. Both update automatically.
4. Record a **human decision** (name and reasoning required).
5. Switch to the **Campus** template for placement analytics and the faculty vacancy.
6. Try the Vacancies tab: change a weight so the total is not 100 and watch scoring pause.
7. **Reset Demo** clears everything.

The sample batch contains fictional candidates with four evidence profiles (Evidence-rich builder, Broad claims thin evidence, Career switcher, Faculty applicant). Their repositories do **not** exist on GitHub. Each is backed by a small synthetic snapshot bundled in the app, and every citation in the sample is verified against it by the test suite.

## 9. Cached vs live

| Feature | Mode |
|---|---|
| Staff accounts, organizations, members, roles, invitations | **Live Supabase** (when configured) |
| Sample batch, scorecards, forensic reports, comparison | **Cached demonstration data** (no network) |
| PDF/TXT resume parsing, profile extraction, scoring, rubric validation | **Live, in the browser** |
| Workspace resume ingestion, evaluations, reviewer scores, decisions, audit, export, deletion | **Live Supabase** (signed-in staff) |
| Workspace automatic processing (jobs, retries, progress) | **Live**: runs after each request and resumes when staff open the workspace (see limitations) |
| Workspace GitHub forensic reports (pinned to a commit SHA) | **Live GitHub REST API**, stored; needs GitHub availability |
| Workspace Gemini notes | **Optional live**; validated and stored; the workflow works without it |
| Public demo Forensic Lab | **Live GitHub REST API** (needs GitHub availability; `GITHUB_TOKEN` recommended) |
| Claim extraction and interview questions via Gemini | **Optional live**; deterministic rules when no key, on error, or on invalid output |

## 10. Setup

```bash
npm install
cp .env.example .env.local      # optional; leave Supabase values empty for demo-only mode
npm run dev                     # http://localhost:3000
npm test                        # unit, API, proxy and database (RLS) tests; no credentials needed
npm run lint && npm run typecheck && npm run build
```

### Enabling organization accounts (Supabase)

1. Create a Supabase project.
2. Apply the migrations in `supabase/migrations/` (Supabase CLI: `npx supabase link --project-ref <ref>` then `npx supabase db push`; or paste each file, in order, into the SQL editor).
3. Auth > URL Configuration: set **Site URL** to your deployment URL and add `https://<your-domain>/auth/confirm` and `http://localhost:3000/auth/confirm` to **Redirect URLs**.
4. Email confirmation: keep it **on** for real use. Set the **Confirm signup** template link to `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email&next=/orgs` and the **Reset password** link to `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=recovery&next=/reset-password`. These links work on any device and open a confirmation page first, so mail scanners cannot use them up. Add custom SMTP (the default Supabase mailer is heavily rate-limited). For a short demo it can be turned off: sign-up then works without email, but email-restricted invitations will refuse every account (no address has been proven), so use unrestricted single-use links during the demo. Also set **Minimum password length** to 8 so direct API sign-ups follow the same rule as the app.
5. Set the environment variables below in Vercel and **redeploy**.

Without these variables the app runs as the public demo and the organization pages explain what is missing.

## 11. Environment variables

| Name | Where | Secret? | Purpose |
|---|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Vercel + `.env.local` | No (public) | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Vercel + `.env.local` | No (public; RLS limits it) | Publishable key (`sb_publishable_...`). A legacy anon key is accepted via `NEXT_PUBLIC_SUPABASE_ANON_KEY`. |
| `NEXT_PUBLIC_SITE_URL` | Vercel | No | Optional canonical URL for email links |
| `EVALUATION_SIGNING_KEY` | Vercel (server only) | **Yes** | HMAC key shared with the database (generated there by migration); required to record evaluations, forensic reports and AI notes. Read once with `select value from private.app_secrets where name = 'evaluation_signing_key';` |
| `GITHUB_TOKEN` | Vercel (server only) | **Yes** | Raises GitHub API limit. Read-only, public repositories. |
| `GEMINI_API_KEY`, `GEMINI_MODEL`, `AI_ENABLED`, `AI_DAILY_CAP` | Vercel (server only) | Key: **Yes** | Optional AI assistance |

The Supabase **secret / service_role key is not used** by this application. The app refuses to start if a secret key is placed in a public variable.

## 12. Testing

The Vitest suite (`npm test`, 333 tests in 29 files) covers: regression fixtures for the UAT defects (third-party repositories, zero inspected files, two-column and unreliable layouts, no repository, genuine implementation, experience differentiation; `tests/integrity.test.ts`); the automated pipeline (damaged files, GitHub and Gemini outages, lease resume, concurrent workers, rubric changes, reviewer refresh; `tests/workflow/pipeline.test.ts`); email-link handling on other devices and against scanners (`tests/auth/confirm.test.ts`); the Milestone 2 workflow end to end through the real server code and database rules (`tests/workflow/`); recruitment RLS, private-storage policies, history immutability and permission parity (`tests/db/recruitment.test.ts`); server-side PDF parsing with generated PDFs (multi-page, scanned, multi-column, damaged, password-protected) and page-referenced extraction (`tests/ingest/`); the scoring fairness rules and the spec's worked example (`tests/engine.test.ts`). Also covered: authentication redirects and API sign-in enforcement; role permissions; cross-organization isolation and RLS on a real Postgres engine (PGlite) with two organizations; app-vs-database permission parity for every role combination; GitHub URL validation (valid, bad host, malformed, ports, embedded credentials, SSRF targets); redirect blocking, 404, rate-limit and truncated-tree handling (mocked GitHub); citation and excerpt validation (real, missing, fabricated); implementation-vs-dependency verdicts; rubric weights (exactly 100, invalid values), score aggregation, maximum enforcement, missing evidence, vacancy isolation; Zod validation, prompt-injection handling, AI fallback, rate limit and quota; and the demo workflow running with the network disabled.

## 13. Assumptions and limitations

- Public GitHub repositories only. A private or missing repo is reported as inaccessible, not as a negative signal.
- Verification is heuristic static analysis of a bounded sample of files. It shows code exists, not authorship, quality, or that it runs. Its purpose is to direct human attention and interview questions.
- Uploads: text-based PDF (the public demo also takes plain TXT). Scanned pages are flagged for manual entry; there is no OCR. Workspaces read the first 10 pages; the demo reads 8.
- Deduplication is by email within an organization (phone when there is no email; identical files per vacancy). Two different people sharing one address would be merged; a recruiter can correct the email.
- Faculty credentials (publications, employment) live outside GitHub and are marked Unable to Verify with the suggested source (Scopus, ORCID, experience letters).
- Automatic processing runs inside the request that started it (Next.js `after()`, up to 300 s) and resumes from persisted jobs whenever staff open the workspace or vacancy. There is no scheduled background worker, so a very large batch left with every page closed finishes on the next visit.
- GitHub and Gemini credentials were validated on the production deployment (authentication, rate limit, pinned-commit retrieval, model availability, one schema-valid structured reply). The forensic and AI *workflows* are covered by tests with mocked services; a full run on a real candidate repository was not made, and no real candidate data is used.
- Production sign-up still needs Confirm email, SMTP and leaked-password protection before real data (`docs/production-auth-plan.md`).
- Scoring weights and thresholds are sensible defaults a human organization should tune.

## 14. Build status

All four milestones are built and deployed; actual results are in `docs/PROJECT_STATE.md`.

- **Foundation:** staff sign-up and sign-in, organizations (Corporate / Campus), five roles, single-use invitations, row-level security proven with two organizations. Every rule is enforced in the server and again in Postgres.
- **Core engine:** vacancies and placement drives with immutable 100-point rubric versions; bulk PDF upload to private storage; server extraction with page references (scanned or multi-column pages flagged, never penalised); manual corrections; deterministic, explainable scorecards where missing evidence is excluded rather than scored as zero; reviewer scores; human decisions with reasons and history.
- **Integrity:** computed results are signed and validated by the database; rankings need at least 50% evidence coverage and comparisons are like-for-like.
- **Intelligence:** GitHub forensic reports pinned to a commit, Gemini assistance with redaction and validation, candidate search, export, audit log, deletion, and campus insights.
- **Automation and design:** automatic processing pipeline with persisted jobs and retries, automatic leaderboard with competition ranks, performance chart (overall and like-for-like), criterion comparison, repository relationships, cross-device email links and password reset, and a light, accessible interface.
- **Verification:** 333 automated tests (real migrations on PGlite), two rolled-back hosted checks (28 and 14 checks), live credential diagnostics, production build with and without Supabase variables.

**Not built:** OCR, DOCX, multi-repository analysis per request, email-based candidate communication.

## 15. Roadmap

See `docs/ROADMAP.md`. Next: manual browser acceptance tests, then production auth hardening (Confirm email, SMTP) before any real candidate data.

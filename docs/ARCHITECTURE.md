# Architecture

Two independent surfaces share one deterministic engine:

- **Public demo** (`/`): synthetic data, no login, runs in the browser (`lib/store.ts`, `lib/sample.ts`,
  in-browser PDF parsing). Works with no environment variables.
- **Organization workspaces** (`/orgs/...`): Supabase Auth, Postgres with RLS, private Storage.
  Everything is read and written as the signed-in user; no service-role key exists in the app.

## Request flow (workspaces)

```
Browser ──server action / page──▶ Next.js server (authorize(orgId, action) + zod) ──user JWT──▶ Supabase Postgres (RLS)
   │                                   │ signs computed results (HMAC, EVALUATION_SIGNING_KEY)      ▲ record_* functions
   │                                   ├──▶ GitHub REST API (read-only, one public repo, pinned commit)│ verify the signature
   │                                   └──▶ Gemini (minimised text, Zod-validated, DB quota)          │
   └──── resume bytes (upload only, to a server-registered path) ──▶ Supabase Storage ──┘ storage.objects policies
```

1. `registerDocuments` validates the file metadata (name, size ≤ 5 MB, SHA-256) and inserts a
   `candidate_documents` row whose `storage_path` is `<org>/<vacancy>/<document>.pdf` (a CHECK constraint).
2. The browser uploads to that path. The storage policy only accepts a path that belongs to a registered
   document still `awaiting_upload`, from an owner, admin or recruiter of that organization.
3. `processDocument` (server) claims the document, downloads it, checks size, SHA-256 and the `%PDF-` signature,
   parses it with pdfjs (`lib/ingest/pdf.ts`, per page, max 10 pages), runs layout diagnostics, extracts
   structured data with page references (`lib/ingest/extract.ts`), finds or creates the candidate (email,
   else phone, within the organization), files the application, and evaluates it.
4. `evaluateApplication` builds the scoring input from stored page text, the candidate profile
   (including manual corrections), the latest reviewer scores and the latest completed forensic reports,
   runs `lib/engine/evaluate.ts` against the vacancy's current rubric version, signs the result and records
   it through `record_evaluation` (unless the inputs are unchanged).

## Signed computed records (evaluation integrity)

Computed results cannot be written directly by any client role. The server signs a payload
`{v, kind, actor, issued_at, nonce, …}` with HMAC-SHA256 (`lib/recruitment/signing.ts`); the database holds the
same key in `private.app_secrets` (generated in the database by migration `20261207234506`, never in the repo)
and the `record_evaluation`, `record_verification` and `record_ai_insight` functions check:

- the signature, the kind, the actor (= `auth.uid()`), a 10-minute expiry and a single-use nonce;
- the caller's role in the target organization;
- for evaluations: criteria mirror the current rubric version one by one, human criteria equal the latest
  reviewer score (or stay pending), points stay within each maximum, `project_evidence` is scored only when a
  completed forensic report exists, and totals are recomputed in SQL;
- for forensic reports: every finding has a valid status, and Supported / Partially Supported cite files.

Staff never see the key, so a member calling the API directly cannot forge or alter a result. Human input
(reviewer scores, decisions with reasons) stays directly writable by the roles allowed to make it.

## Data model

`20261207224753_recruitment_core.sql`, `20261207234506_evaluation_integrity.sql`, `20261207234600_forensics_ai_audit.sql`.

| Table | Purpose | Writes |
|---|---|---|
| `vacancies` | Title, description, open/archived, pointer to current rubric version | owner, admin, recruiter |
| `rubric_versions` | Immutable rubric snapshots (`version` 1, 2, …), validated in SQL (weights = 100) | via `create_vacancy` / `create_rubric_version` |
| `candidates` | One per person per organization (unique normalised email); `profile` jsonb with sourced values | owner, admin, recruiter (corrections attributed); delete: owner, admin |
| `candidate_documents` | File metadata, status, per-page text, diagnostics | owner, admin, recruiter; delete: owner, admin |
| `applications` | Candidate × vacancy, status changed only by decisions | owner, admin, recruiter |
| `evaluations` | Append-only signed results (`result` jsonb + awarded/assessable/normalised/coverage, `inputs_hash`, `nonce`) | only `record_evaluation` |
| `criterion_assessments` | Append-only reviewer scores for human-assessed criteria (trigger checks criterion and maximum) | + reviewer |
| `hiring_decisions` | Append-only decisions with reason; trigger records previous status and updates the application | + reviewer |
| `repository_verifications` | Signed forensic reports: repo, commit SHA, findings with cited files, evidenced skills, questions | only `record_verification` |
| `ai_insights` | Signed, validated AI notes (assessment, requirement mapping, interview questions) with model and validation summary | only `record_ai_insight` |
| `audit_events` | Who did what (trigger-written; identifiers and states, no personal data); export reads logged by `log_export` | triggers; read: owner, admin |
| `private.ai_usage`, `private.ai_usage_global` | Daily AI call counters (200 per organization, 500 per deployment) | only `take_ai_quota` |

All rows carry `organization_id`; children reference parents with composite keys including it (and
`vacancy_id` for evaluations and assessments). Every member can read recruitment data; viewers cannot write
anything. Storage bucket `resumes`: private, 5 MB, `application/pdf`; files removed by owners and admins.

## Scoring (`lib/engine/evaluate.ts`, engine 2.0.0)

- Criterion status: `scored`, `not_available` (no evidence; excluded from the assessable weight), or
  `pending` (`human`: awaiting a reviewer; `integration` / `verification`: no completed forensic report yet).
- `normalised = awarded / assessable × 100`, `coverage = assessable` (rubrics total 100).
- Ranking (`lib/engine/compare.ts`): only signed evaluations on the current rubric version; candidates with
  coverage below 50 are listed separately as "not enough evidence to rank", and a coverage spread above
  20 points is flagged so a high score on thin evidence never silently outranks a well-evidenced one.
- Requirement mapping: each required/preferred skill → evidenced in code / stated (page + line) /
  manual / not found / unreadable.
- The public demo uses the same engine through `lib/scoring.ts`.

## GitHub forensics (`lib/forensics/service.ts`, `lib/github.ts`, `lib/verify.ts`)

- One public repository per request, only one already listed for the candidate; URL allow-list
  (`https://github.com/<owner>/<repo>`), redirects only to `api.github.com`.
- Snapshot pinned to the head commit SHA (`commits?sha=<branch>` → tree at SHA → contents `?ref=SHA`), so
  every cited file and excerpt refers to one immutable state; responses are read with streaming byte caps.
- Claims are decomposed into concept parts (F7); "Contradicted" only when the claim names this repository (F3);
  no authorship or AI-assistance indicators are stored (F6). A private, missing or rate-limited repository is
  recorded as unavailable and is never a negative signal.
- `forensics-2.0.0`: each claim is matched to the aspects it names (`ASPECTS` in `lib/verify.ts`). Imports,
  comments, dependency manifests, documentation and file names are never implementation evidence; generic
  patterns give at most partial support; a citation ledger stops one excerpt supporting unrelated aspects.
  No readable source files → "Unable to Verify"; "Not Found" needs meaningful inspection of a complete tree.
- Repository relationship (`lib/claims.ts repoRelations`): personal, collaborative, fork_or_tutorial,
  third_party or unclear, from resume wording, the GitHub fork flag and owner. Only personal and collaborative
  repositories feed scores (`forensicInput`); a recruiter can change the relationship, which re-queues scoring.

## Automatic processing (`lib/recruitment/pipeline.ts`, `app/orgs/[orgId]/pipeline-actions.ts`)

- `public.processing_jobs` (one per document/application; RLS: members read, owner/admin/recruiter write).
  Stages: queued → reading → verifying → scoring → notes → ready | attention | partial.
- Workers claim jobs with a lease (`locked_until`, 150 s) and every write is conditional on `generation`,
  so a superseded or expired worker can never overwrite newer state. Transient failures retry with backoff
  (15 s × 4ⁿ, 4 attempts); GitHub or Gemini outages end as "partial", never as a failed assessment.
- Uploads, rubric changes and corrections enqueue or re-queue only the affected stages; reading notes are
  linked to the evaluation's inputs hash and skipped when unchanged.
- Execution: `after()` in the server action that enqueued the work (route `maxDuration` 300 s, 2 concurrent),
  plus `resumeProcessing` when staff open the workspace or a vacancy. There is no scheduled worker.

## Gemini assistance (`lib/ai.ts`, `lib/ai-assist.ts`, `lib/recruitment/insights-service.ts`)

- Default model `gemini-3.5-flash-lite` (`GEMINI_MODEL` overrides), 25 s timeout, one retry on 429/5xx.
- Data minimisation: name, email, phone and every link are redacted before sending.
- Output is Zod-validated; quotes must occur verbatim in the sent text, claims must be grounded, question
  anchors must be real; the model can never mark anything "evidenced" and never scores or decides.
- Quota: `take_ai_quota` in the database (200 per organization, 500 per deployment per day) plus a
  per-instance cap (`AI_DAILY_CAP`). Failure or quota exhaustion leaves the workflow fully usable.

## Deletion, export and diagnostics

- Deleting a candidate or document removes the stored files first and aborts if storage removes fewer files
  than requested; database rows (applications, evaluations, reports, insights) then cascade. Deleting an
  organization removes its files first, then its rows and its audit history.
- CSV/JSON export per vacancy (`/export`) neutralises spreadsheet formulas and is logged as an audit event.
- `/api/diagnostics?ts=&sig=` returns 404 unless `sig` is the HMAC of `ats-diagnostics:<ts>` under the signing
  key (computed by an operator in the database). It reports only credential presence, auth status, model
  availability, rate limits and sanitised errors — never values.

## Verification layers

- `tests/engine.test.ts`, `tests/compare.test.ts`, `tests/ingest/` — pure engine, comparison and parser.
- `tests/db/*.test.ts` — real migrations on PGlite: RLS per role, isolation, storage policies, parity,
  signed-write boundary (forged, tampered, replayed, expired, other-actor payloads), quota, audit, deletion.
- `tests/workflow/` — the full workflow through the real service code against the PGlite database.
- `tests/snapshot.test.ts`, `tests/verify.test.ts`, `tests/ai-assist.test.ts`, `tests/diagnostics.test.ts` —
  forensics, Gemini validation and minimisation, diagnostics gating and sanitising (mocked network).
- `supabase/tests/concurrency/` — real Postgres, independent connections.
- `supabase/tests/hosted_*.sql` — rolled-back checks on the hosted project.

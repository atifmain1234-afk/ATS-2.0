# Architecture

Two independent surfaces share one deterministic engine:

- **Public demo** (`/`): synthetic data, no login, runs in the browser (`lib/store.ts`, `lib/sample.ts`,
  in-browser PDF parsing). Works with no environment variables.
- **Organization workspaces** (`/orgs/...`): Supabase Auth, Postgres with RLS, private Storage.
  Everything is read and written as the signed-in user; no service-role key exists in the app.

## Request flow (workspaces)

```
Browser ──server action / page──▶ Next.js server (authorize(orgId, action) + zod) ──user JWT──▶ Supabase Postgres (RLS)
   │                                                                                    ▲
   └──── resume bytes (upload only, to a server-registered path) ──▶ Supabase Storage ──┘ storage.objects policies
```

1. `registerUploads` validates the file metadata (name, size ≤ 5 MB, SHA-256) and inserts a
   `candidate_documents` row whose `storage_path` is `<org>/<vacancy>/<document>.pdf` (a CHECK constraint).
2. The browser uploads to that path. The storage policy only accepts a path that belongs to a registered
   document still `awaiting_upload`, from an owner, admin or recruiter of that organization.
3. `processUpload` (server) claims the document, downloads it, checks size, SHA-256 and the `%PDF-` signature,
   parses it with pdfjs (`lib/ingest/pdf.ts`, per page, max 10 pages), runs layout diagnostics, extracts
   structured data with page references (`lib/ingest/extract.ts`), finds or creates the candidate (email,
   else phone, within the organization), files the application, and evaluates it.
4. `evaluateApplication` builds the scoring input from stored page text, the candidate profile
   (including manual corrections) and the latest reviewer scores, runs `lib/engine/evaluate.ts` against the
   vacancy's current rubric version, and appends an evaluation unless the inputs are unchanged.

## Data model (`supabase/migrations/20261208000000_recruitment_core.sql`)

| Table | Purpose | Writes |
|---|---|---|
| `vacancies` | Title, description, open/archived, pointer to current rubric version | owner, admin, recruiter |
| `rubric_versions` | Immutable rubric snapshots (`version` 1, 2, …), validated in SQL (weights = 100) | via `create_vacancy` / `create_rubric_version` |
| `candidates` | One per person per organization (unique normalised email); `profile` jsonb with sourced values | owner, admin, recruiter (corrections attributed) |
| `candidate_documents` | File metadata, status, per-page text, diagnostics | owner, admin, recruiter |
| `applications` | Candidate × vacancy, status changed only by decisions | owner, admin, recruiter |
| `evaluations` | Append-only results (`result` jsonb + awarded/assessable/normalised/coverage) per rubric version | owner, admin, recruiter |
| `criterion_assessments` | Append-only reviewer scores for human-assessed criteria (trigger checks criterion and maximum) | + reviewer |
| `hiring_decisions` | Append-only decisions with reason; trigger records previous status and updates the application | + reviewer |

All rows carry `organization_id`; children reference parents with composite keys including it (and
`vacancy_id` for evaluations and assessments). Every member can read; viewers cannot write anything.
Storage bucket `resumes`: private, 5 MB, `application/pdf`.

## Scoring (`lib/engine/evaluate.ts`, engine 2.0.0)

- Criterion status: `scored`, `not_available` (no evidence; excluded from the assessable weight), or
  `pending` (`human`: awaiting a reviewer; `integration`: GitHub verification, Milestone 3).
- `normalised = awarded / assessable × 100`, `coverage = assessable` (rubrics total 100). Ranking uses
  `normalised`; candidates with nothing assessable are listed separately, never ranked as zero.
- Requirement mapping: each required/preferred skill → evidenced in code / stated (page + line) /
  manual / not found / unreadable.
- The public demo uses the same engine through `lib/scoring.ts` (repository inspection available there).

## Integration boundaries for Milestone 3

- **GitHub forensics:** `ScoringInput.verification` switches from `pending_integration` to `available`
  and `codeSkills` / `claims` are filled from stored verification runs. Extracted claims and repository
  links already live in `candidates.profile.claims` / `.repos`.
- **Gemini:** extraction currently uses deterministic rules (`lib/ingest/extract.ts`); an AI extractor
  would add fields with their own source label, never overwrite manual entries, and never score.

## Verification layers

- `tests/engine.test.ts`, `tests/ingest/` — pure engine and parser.
- `tests/db/*.test.ts` — real migrations on PGlite: RLS per role, isolation, storage policies, parity.
- `tests/workflow/` — the full workflow through the real service code against the PGlite database.
- `supabase/tests/concurrency/` — real Postgres, independent connections.
- `supabase/tests/hosted_*.sql` — rolled-back checks on the hosted project.

# Roadmap

Development is milestone-based. Approval is given per milestone, not per phase.

| Milestone | Phases | Scope | Status |
|---|---|---|---|
| **1. Foundation** | 0–1 | Audit and plan; Next 16 + Supabase auth; organizations, roles, invitations; RLS; tenant isolation | Done |
| **2. Core Recruitment Engine** | 2–4 | Persistent vacancies, versioned rubrics, candidates, private resume storage; bulk PDF ingestion with page-level evidence; deterministic evidence-based scoring, scorecards, comparisons, evaluation history, human decisions | Done (deployed, hosted check 28/28) |
| **3. Intelligence and Innovation** | 5–7 | GitHub forensic verification (streaming caps, claim decomposition, commit-SHA snapshots, contradiction rule); Gemini (current model, PII redaction, Zod, DB quota); recruiter workflows (reviewer notes, audit log page, search/filter/pagination, export); evaluation-integrity boundary (signed writes) | Done (deployed; hosted check 14/14; live credentials verified) |
| **4. Production Release** | 8–9 | Campus analytics and placement drives over persisted data; production auth hardening (Confirm email, SMTP); end-to-end tests; submission polish | Verification and packaging done |
| **Final stabilization** | — | UAT defects ATS-001…018, automated processing pipeline, automatic leaderboard/chart/comparison, interface redesign | Deployed; Supabase Auth templates and authenticated browser tests pending (see PROJECT_STATE) |

## Phase detail

- **Phase 2 — Persistent infrastructure:** vacancies, rubric versions, candidates, applications,
  documents, evaluations, assessments, decisions; RLS for every role; private `resumes` bucket;
  workspace dashboard; Corporate and Campus templates on one backend.
- **Phase 3 — Ingestion:** bulk PDF upload direct to private storage; server-side validation
  (size, type, magic bytes, SHA-256); server-side text extraction with page numbers; multi-column and
  scanned-page diagnostics; failure states with retry; manual correction; deduplication within an
  organization; per-file status.
- **Phase 4 — Scoring:** 100-point rubrics with presets; requirement-to-evidence mapping with page
  references; deterministic criteria (`scored` / `not_available` / `pending`); awarded, assessable,
  normalised and coverage shown together; reviewer assessments; comparison only within one rubric
  version; evaluation history; human decisions with reasons and previous state.
- **Phase 5 — GitHub forensics** and **Phase 6 — Gemini** plug into the integration boundaries in
  `lib/integrations/` (see `docs/ARCHITECTURE.md`).

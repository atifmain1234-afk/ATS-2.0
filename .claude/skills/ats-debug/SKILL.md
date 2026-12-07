---
name: ats-debug
description: Root-cause investigation for an ATS 2.0 bug, failing test, build error or production issue, using targeted inspection instead of broad reading.
---

1. **Reproduce** with the smallest command: one test file, one route with `curl`, one SQL query.
   Capture the exact error text.
2. **Locate** the code from the error (stack trace, error string, symbol) with Grep/LSP. Read only the
   function and its direct callers.
3. **Classify** the layer before changing anything: UI · server action/route (authorize, zod) · engine
   (`lib/`) · database (RLS, function, constraint) · storage policy · configuration (env, Vercel,
   Supabase dashboard).
   - Production: Vercel `get_runtime_errors` → `get_runtime_logs`; build: deployment events.
   - Database: Supabase `get_logs`/advisors; reproduce the statement in PGlite (`tests/db/harness.ts`).
4. **Hypothesis → one check → confirm or discard.** No speculative multi-file edits.
5. **Fix** the root cause, add a regression test that fails without the fix, run the focused tests.
6. If the fix would weaken authorization, RLS, fairness rules or the demo, stop and explain instead.

Report: symptom, root cause (file:line), fix, test added, anything left unverified.

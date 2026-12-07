---
name: ats-db
description: ATS 2.0 Supabase schema work — migrations, RLS policies, SECURITY DEFINER rules, private storage policies and their tests.
---

Rules for any database or storage change in ATS 2.0:

**Migration file.** `supabase/migrations/<UTC yyyymmddHHMMSS>_<snake_name>.sql`, additive only. Never
edit an applied migration; write a new one. After applying to the hosted project with
`apply_migration`, check `list_migrations` and rename the local file so its version matches.

**Tables.** `organization_id uuid not null references public.organizations(id) on delete cascade`,
`created_at`, index on `(organization_id, …)`, `enable row level security`. Append-only history tables
get no UPDATE/DELETE grants. Column-level `grant update (col, …)` for editable fields.

**Policies.** Use `private.is_member(org)` / `private.has_role(org, array[...])` wrapped in `(select …)`.
Separate policies per command; UPDATE needs USING and WITH CHECK. Mirror the matrix in
`lib/auth/permissions.ts` and extend `tests/db/parity.test.ts`.

**Functions.** Prefer `security invoker`. `security definer` only when RLS must be bypassed: put it in
`private` when possible, `set search_path = ''`, check `auth.uid()`, `revoke all … from public, anon`.
Run `get_advisors` (security) after hosted changes; document accepted warnings.

**Storage.** Bucket `resumes` is private (`public = false`, size and MIME limits set on the bucket).
First path segment is the organization id; policies on `storage.objects` check membership via a
`private` helper that safely parses the segment. Downloads only through signed URLs (≤ 60 s) created
after a server-side role check.

**Tests.** Add PGlite tests in `tests/db/` (real migrations; `tests/db/harness.ts` stubs auth and
storage): every role × read/write, cross-organization isolation, anon denied. For race-prone writes
add a scenario to `supabase/tests/concurrency/`.

**Hosted data.** Read-only queries are fine. Never run destructive statements against production data.

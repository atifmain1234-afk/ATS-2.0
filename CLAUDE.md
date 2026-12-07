# ATS 2.0 — Claude Code project memory

Evidence-first recruitment platform for organizations (Corporate and Campus workspaces). Candidates never
sign up; the organization owns all data. Hackathon: "Campus & Industries | Build Smarter Ecosystems".

Start every session with `docs/PROJECT_STATE.md` (where we are) — not by reading the whole repo.

## Commands

```bash
npm run typecheck          # tsc --noEmit
npm run lint               # eslint .
npx vitest run tests/<area>  # focused tests while developing (db, auth, engine, ingest …)
npm test                   # full regression (milestone end only)
npm run build              # production build; must pass with AND without Supabase env vars
```

Concurrency tests (real Postgres, independent connections): `supabase/tests/concurrency/README.md`.
Hosted isolation check (self-rolling-back): `supabase/tests/hosted_isolation_check.sql`.

## Stack (pinned — do not upgrade unasked)

Next.js 16.5 App Router (`proxy.ts`, not middleware) · React 19 · TypeScript · Tailwind 3 · zod 4 ·
`@supabase/ssr` + `supabase-js` (exact versions) · pdfjs-dist 4 · Vitest 5 + PGlite (DB tests on real migrations).
Vercel project `ats-2-0` (git-connected to `main`, prod https://ats-2-0.vercel.app) · Supabase `mntjexxluididyuemoiv`.

## Non-negotiable rules

- **Repo:** public, exactly one branch `main`, under 10 MB. Never commit `.env*` (except `.env.example`),
  `.claude/settings.local.json`, credentials, invite tokens or real candidate data.
- **Secrets:** never ask the user to paste keys. Browser uses only `NEXT_PUBLIC_SUPABASE_URL` +
  `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`. No service-role key anywhere in app code.
- **Authorization twice:** every mutation calls `authorize(orgId, action)` (`lib/auth/session.ts`,
  matrix in `lib/auth/permissions.ts`) AND the database enforces the same rule with RLS. Keep
  `tests/db/parity.test.ts` green when changing either side.
- **SQL:** RLS on every table; `SECURITY DEFINER` only when unavoidable, with `set search_path = ''`,
  an `auth.uid()` check, and `revoke … from public, anon`. Prefer `security invoker`. Helpers live in the
  `private` schema. New migrations: `supabase/migrations/<UTC timestamp>_<name>.sql`; the filename version
  must equal the hosted version after `apply_migration` (rename the file if needed).
- **Storage:** bucket `resumes` is private; object path starts with the organization id. Downloads only
  via short-lived signed URLs issued after a server role check.
- **Fairness:** missing or unextractable information is `not_available` and excluded from the assessable
  weight — never scored 0. Human-assessed criteria stay `pending` until a person scores them. Never
  penalise a candidate for extraction failure, absent GitHub, or a scanned PDF.
- **No fabrication:** no invented evidence, AI assessments or verification results. Features that need
  GitHub forensics or Gemini (Milestone 3) are labelled "pending integration".
- **Humans decide:** the system never records a hiring decision on its own; decisions need a reason.
- **Public demo** (`/`, synthetic data, no login) must keep working, including with no env vars.
- **No real candidate data** until the production auth plan (`docs/production-auth-plan.md`) is done.

## How to work here (token-efficient)

- Use `rg`/Grep and LSP symbol lookups; open only files the task touches. Do not re-read unchanged files
  or re-audit components that already passed (see PROJECT_STATE "verified").
- Reuse `lib/` engine code (scoring, rubrics, skills, verify, profile) before writing new logic.
- Batch independent tool calls. Avoid subagents unless the task is genuinely parallel and large.
- Run focused tests while building; full regression + build once at milestone end.
- Keep command output short (`| tail`, `--reporter=dot`); open full logs only on failure.
- Hosted DB: read-only queries freely; schema changes only through migrations; never delete user data.
- Stop and ask only for credentials, external configuration, destructive operations, paid services or
  major product decisions. Routine implementation choices: decide and record in `docs/DECISIONS.md`.

## Layout

```
app/                 routes (public demo `/`, auth pages, `/orgs/...` workspaces, server actions)
components/          UI (demo components + workspace components)
lib/                 engine (scoring, rubrics, skills, verify, github, ai, profile), auth, supabase, ingest
supabase/migrations  schema + RLS + storage policies (source of truth)
tests/               vitest: unit, auth, db (PGlite on real migrations)
docs/                PROJECT_STATE, ROADMAP, ARCHITECTURE, DECISIONS, audits, production-auth-plan
.claude/skills/      ats-context, ats-build, ats-db, ats-test, ats-debug, ats-ship
```

## Docs map

- `docs/PROJECT_STATE.md` — current milestone, done/pending, blockers, last verified tests, deployment.
- `docs/ROADMAP.md` — milestones 1–4 and their phases.
- `docs/ARCHITECTURE.md` — data model, request flow, security boundaries.
- `docs/DECISIONS.md` — decision log (append; one line of context each).
- `docs/production-auth-plan.md` — email verification, SMTP, password policy, legacy accounts.
- `docs/phase0-audit.md` — original master plan and fairness findings (F1–F7); historical.
- `docs/phase1-audit.md` — Milestone 1 security audit results; historical.

Update `docs/PROJECT_STATE.md` at the end of every milestone (use `/ats-ship`).

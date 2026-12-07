# Phase 1 Report: Authentication and Multi-Tenant Organizations

Date: 2026-12-08. Status: **implemented; verified locally and on the hosted Supabase database. Remaining: the end-to-end sign-up flow on a deployed URL (section 6).**

## 1. Pre-checks

| Check | Result |
|---|---|
| Git | One branch (`main`), **no commits, no remote**. Global identity is the build sandbox's (`Claude <noreply@anthropic.com>`), not yours, so nothing was committed. |
| Ignore rules | `.env`, `.env.local` and `.env.production` are ignored (verified with `git check-ignore`). Only `.env.example` is tracked. Added `.vercel`, `supabase/.temp`, `supabase/.branches`, test reports, coverage and logs. |
| Existing schema | `supabase/schema.sql` was never applied or used. Defects found (section 3). **Moved, not deleted,** to `docs/archive/schema-draft-v1.sql` because there is no Git history to recover it from. |
| Supabase docs | Checked the current changelog. Since 2026-10-30, new tables are no longer exposed to the Data API automatically, so the migration grants every privilege explicitly. Current Next.js guidance: `proxy.ts`, `getClaims()`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `token_hash` email confirmation. |
| Supabase project | Created 2026-12-08: `ats-2-0`, ref `mntjexxluididyuemoiv`, region `ap-south-1` (Mumbai), free plan. Migration applied. |

## 2. What was built

| Area | Implementation |
|---|---|
| Framework | Next.js 15 → **16.5.1** (`middleware` → `proxy.ts`, Turbopack build, custom webpack config removed). ESLint 10 configured (`npm run lint`). Security headers added. `npm audit`: **0 vulnerabilities** (was 1 high, 1 moderate). |
| Auth | Supabase Auth email + password via `@supabase/ssr` 0.12.7 (pinned). Sign up, sign in, sign out, email confirmation (`/auth/confirm`, token_hash and PKCE code), session refresh in `proxy.ts` with `getClaims()` (JWT signature verified). Auth-cookie responses carry no-cache headers. |
| Protected routes | `/orgs/**` and `/invite/**` redirect signed-out users to `/login?next=…`. `next` accepts same-site paths only. Auth failures fail closed. The public demo at `/` stays open. |
| Organizations | Create (you become Owner), rename (Owner/Admin), delete with typed confirmation (Owner), switch between organizations, leave. Template (Corporate/Campus) stored per organization. |
| Roles | Owner, Admin, Recruiter, Reviewer, Viewer. One permission matrix (`lib/auth/permissions.ts`) used by the server; the same rules are enforced by RLS. |
| Invitations | Single-use links with a 256-bit token. Only its SHA-256 hash is stored, and the link is shown once. Optional email restriction, 1–30 day expiry, revocation, preview before accepting. Owners can invite Admins; Admins can invite Recruiter/Reviewer/Viewer; nobody can invite an Owner. |
| API routes | `/api/verify` and `/api/extract` now require a signed-in user when accounts are enabled. Per-user rate limits apply, and request bodies are capped while streaming (413). Demo-only deployments keep them open with IP limits. Audit finding S1 is fixed, and S2 is fixed for these routes. |
| Secrets | The application never reads the Supabase secret/service-role key. It refuses to start if one is placed in a public variable. Browser bundles were scanned: no secret variable names. |

## 3. Corrections to the old draft schema

| Old draft defect | Fix in `supabase/migrations/20261207190416_organizations_and_membership.sql` |
|---|---|
| `is_org_member()` was `SECURITY DEFINER` in `public`, so it was callable through the API | Helpers moved to a non-exposed `private` schema with `search_path = ''`. `EXECUTE` is revoked from `public`/`anon`. |
| No way to create an organization (no INSERT policy), no membership write rules | Creation only through `create_organization()`. Joining only through `accept_invite()`. Direct INSERT into either table is denied. |
| Every member could do everything (`for all` policies) | Separate SELECT / UPDATE / DELETE / INSERT policies per role. UPDATE has both `USING` and `WITH CHECK`. |
| Membership rows could be re-pointed to other orgs/users | Column-level grants: only `role` is updatable. `organization_id`, `user_id` and `email` are not. |
| Nothing stopped removing the last owner | Trigger with row lock: an organization always keeps one owner. Organization deletion still cascades. |
| No grants (fails under Supabase's 2026 Data API change) and `anon` not addressed | Explicit least-privilege grants to `authenticated` only. Invite `token_hash` is not readable by anyone. |
| `auth.uid()` evaluated per row | Wrapped as `(select auth.uid())`. Foreign-key and lookup indexes added. |
| Roles did not match the specification | `owner, admin, recruiter, reviewer, viewer`. |

The draft's remaining tables (jobs, candidates, scorecards, decisions) are redesigned in Phase 2.

## 4. Test results (actual)

`npm test`: **178 passed, 0 failed** (14 files). `npm run typecheck`: pass. `npm run lint`: clean. `npm run build`: pass (with and without Supabase variables).

| Suite | Tests | What it proves |
|---|---|---|
| `tests/db/rls.test.ts` | 48 | Runs the real migration on Postgres (PGlite). **Two organizations (A, B), 9 users.** For each of five Org A roles: Org B rows are invisible. UPDATE, DELETE and INSERT against Org B affect 0 rows or are rejected. Membership rows cannot be inserted or moved. `anon` is denied everything. Role rules inside an org work. Invite lifecycle: preview, accept once, expiry, unknown token, email binding, no self-promotion. Token hashes unreadable. Last-owner guard. `search_path` pinned on every definer function. |
| `tests/db/parity.test.ts` | 3 | For **every** combination (5 actor roles × 5 target roles × new role, removals, invites), the app's permission rules and the database's answer agree. |
| Mutation check (manual, not in suite) | 5 runs | I loosened five policies on purpose: opening SELECT, letting admins invite admins, making memberships movable, removing the last-owner guard, and letting admins remove owners. The suite failed each time (9, 1, 1, 5 and 1 failures). |
| `tests/auth/actions.test.ts` | 9 | Server actions refuse signed-out, non-member (other org), viewer and admin-overreach requests **before any write**. Invalid input is rejected. Invites store only the hash. A 0-row database result is reported as failure. |
| `tests/api/guard.test.ts` | 7 | 401 for signed-out callers with no GitHub call, fail-closed on auth errors, 413 by header and by streamed size, 400 on bad JSON / SSRF URL. |
| `tests/auth/proxy.test.ts` | 6 | Redirects for `/orgs` and `/invite`, keeps a safe `next`, fails closed, never blocks `/`, passes through when unconfigured. |
| `tests/auth/routes.test.ts`, `env.test.ts`, `permissions.test.ts` | 28 | Open-redirect protection, token format, secret-key refusal (this suite found and fixed a real key-fallback bug), permission matrix. |
| Earlier suites | 77 | Unchanged and passing: engine, scoring, AI and demo. |

Browser checks on the production build:
- **Without Supabase:** the demo loads 3 candidates and opens scorecards, `/orgs` shows the setup notice, and the security headers are present.
- **With Supabase configured but unreachable:** `/orgs/...` and `/invite/...` redirect to login (307). A forged session cookie is rejected. The API returns 401. A failed sign-in shows an error, keeps the typed email and logs the cause server-side. A hostile `next=https://evil.com` becomes `/orgs`. The demo still works.

### Hosted verification (real Supabase Postgres)

`supabase/tests/hosted_isolation_check.sql` ran on project `mntjexxluididyuemoiv` after the migration was applied. It creates five users and two organizations, then acts as each user, inside a transaction that is rolled back at the end. **Result: 21/21 PASS.** (Superseded by the expanded 68-check run in `docs/phase1-audit.md`.)
- Each owner sees only their own organization.
- Cross-organization UPDATE and DELETE affect 0 rows, and cross-organization invite INSERT is rejected by RLS.
- Direct membership inserts and moving membership rows are denied.
- Token hashes are unreadable, and the last owner is protected.
- Viewers cannot rename or see invites, and admins cannot invite admins or demote the owner.
- An outsider sees nothing until a valid invite, which grants only that organization and works once.
- Signed-out (`anon`) users cannot read tables or call the RPCs.

A follow-up query confirmed nothing persisted: 0 organizations, 0 members, 0 invites, 0 test users. It also confirmed that `anon` has no SELECT privilege and that every public table has RLS.

Supabase advisors:
- **Security:** one warning type, "signed-in users can execute SECURITY DEFINER function", for `create_organization`, `accept_invite` and `invite_preview`. **Accepted by design.** These RPCs are the only way to create or join an organization. Each checks `auth.uid()` inside, and `anon` cannot call them (verified above).
- **Performance:** three "unused index" notices on a new, empty database. Expected; the indexes serve foreign keys.

Two defects found and fixed during verification:
- An empty publishable-key variable blocked the legacy anon-key fallback.
- Auth pages were prerendered as static when the build had no Supabase variables.

## 5. Environment variables you need to set

Set these in **Vercel → Project → Settings → Environment Variables**, and in `.env.local` for local use. Then redeploy. **Do not paste any values into this chat.**

| Variable | Secret? | Where to find it |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | No (public) | Supabase Dashboard → Project Settings → Data API |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | No (public; RLS limits it) | Supabase Dashboard → Project Settings → API Keys → publishable key (`sb_publishable_…`) |
| `NEXT_PUBLIC_SITE_URL` | No | Optional. Your deployment URL, used in confirmation emails |
| `GITHUB_TOKEN` | **Yes, server only** | Optional now (Phase 5). GitHub fine-grained token, public repos read-only |
| `GEMINI_API_KEY` | **Yes, server only** | Optional (Phase 6) |

Not needed and must not be set anywhere in this app: the Supabase **secret / service_role** key.

Supabase dashboard settings:
1. **Auth → URL Configuration:** Site URL = your deployment URL. Redirect URLs: `https://<your-domain>/auth/confirm` and `http://localhost:3000/auth/confirm`.
2. **Email confirmation**, choose one. Either keep it on and change the *Confirm signup* template link to `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email`. Or turn it off for the hackathon demo, so judges can sign up without waiting for a rate-limited email.

## 6. Acceptance criteria

| Criterion | Status |
|---|---|
| Sign up, sign in, sign out, session refresh | Implemented. Tested with mocks and in a browser against an unreachable auth server. **Not yet run against a real Supabase project.** |
| Create organization, membership, invitations, switching | Implemented. Database behaviour tested in Postgres; UI tested to render and fail safely. |
| Role-based authorization on server and database | Done and tested (server actions, RLS, parity across all combinations) |
| RLS for SELECT / INSERT / UPDATE / DELETE | Done and tested |
| Two organizations, cross-org access denied via direct queries | Done and tested (PGlite, real migration file) |
| Cross-org access denied via API requests | Done and tested (server actions and API routes, mocked Supabase client) |
| No service-role key in the browser | Done (not used at all; startup guard; bundle scan) |
| Versioned migrations | Done (`supabase/migrations/`) |
| Tests, type-check, lint, build | Done (results above) |
| Same isolation tests on hosted Supabase | **Done.** 21/21 PASS, later expanded to 68/68 PASS (see `docs/phase1-audit.md`); nothing persisted. |
| **End-to-end sign-up → create org → invite → accept on the deployed app** | **Pending.** Needs the project plus a deployment. It can be run from your computer's browser. |

### Limits of the local tests

- PGlite is real Postgres, but Supabase Auth, PostgREST and Storage are not running in it. `auth.uid()` and the roles are stubbed the way Supabase defines them.
- The request-level tests use a mocked Supabase client.

That is why the hosted check above is required before Phase 1 is fully accepted.

## 7. Files

**Created:**
- `proxy.ts`
- `lib/supabase/{env,server,proxy}.ts`
- `lib/auth/{permissions,session,routes,api,invite-token,action-result}.ts`
- `app/auth-actions.ts`, `app/login/page.tsx`, `app/signup/page.tsx`, `app/auth/confirm/route.ts`
- `app/orgs/{layout,page,actions}.tsx|ts`, `app/orgs/[orgId]/page.tsx`, `app/invite/[token]/page.tsx`
- `components/auth/{ActionForm,Field,Shell}.tsx`
- `supabase/migrations/20261207190416_organizations_and_membership.sql`
- `tests/db/{harness,rls.test,parity.test}.ts`, `tests/auth/*.test.ts`, `tests/api/guard.test.ts`, `tests/stubs/empty.ts`
- `eslint.config.mjs`, `docs/phase1-report.md`

**Modified:**
- `package.json` (pinned versions, scripts), `next.config.mjs`, `vitest.config.ts`, `.gitignore`, `.env.example`, `README.md`
- `app/page.tsx`: lint fixes and a sign-in link, with no behaviour change to the demo
- `app/api/verify/route.ts`, `app/api/extract/route.ts`: sign-in requirement and body caps
- `lib/github.ts`: lint fix only

**Moved:** `supabase/schema.sql` → `docs/archive/schema-draft-v1.sql`

**Untouched:** the engine (`lib/verify.ts`, `scoring.ts`, `rubrics.ts`, `sample.ts`, `ai.ts`, `skills.ts`, `profile.ts`, `resume.ts`), the demo components, and all earlier tests.

## 8. Your actions before Phase 2

1. ~~Git~~ Done: pushed to `atifmain1234-afk/ATS-2.0`, branch `main` only.
2. ~~Supabase project~~ Done: `ats-2-0` (Mumbai), migration applied, hosted checks pass.
3. **Supabase dashboard → Authentication:** set the Site URL and redirect URLs (section 5). Turn off "Confirm email" for the demo, or change the email template.
4. **Deploy on Vercel** with `NEXT_PUBLIC_SUPABASE_URL=https://mntjexxluididyuemoiv.supabase.co` and the project's publishable key. Then run sign-up → create organization → invite → accept on the live URL.

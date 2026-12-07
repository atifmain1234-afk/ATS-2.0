# Phase 1 verification and acceptance audit

Date: 2026-12-08. Scope: authentication, organizations, invitations, roles, tenant isolation (Phase 1 only).
Production: https://ats-2-0.vercel.app, from `atifmain1234-afk/ATS-2.0` `main`. Database: Supabase project `mntjexxluididyuemoiv`.

## Defects found and fixed

| # | Severity | Finding | Fix |
|---|---|---|---|
| 1 | High | With "Confirm email" off, Supabase auto-confirms every sign-up, so anyone could register an invitee's address and claim an email-restricted invitation. | `accept_invite` now requires proof of mailbox control (a confirmation email was sent *and* confirmed) for restricted invitations. Tested locally and on the hosted database with an auto-confirmed impostor account. |
| 2 | Medium | An existing member opening an invitation consumed it without effect. Observed on production: a self-addressed invitation was used up. | Existing members are sent to the organization and the invitation stays open. The app also refuses to create an invitation for your own email, for an existing member, or when an open invitation for that email already exists. |
| 3 | Medium (UX/authorization clarity) | "Your role cannot make that change." appeared when the owner pressed Save on their own row. Cause: the role selector offered the current role, and saving a no-op was reported as a permission failure. The authorization rules themselves were correct. | Sole owners are no longer offered role changes or Leave, and their row explains how to step down. Saving an unchanged role reports "No change". Denials name the actual rule. The server checks the sole-owner rule before writing; the database trigger still enforces it. |
| 4 | Low | Double-clicking Accept showed an "already used" error to the person who had just joined. | Handled by fix 2: an existing member's second accept is a no-op. |
| 5 | Low | The local migration filename did not match the version recorded on the hosted project, which would make `supabase db push` try to re-apply it. | File renamed to the hosted version (`20261207190416`). The new migration file uses its hosted version (`20261207201139`). |
| 6 | Low (build) | The three `npm warn ERESOLVE` blocks in the Vercel build: `eslint-plugin-import`, `-react` and `-jsx-a11y` (pulled in by `eslint-config-next`) declare eslint ≤ 9, but the project uses eslint 10. | npm `overrides` point those plugins at the project's eslint. Downgrading to eslint 9.39.5 was rejected because npm reports it as no longer supported. |
| 7 | Moderate–Critical (dev only) | `npm audit` flagged vitest 2.x through vite, esbuild and tinypool. Not shipped to production (`npm audit --omit=dev`: 0). | vitest 5.1.2 and vite 8.4.1, pinned. `npm audit`: 0. This also removes the esbuild install-script warning from the build. |

## Accepted or not fixable from code

- **Supabase advisor `authenticated_security_definer_function_executable` (3 RPCs):** by design. `create_organization`, `accept_invite` and `invite_preview` are the only entry points for those operations. Each checks `auth.uid()`, pins `search_path=''` and is not executable by `anon`.
- **Advisor `auth_leaked_password_protection`:** the HaveIBeenPwned check needs the Supabase Pro plan, so it was not enabled.
- **Unused-index notices:** expected on a near-empty database. The indexes back foreign keys.
- **Concurrent acceptance:** serialized by `select … for update` on the invitation row; now executed for real, see Round 2.
- **Residual risk with confirmation off:** sign-up does not prove email ownership, so unrestricted invitations are bearer links, protected only by secrecy, single use, expiry and revocation. Restore "Confirm email" before real onboarding.

## Results

- Typecheck, ESLint: clean.
- Vitest: 196 tests in 14 files, all passing. This includes 56 database tests on real Postgres (PGlite) with the actual migrations. The 4 new invitation tests fail against the previous migration and pass with the fix.
- Hosted database (`supabase/tests/hosted_isolation_check.sql`): **68/68 PASS**, rolled back. Production data was unchanged before and after (1 user, 1 organization, 1 membership, 2 invitations).
- Production build: clean, with and without Supabase configured. `npm ci`: no warnings. `npm audit`: 0.
- Local production server, signed out:
  - `/orgs`, `/orgs/<id>` and `/invite/<token>` return 307 to `/login?next=…`.
  - `POST /api/verify` and `/api/extract` return 401.
  - `next` values `//evil.com`, `https://evil.com` and `/\evil.com` are all reduced to `/orgs`.
  - Security headers are present; invite pages send `no-referrer`.
- Browser (Chrome): the demo sample batch loads, organization routes redirect, a short password is refused, and there are no page errors.

## Round 2: follow-up concerns

1. **Verification semantics.** `email_confirmed_at` alone is not proof of mailbox control: with Confirm email off Supabase sets it at sign-up and never sends mail (`confirmation_sent_at` stays null). Restricted invitations need both fields plus a current-email match. The hosted account shows exactly that pattern (confirmed, never sent, identity `email_verified: false`). Details and upstream evidence: `docs/production-auth-plan.md` section 1.
2. **Exposed invitation.** The hosted database holds 2 invitations: one Recruiter invitation already used (your self-invite) and one Recruiter invitation still open and email-restricted. No Reviewer invitation exists. Revoking the open one is a manual step for the owner.
3. **Real concurrency test.** Real Postgres 16 (throwaway, local, run as the machine's existing `postgres` user, no new users, nothing touching the hosted project), real migrations, independent `psql` sessions released together by an advisory-lock barrier. `supabase/tests/concurrency/`.
   - 8 users race one unrestricted invitation, 25 rounds: exactly one succeeds, 7 get the generic refusal, exactly one membership, `used_by` matches the winner. 25/25.
   - The same user submits twice from two connections, 25 rounds: both succeed, one membership. 25/25.
   - Two owners demote each other simultaneously and two owners leave simultaneously, 25 rounds each: the organization never reaches zero owners. 50/50.
   - Accept races revoke, 25 rounds: membership exists exactly when accept reported success, and the invitation is gone. 25/25.
   - Controls: removing `for update` from `accept_invite` produced double redemptions (2 to 5 winners) in 6 of 12 rounds; removing the organization row lock from the last-owner trigger left an organization with zero owners in 7 of 20 rounds. The harness therefore detects races, and the shipped code passes.
4. **Manual restricted-invite test, corrected.** The duplicate-member rule means you cannot invite someone who already belongs to the organization. Run in this order:
   1. While user B is **not yet a member**, create an invitation restricted to B's email. As B (sign up first), open it: B should be told a verified email is required and no Accept button is offered. Revoke it.
   2. Create an **unrestricted** Reviewer invitation and accept it as B. B joins as Reviewer.
   3. Now try to invite B's email again as owner: it must be refused because B is already a member.
   4. B creates their own organization; open its URL as the first user: "not found".
5. **Password policy.** The database cannot enforce one (it only sees hashes). Auth's *Minimum password length* governs all paths and the form enforces 8 to 72. Dashboard value not readable from here; it is confirmed manually.
6. **SMTP and verification plan.** `docs/production-auth-plan.md`.
7. **Legacy auto-confirmed accounts.** They stay permanently unverified for restricted invitations after Confirm email is re-enabled; cleanup query and procedure in the plan, section 2.
8. **Unrestricted links.** New database tests cover single use, revocation (admin yes, viewer no), expiry to the second, the 30-day cap, no owner role, the token stored nowhere, and malformed tokens.

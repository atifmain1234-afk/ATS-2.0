# Project state

_Updated: 2026-12-08 (start of Milestone 2)_

**Current milestone:** 2 — Core Recruitment Engine (Phases 2–4), approved, in progress.

## Milestone 1 (Foundation) — complete

Auth (email + password), organizations (Corporate/Campus), five roles, invitations, RLS tenant isolation,
security headers, public demo. Manual acceptance tests passed (user, 2026-12-08). Details: `docs/phase1-audit.md`.

Verified (do not re-audit unless changed): invitation security incl. real concurrency; role matrix
app↔DB parity; hosted isolation check 68/68; signed-out route protection; open-redirect handling.

## Known blockers / open items

- One email-restricted Recruiter invitation from before the hardening is still open on production
  (unusable while Confirm email is off). Owner should click **Revoke**.
- Production auth hardening (Confirm email, SMTP, min password 8) pending — `docs/production-auth-plan.md`.
  No real candidate data until done.

## Deployment

Vercel `ats-2-0`, production https://ats-2-0.vercel.app, builds from `main`. Supabase `mntjexxluididyuemoiv`.

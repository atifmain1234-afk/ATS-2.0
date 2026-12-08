Evidence-first recruitment and talent assessment for companies and educational institutions.

- Live app: https://ats-2-0.vercel.app (public demo at /demo, synthetic data, no account needed)
- Tag `v2.0.0` on `main`

## What's in this release

- **Automatic processing.** Uploading resumes starts reading, repository checks, scoring and reading notes automatically, with persisted progress, retries and partial completion when GitHub or Gemini are unavailable.
- **Automatic leaderboard and comparison.** Competition-ranked leaderboard, a performance chart (overall and like-for-like) and a criterion-by-criterion comparison. Candidates under 50% evidence coverage are listed separately, never ranked.
- **Stricter evidence rules.** Claim-specific checks; imports, dependencies, documentation and file names never count as implementation; third-party and tutorial repositories never credited; no readable source files means "Unable to Verify".
- **Fairer scoring.** Missing information is excluded rather than scored zero, there is no cross-criterion contamination, and results with criteria still waiting for a reviewer are marked provisional.
- **Reliable email links.** Confirmation and password-reset links work across devices and resist mail scanners; resend confirmation and forgot-password flows.
- **New interface.** Light, accessible design with a workspace sidebar, a vacancy dashboard, a tabbed candidate profile and a landing page.

## Verification

333 automated tests (real database migrations), type check, lint, production build with and without Supabase variables, 0 production dependency vulnerabilities, live credential diagnostics on the production deployment.

## Known limitations

Processing runs within each request (up to 300 s) and resumes when staff open the workspace; there is no scheduled worker. Public GitHub repositories only; no OCR. Supabase email templates, SMTP and leaked-password protection must be configured before real candidate data is used.

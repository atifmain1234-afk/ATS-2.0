---
name: ats-ship
description: Release ATS 2.0 — verify, update project state, commit and push to main, and confirm the Vercel deployment.
disable-model-invocation: true
argument-hint: "[short release summary]"
---

1. `/ats-test full` must be green. Do not ship on red.
2. Repository guards:
   ```bash
   git branch -a                      # only main / origin/main
   git status --short                 # no .env*, settings.local.json, *.pdf with real data
   git ls-files | xargs du -ch 2>/dev/null | tail -1   # well under 10 MB
   git grep -nE "sb_secret_|service_role|eyJhbGciOiJIUzI1NiIs" -- ':!*.md' || true   # must be empty
   ```
3. Update `docs/PROJECT_STATE.md` (milestone, completed, pending, blockers, verified tests with counts,
   deployment) and README sections that changed. Append decisions to `docs/DECISIONS.md`.
4. If migrations changed: apply with Supabase `apply_migration`, check `list_migrations` versions match
   the filenames, run `get_advisors` (security).
5. Commit on `main` with a descriptive message and the session's attribution trailer; `git push origin main`.
   Never force-push, never create other branches.
6. Vercel: `list_deployments` for project `ats-2-0` → wait for READY → `get_deployment` / build events
   for warnings → fetch `https://ats-2-0.vercel.app/` and one protected route (expect redirect to login).
7. Report: features, tests (exact counts), security notes, deployment id and state, remaining blockers,
   manual tests the user must run.

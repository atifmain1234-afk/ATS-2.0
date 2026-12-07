---
name: ats-context
description: Recover ATS 2.0 project context cheaply at the start of a session or after compaction. Use before any ATS 2.0 task when you do not already know the current milestone and state.
---

Load the minimum context, in this order, and stop as soon as the task is clear:

1. `docs/PROJECT_STATE.md` — milestone, done/pending, blockers, last verified tests, deployment.
2. `git log --oneline -5` and `git status --short`.
3. Only if the task touches them: `docs/ARCHITECTURE.md` (data model, flows), `docs/DECISIONS.md`
   (why things are the way they are), `docs/ROADMAP.md` (scope of the current milestone).
4. For code, locate symbols with Grep/LSP (`rg -n "export (async )?function name"`) and read only
   the relevant ranges. Do not read whole directories, lockfiles, `docs/phase*-audit.md` or migrations
   you are not changing.

Never re-run audits listed as verified in PROJECT_STATE unless the component changed.
Summarise what you loaded in at most five lines, then continue with the task.

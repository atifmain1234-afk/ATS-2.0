---
name: ats-build
description: Implement an approved ATS 2.0 milestone continuously, phase by phase, without stopping for routine decisions.
disable-model-invocation: true
argument-hint: "[milestone number or scope]"
---

Implement $ARGUMENTS end to end.

1. Run `/ats-context`. Read the milestone scope in `docs/ROADMAP.md`. Do not re-plan what is decided
   in `docs/DECISIONS.md`.
2. Write a short task list (one task per deliverable, dependency order: schema → engine → server
   actions → UI → tests). No long planning document.
3. For each task:
   - Reuse existing `lib/` code first; extend rather than rewrite.
   - Schema work: follow `/ats-db`.
   - Every mutation: `authorize(orgId, action)` + zod validation + RLS. Errors through `toUserError`.
   - Keep the public demo (`/`) working with no env vars.
   - Run the focused tests for the area you changed (`npx vitest run tests/<area>`), fix, move on.
4. Decide routine choices yourself; append one line per meaningful decision to `docs/DECISIONS.md`.
   Stop only for credentials, external configuration, destructive operations, paid services or a
   major product decision.
5. Anything that depends on a later milestone is shown as "pending integration", never simulated.
6. At milestone end run `/ats-test full` then `/ats-ship`.

Progress updates: one or two lines when a phase finishes or something changes the plan.

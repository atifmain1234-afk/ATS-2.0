---
name: ats-test
description: Run ATS 2.0 tests efficiently — focused tests during development, or the consolidated regression suite at milestone end.
argument-hint: "[area | full]"
---

**Focused (default, during development)** — `$ARGUMENTS` names an area or file:

```bash
npx vitest run tests/$ARGUMENTS --reporter=dot 2>&1 | tail -15
```

Only on failure, re-run the single failing file without `--reporter=dot` and read the first error.

**Full (`full`, milestone end only)** — run in this order and stop at the first failure:

```bash
npm run typecheck 2>&1 | tail -5
npm run lint 2>&1 | tail -5
npx vitest run --reporter=dot 2>&1 | tail -8
npm run build 2>&1 | tail -15                               # with Supabase env (if present)
env -u NEXT_PUBLIC_SUPABASE_URL -u NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY npm run build 2>&1 | tail -5  # demo-only
npm audit --omit=dev 2>&1 | tail -3
```

Then, when the schema changed: concurrency scenarios (`supabase/tests/concurrency/README.md`) and the
hosted isolation script (`supabase/tests/hosted_isolation_check.sql`, rolls itself back).

Report exact counts (passed/failed/skipped). Never claim a pass you did not observe.

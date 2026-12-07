# Concurrency tests (real Postgres, independent connections)

PGlite is single-connection, so it cannot prove concurrency. These scripts run the real migrations on a
throwaway local Postgres and release many separate `psql` sessions at the same instant with an
advisory-lock barrier. Nothing touches the hosted project.

```bash
# as any non-root OS user able to run Postgres (initdb refuses root):
initdb -D /tmp/pgconc/data -A trust -U postgres
pg_ctl -D /tmp/pgconc/data -o "-c listen_addresses=127.0.0.1 -p 54329 -c unix_socket_directories=/tmp/pgconc" -w start
psql -h 127.0.0.1 -p 54329 -U postgres -c "create database ats"
psql -h 127.0.0.1 -p 54329 -U postgres -d ats -f supabase/tests/concurrency/stubs.sql
for f in supabase/migrations/*.sql; do psql -h 127.0.0.1 -p 54329 -U postgres -d ats -f "$f"; done
ROUNDS=25 supabase/tests/concurrency/runA.sh     # 8 users race one invite: exactly 1 wins
ROUNDS=25 supabase/tests/concurrency/runBCD.sh   # same-user double submit, owners demote/leave together, accept vs revoke
```

Control: delete `for update` from `accept_invite` (or from `guard_last_owner`) and the scripts report
anomalies, so a clean run means something. Last recorded result is in `docs/phase1-audit.md`.

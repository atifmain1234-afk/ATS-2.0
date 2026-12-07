#!/usr/bin/env bash
# Real concurrency harness: N independent psql sessions (separate backend processes) released together by an advisory-lock barrier.
set -u
PSQL="psql -h 127.0.0.1 -p 54329 -U postgres -d ats -X -q -A -t"
BARRIER=777
# usage: race <outdir> <sql-for-worker-1> <sql-for-worker-2> ...   (each worker SQL runs after the barrier opens, as role authenticated)
race() {
  local out=$1; shift; rm -rf "$out"; mkdir -p "$out"
  $PSQL -c "select pg_advisory_lock($BARRIER)" -c "select pg_sleep(1.5)" -c "select pg_advisory_unlock($BARRIER)" >/dev/null &   # holder: keeps the barrier shut for 1.5s while workers queue up
  local holder=$!; sleep 0.4
  local i=0 pids=()
  for sql in "$@"; do
    i=$((i+1))
    ( $PSQL -c "select pg_advisory_lock_shared($BARRIER)" -c "select pg_advisory_unlock_shared($BARRIER)" >/dev/null
      echo "$sql" | $PSQL -v ON_ERROR_STOP=0 > "$out/w$i.out" 2>&1 ) &
    pids+=($!)
  done
  wait $holder; wait "${pids[@]}"
}
as_user() { # uid sql
  echo "set role authenticated; select set_config('request.jwt.claims','{\"sub\":\"$1\",\"role\":\"authenticated\"}',false); $2"
}

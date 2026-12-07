#!/usr/bin/env bash
source "$(dirname "$0")/race.sh"
ROUNDS=${ROUNDS:-25}; N=8
# fixed ids
$PSQL -v ON_ERROR_STOP=1 <<SQL
truncate public.organizations cascade; delete from auth.users;
insert into auth.users select ('00000000-0000-0000-0000-0000000000'||lpad(g::text,2,'0'))::uuid, 'u'||g||'@t.test', now(), now() from generate_series(1,12) g;
insert into public.organizations(id,name,template,created_by) values ('11111111-1111-1111-1111-111111111111','race-org','corporate','00000000-0000-0000-0000-000000000009');
insert into public.organization_members(organization_id,user_id,role,email) values
 ('11111111-1111-1111-1111-111111111111','00000000-0000-0000-0000-000000000009','owner','u9@t.test'),
 ('11111111-1111-1111-1111-111111111111','00000000-0000-0000-0000-000000000010','owner','u10@t.test');
SQL
uid(){ printf '00000000-0000-0000-0000-0000000000%02d' $1; }
okA=0; bad=0
for r in $(seq 1 $ROUNDS); do
  TOK=$(head -c 40 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 48)
  $PSQL -c "insert into public.organization_invites(organization_id,role,token_hash,created_by,expires_at) values ('11111111-1111-1111-1111-111111111111','reviewer',encode(sha256(convert_to('$TOK','UTF8')),'hex'),'$(uid 9)',now()+interval '1 day')"
  $PSQL -c "delete from public.organization_members where role='reviewer'"
  args=(); for i in $(seq 1 $N); do args+=("$(as_user $(uid $i) "select 'ACCEPTED '||public.accept_invite('$TOK');")"); done
  race ${TMPDIR:-/tmp}/ats-conc-outA "${args[@]}"
  succ=$(cat ${TMPDIR:-/tmp}/ats-conc-outA/*.out | grep -c '^ACCEPTED')
  fail=$(cat ${TMPDIR:-/tmp}/ats-conc-outA/*.out | grep -c 'invalid, expired or already used')
  mem=$($PSQL -c "select count(*) from public.organization_members where role='reviewer'")
  usedby=$($PSQL -c "select count(*) from public.organization_invites where token_hash=encode(sha256(convert_to('$TOK','UTF8')),'hex') and used_at is not null and used_by in (select user_id from public.organization_members where role='reviewer')")
  if [ "$succ" = 1 ] && [ "$fail" = $((N-1)) ] && [ "$mem" = 1 ] && [ "$usedby" = 1 ]; then okA=$((okA+1)); else bad=$((bad+1)); echo "ROUND $r ANOMALY succ=$succ fail=$fail members=$mem used_by_match=$usedby"; cat ${TMPDIR:-/tmp}/ats-conc-outA/*.out | sort | uniq -c | head; fi
done
echo "SCENARIO A (8 users race 1 unrestricted invite): rounds=$ROUNDS clean=$okA anomalies=$bad"

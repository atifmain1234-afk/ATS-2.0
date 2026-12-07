#!/usr/bin/env bash
source "$(dirname "$0")/race.sh"
ORG=11111111-1111-1111-1111-111111111111
uid(){ printf '00000000-0000-0000-0000-0000000000%02d' $1; }
reset(){ $PSQL -v ON_ERROR_STOP=1 -c "set session_replication_role=replica" -c "delete from public.organization_invites" -c "delete from public.organization_members where organization_id='$ORG'" -c "insert into public.organization_members(organization_id,user_id,role,email) values ('$ORG','$(uid 9)','owner','u9@t.test'),('$ORG','$(uid 10)','owner','u10@t.test')" >/dev/null; }
tok(){ head -c 40 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 48; }
mkinv(){ $PSQL -c "insert into public.organization_invites(organization_id,role,token_hash,created_by,expires_at) values ('$ORG','$2','$(printf %s "$1" | sha256sum | cut -d' ' -f1)','$(uid 9)',now()+interval '1 day')"; }
R=${ROUNDS:-25}

# B: the SAME user double-submits one invite from two connections (double click / two tabs)
ok=0; for r in $(seq 1 $R); do reset; T=$(tok); mkinv $T viewer
  race ${TMPDIR:-/tmp}/ats-conc-outB "$(as_user $(uid 1) "select 'ACCEPTED '||public.accept_invite('$T');")" "$(as_user $(uid 1) "select 'ACCEPTED '||public.accept_invite('$T');")"
  s=$(cat ${TMPDIR:-/tmp}/ats-conc-outB/*.out | grep -c '^ACCEPTED'); m=$($PSQL -c "select count(*) from public.organization_members where user_id='$(uid 1)' and organization_id='$ORG' and role='viewer'")
  [ "$s" = 2 ] && [ "$m" = 1 ] && ok=$((ok+1)) || { echo "B anomaly round $r s=$s m=$m"; cat ${TMPDIR:-/tmp}/ats-conc-outB/*.out; }
done; echo "SCENARIO B (same user, 2 connections): rounds=$R clean=$ok"

# C1: two owners demote EACH OTHER at the same instant -> organization must keep >=1 owner
ok=0; for r in $(seq 1 $R); do reset
  race ${TMPDIR:-/tmp}/ats-conc-outC "$(as_user $(uid 9) "update public.organization_members set role='admin' where organization_id='$ORG' and user_id='$(uid 10)'; ")" "$(as_user $(uid 10) "update public.organization_members set role='admin' where organization_id='$ORG' and user_id='$(uid 9)';")"
  o=$($PSQL -c "select count(*) from public.organization_members where organization_id='$ORG' and role='owner'")
  [ "$o" -ge 1 ] && ok=$((ok+1)) || echo "C1 ANOMALY round $r: owners=$o"
done; echo "SCENARIO C1 (owners demote each other): rounds=$R owners_never_zero=$ok"

# C2: both owners leave at the same instant
ok=0; for r in $(seq 1 $R); do reset
  race ${TMPDIR:-/tmp}/ats-conc-outC "$(as_user $(uid 9) "delete from public.organization_members where organization_id='$ORG' and user_id='$(uid 9)';")" "$(as_user $(uid 10) "delete from public.organization_members where organization_id='$ORG' and user_id='$(uid 10)';")"
  o=$($PSQL -c "select count(*) from public.organization_members where organization_id='$ORG' and role='owner'")
  [ "$o" -ge 1 ] && ok=$((ok+1)) || echo "C2 ANOMALY round $r: owners=$o"
done; echo "SCENARIO C2 (both owners leave): rounds=$R owners_never_zero=$ok"

# D: accept races revoke. Either order is legitimate; the state must be consistent (a member exists iff accept reported success).
ok=0; for r in $(seq 1 $R); do reset; T=$(tok); mkinv $T viewer
  race ${TMPDIR:-/tmp}/ats-conc-outD "$(as_user $(uid 2) "select 'ACCEPTED '||public.accept_invite('$T');")" "$(as_user $(uid 9) "delete from public.organization_invites where organization_id='$ORG';")"
  s=$(cat ${TMPDIR:-/tmp}/ats-conc-outD/w1.out | grep -c '^ACCEPTED'); m=$($PSQL -c "select count(*) from public.organization_members where user_id='$(uid 2)' and organization_id='$ORG'"); left=$($PSQL -c "select count(*) from public.organization_invites")
  [ "$s" = "$m" ] && [ "$left" = 0 ] && ok=$((ok+1)) || echo "D anomaly round $r s=$s m=$m left=$left"
done; echo "SCENARIO D (accept vs revoke): rounds=$R consistent=$ok"

-- Evaluation integrity: computed scores can only be written through a signed, validated database function.
--
-- * Clients (including staff calling the API directly) can no longer INSERT into evaluations.
-- * public.record_evaluation accepts a payload only if it carries a valid HMAC-SHA256 signature made with a
--   key held by the database (private.app_secrets) and the application server (EVALUATION_SIGNING_KEY).
--   Staff never see the key, so they cannot forge or alter a computed result.
-- * Even with a valid signature the database re-checks the result: criteria must mirror the rubric version,
--   human-assessed criteria must equal the latest reviewer score (or be pending), points stay within their
--   maximum, totals are recomputed, only the vacancy's current rubric version is accepted, the payload is
--   bound to the calling user, expires after 10 minutes and cannot be replayed (nonce).
-- * Provenance is forced: created_by = caller, signed = true, inputs_hash and nonce stored.
-- Human assessments and hiring decisions stay directly writable by their roles (they are human input).

-- ---------------------------------------------------------------- secrets (never exposed through the API)

create table private.app_secrets (
  name       text primary key,
  value      text not null check (char_length(value) >= 32),
  created_at timestamptz not null default now()
);
alter table private.app_secrets enable row level security; -- no policies: only definer functions read it
revoke all on private.app_secrets from public, anon, authenticated;

-- 244 random bits, generated in the database at apply time; the value is never in the repository.
insert into private.app_secrets (name, value)
values ('evaluation_signing_key', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''))
on conflict (name) do nothing;

-- HMAC-SHA256 (RFC 2104) with the built-in sha256(), so no extension is required.
create function private.hmac_sha256(p_key bytea, p_msg bytea)
returns bytea
language plpgsql
immutable
set search_path = ''
as $$
declare
  k bytea := p_key;
  ipad bytea;
  opad bytea;
begin
  if length(k) > 64 then k := sha256(k); end if;
  k := k || decode(repeat('00', 64 - length(k)), 'hex');
  ipad := k; opad := k;
  for i in 0..63 loop
    ipad := set_byte(ipad, i, get_byte(k, i) # 54);
    opad := set_byte(opad, i, get_byte(k, i) # 92);
  end loop;
  return sha256(opad || sha256(ipad || p_msg));
end;
$$;
revoke all on function private.hmac_sha256(bytea, bytea) from public, anon, authenticated;

-- Extension point for criteria that depend on stored evidence (replaced when forensic reports exist).
create function private.criterion_evidence_ok(p_app uuid, p_criterion jsonb)
returns boolean
language sql
stable
set search_path = ''
as $$
  -- Until repository verification is persisted, project evidence can never be "scored".
  select not (p_criterion ->> 'id' = 'project_evidence' and p_criterion ->> 'status' = 'scored');
$$;
revoke all on function private.criterion_evidence_ok(uuid, jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------- evaluations: provenance columns, no direct writes

alter table public.evaluations add column signed boolean not null default false;
alter table public.evaluations add column inputs_hash text check (inputs_hash is null or inputs_hash ~ '^[0-9a-f]{64}$');
alter table public.evaluations add column nonce uuid unique;

drop policy evaluations_insert on public.evaluations;
revoke insert on public.evaluations from authenticated;

create function public.record_evaluation(p_payload text, p_signature text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid    uuid := (select auth.uid());
  v_key    text;
  j        jsonb;
  v_res    jsonb;
  v_app    record;
  v_rubric jsonb;
  v_curr   uuid;
  v_rv     uuid;
  v_item   jsonb;
  v_c      jsonb;
  v_pts    numeric;
  v_hpts   numeric;
  v_sum    numeric := 0;
  v_assess int := 0;
  v_norm   numeric;
  v_issued timestamptz;
  v_id     uuid;
  n        int;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  select s.value into v_key from private.app_secrets s where s.name = 'evaluation_signing_key';
  if v_key is null then
    raise exception 'Evaluation signing is not configured' using errcode = 'P0001';
  end if;
  if p_payload is null or char_length(p_payload) > 400000 or p_signature is null or p_signature !~ '^[0-9a-f]{64}$'
     or encode(private.hmac_sha256(convert_to(v_key, 'UTF8'), convert_to(p_payload, 'UTF8')), 'hex') <> p_signature then
    raise exception 'The evaluation signature is invalid' using errcode = '42501';
  end if;

  j := p_payload::jsonb;
  v_res := j -> 'result';
  if j ->> 'v' is distinct from '1' or j ->> 'kind' is distinct from 'evaluation' or jsonb_typeof(v_res) <> 'object' then
    raise exception 'Unsupported evaluation payload' using errcode = 'P0001';
  end if;
  if (j ->> 'actor')::uuid is distinct from v_uid then
    raise exception 'The evaluation was signed for another user' using errcode = '42501';
  end if;
  v_issued := to_timestamp((j ->> 'issued_at')::bigint / 1000.0);
  if v_issued < now() - interval '10 minutes' or v_issued > now() + interval '1 minute' then
    raise exception 'The evaluation payload has expired' using errcode = 'P0001';
  end if;

  select a.id, a.organization_id, a.vacancy_id into v_app from public.applications a where a.id = (j ->> 'application_id')::uuid;
  if not found then
    raise exception 'Application not found' using errcode = 'P0001';
  end if;
  if not private.has_role(v_app.organization_id, array['owner', 'admin', 'recruiter']) then
    raise exception 'permission denied for evaluations' using errcode = '42501';
  end if;
  v_rv := (j ->> 'rubric_version_id')::uuid;
  select rv.rubric, v.current_rubric_version_id into v_rubric, v_curr
  from public.rubric_versions rv join public.vacancies v on v.id = rv.vacancy_id
  where rv.id = v_rv and rv.vacancy_id = v_app.vacancy_id;
  if not found then
    raise exception 'The rubric version does not belong to this vacancy' using errcode = 'P0001';
  end if;
  if v_curr is distinct from v_rv then
    raise exception 'Only the current rubric version can be evaluated' using errcode = 'P0001';
  end if;

  -- The result must mirror the rubric, criterion by criterion.
  n := jsonb_array_length(v_rubric -> 'items');
  if jsonb_typeof(v_res -> 'criteria') <> 'array' or jsonb_array_length(v_res -> 'criteria') <> n then
    raise exception 'The evaluation does not match the rubric' using errcode = 'P0001';
  end if;
  for i in 0..n - 1 loop
    v_item := v_rubric -> 'items' -> i;
    v_c := v_res -> 'criteria' -> i;
    if v_c ->> 'id' is distinct from v_item ->> 'id' or (v_c ->> 'max')::int is distinct from (v_item ->> 'max')::int
       or v_c ->> 'assess' is distinct from v_item ->> 'assess' or (v_c ->> 'status') not in ('scored', 'not_available', 'pending') then
      raise exception 'Criterion % does not match the rubric', i + 1 using errcode = 'P0001';
    end if;
    if v_c ->> 'status' = 'scored' then
      v_pts := (v_c ->> 'points')::numeric;
      if v_pts is null or v_pts < 0 or v_pts > (v_item ->> 'max')::numeric then
        raise exception 'Points for % are out of range', v_item ->> 'id' using errcode = 'P0001';
      end if;
      v_sum := v_sum + v_pts;
      v_assess := v_assess + (v_item ->> 'max')::int;
    elsif jsonb_typeof(v_c -> 'points') is distinct from 'null' then
      raise exception 'Unscored criterion % carries points', v_item ->> 'id' using errcode = 'P0001';
    end if;
    if v_item ->> 'assess' = 'human' then
      select ca.points into v_hpts from public.criterion_assessments ca
      where ca.application_id = v_app.id and ca.rubric_version_id = v_rv and ca.criterion_id = v_item ->> 'id'
      order by ca.assessed_at desc, ca.id desc limit 1;
      if v_hpts is null and v_c ->> 'status' <> 'pending' then
        raise exception 'Criterion % has no reviewer score', v_item ->> 'id' using errcode = 'P0001';
      end if;
      if v_hpts is not null and (v_c ->> 'status' <> 'scored' or abs((v_c ->> 'points')::numeric - least((v_item ->> 'max')::numeric, round(v_hpts, 1))) > 0.05) then
        raise exception 'Criterion % must equal the latest reviewer score', v_item ->> 'id' using errcode = 'P0001';
      end if;
    elsif not private.criterion_evidence_ok(v_app.id, v_c) then
      raise exception 'Criterion % is not supported by stored evidence', v_item ->> 'id' using errcode = 'P0001';
    end if;
  end loop;

  -- Totals are recomputed here, never taken on trust.
  v_sum := round(v_sum, 1);
  v_norm := case when v_assess = 0 then null else least(100, round(v_sum / v_assess * 100, 1)) end;
  if abs((v_res ->> 'awarded')::numeric - v_sum) > 0.05 or (v_res ->> 'assessable')::int <> v_assess
     or (v_res ->> 'coverage')::int <> v_assess
     or (v_norm is null) <> (jsonb_typeof(v_res -> 'normalised') = 'null')
     or (v_norm is not null and abs((v_res ->> 'normalised')::numeric - v_norm) > 0.1) then
    raise exception 'The evaluation totals are inconsistent' using errcode = 'P0001';
  end if;

  insert into public.evaluations (organization_id, vacancy_id, application_id, rubric_version_id, engine_version, result,
                                  awarded, assessable, normalised, coverage, created_by, signed, inputs_hash, nonce)
  values (v_app.organization_id, v_app.vacancy_id, v_app.id, v_rv, left(j ->> 'engine_version', 40), v_res,
          v_sum, v_assess, v_norm, v_assess, v_uid, true, j ->> 'inputs_hash', (j ->> 'nonce')::uuid)
  returning id into v_id;
  return v_id;
end;
$$;

revoke all on function public.record_evaluation(text, text) from public, anon;
grant execute on function public.record_evaluation(text, text) to authenticated;

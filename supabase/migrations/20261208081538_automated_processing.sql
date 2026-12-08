-- Automated candidate processing (final sprint).
--
-- * processing_jobs: one persisted job per uploaded resume (and per application for re-evaluation). Jobs survive
--   page reloads and closed browsers; any authorised staff session resumes due jobs. Leases (locked_until) stop two
--   workers from processing the same job; `generation` stops a stale worker from overwriting a newer request.
-- * record_evaluation also accepts reviewers, so a reviewer's own score refreshes the deterministic evaluation at
--   once. The payload must still be signed by the server and is fully re-validated here; nothing else changes.

create table public.processing_jobs (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  vacancy_id      uuid not null,
  document_id     uuid unique,
  application_id  uuid unique,
  stage           text not null default 'queued' check (stage in ('queued', 'reading', 'verifying', 'scoring', 'notes', 'ready', 'attention', 'partial')),
  verify_state    text not null default 'pending' check (verify_state in ('pending', 'done', 'none', 'unavailable')),
  notes_state     text not null default 'pending' check (notes_state in ('pending', 'done', 'skipped', 'unavailable')),
  force           boolean not null default false,
  attempts        int not null default 0 check (attempts between 0 and 50),
  generation      int not null default 1 check (generation >= 1),
  next_run_at     timestamptz not null default now(),
  locked_until    timestamptz,
  message         text check (message is null or char_length(message) <= 500),
  created_by      uuid default auth.uid() references auth.users (id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  check (document_id is not null or application_id is not null),
  foreign key (vacancy_id, organization_id) references public.vacancies (id, organization_id) on delete cascade,
  foreign key (document_id, organization_id) references public.candidate_documents (id, organization_id) on delete cascade,
  foreign key (application_id, organization_id) references public.applications (id, organization_id) on delete cascade
);
create index processing_jobs_due_idx on public.processing_jobs (organization_id, vacancy_id, next_run_at) where stage not in ('ready', 'attention', 'partial');
create index processing_jobs_vacancy_idx on public.processing_jobs (vacancy_id, organization_id);
create index processing_jobs_by_idx on public.processing_jobs (created_by);
create trigger processing_jobs_touch before update on public.processing_jobs for each row execute function private.touch_updated_at();

alter table public.processing_jobs enable row level security;
revoke all on public.processing_jobs from public, anon, authenticated;
grant select, insert, update on public.processing_jobs to authenticated;

-- Every member sees processing progress; only staff who can upload resumes create or advance jobs.
create policy processing_jobs_select on public.processing_jobs for select to authenticated
  using ((select private.member_role(organization_id)) is not null);
create policy processing_jobs_insert on public.processing_jobs for insert to authenticated
  with check ((select private.has_role(organization_id, array['owner', 'admin', 'recruiter'])));
create policy processing_jobs_update on public.processing_jobs for update to authenticated
  using ((select private.has_role(organization_id, array['owner', 'admin', 'recruiter'])))
  with check ((select private.has_role(organization_id, array['owner', 'admin', 'recruiter'])));

-- ---------------------------------------------------------------- reviewers refresh evaluations after scoring

create or replace function public.record_evaluation(p_payload text, p_signature text)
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
  if not private.has_role(v_app.organization_id, array['owner', 'admin', 'recruiter', 'reviewer']) then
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

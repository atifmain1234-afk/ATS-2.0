-- Milestone 3: persistent GitHub forensic reports, AI insights with a daily quota, audit history,
-- secure deletion and export logging. Computed records (forensic reports, AI insights) are written only
-- through signed functions, like evaluations.

-- ---------------------------------------------------------------- shared signed-payload check

create function private.verified_payload(p_payload text, p_signature text, p_kind text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_key text;
  j jsonb;
  v_issued timestamptz;
begin
  if (select auth.uid()) is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  select s.value into v_key from private.app_secrets s where s.name = 'evaluation_signing_key';
  if v_key is null then
    raise exception 'Signing is not configured' using errcode = 'P0001';
  end if;
  if p_payload is null or char_length(p_payload) > 600000 or p_signature is null or p_signature !~ '^[0-9a-f]{64}$'
     or encode(private.hmac_sha256(convert_to(v_key, 'UTF8'), convert_to(p_payload, 'UTF8')), 'hex') <> p_signature then
    raise exception 'The signature is invalid' using errcode = '42501';
  end if;
  j := p_payload::jsonb;
  if j ->> 'v' is distinct from '1' or j ->> 'kind' is distinct from p_kind then
    raise exception 'Unsupported payload' using errcode = 'P0001';
  end if;
  if (j ->> 'actor')::uuid is distinct from (select auth.uid()) then
    raise exception 'The payload was signed for another user' using errcode = '42501';
  end if;
  v_issued := to_timestamp((j ->> 'issued_at')::bigint / 1000.0);
  if v_issued < now() - interval '10 minutes' or v_issued > now() + interval '1 minute' then
    raise exception 'The payload has expired' using errcode = 'P0001';
  end if;
  return j;
end;
$$;
revoke all on function private.verified_payload(text, text, text) from public, anon, authenticated;

-- ---------------------------------------------------------------- forensic reports (Phase 5)

create table public.repository_verifications (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete cascade,
  candidate_id     uuid not null,
  repo_url         text not null check (repo_url ~ '^https://github\.com/[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9._-]{1,100}$'),
  status           text not null check (status in ('completed', 'unavailable', 'failed')),
  commit_sha       text check (commit_sha is null or commit_sha ~ '^[0-9a-f]{40}$'),
  findings         jsonb not null default '[]' check (jsonb_typeof(findings) = 'array' and pg_column_size(findings) < 200000),
  evidenced_skills text[] not null default '{}' check (cardinality(evidenced_skills) <= 40),
  context          jsonb not null default '{}' check (jsonb_typeof(context) = 'object' and pg_column_size(context) < 20000),
  questions        jsonb not null default '[]' check (jsonb_typeof(questions) = 'array' and pg_column_size(questions) < 20000),
  error            text check (error is null or char_length(error) <= 300),
  engine_version   text not null check (char_length(engine_version) between 1 and 40),
  nonce            uuid not null unique,
  created_by       uuid default auth.uid() references auth.users (id) on delete set null,
  created_at       timestamptz not null default now(),
  check (status <> 'completed' or commit_sha is not null),
  foreign key (candidate_id, organization_id) references public.candidates (id, organization_id) on delete cascade
);
create index repository_verifications_candidate_idx on public.repository_verifications (candidate_id, repo_url, created_at desc);
create index repository_verifications_org_idx on public.repository_verifications (organization_id);
create index repository_verifications_by_idx on public.repository_verifications (created_by);

-- Every finding has a valid status; Supported and Partially Supported must cite at least one file.
create function private.findings_valid(f jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select jsonb_typeof(f) = 'array' and jsonb_array_length(f) <= 20 and not exists (
    select 1 from jsonb_array_elements(f) x
    where coalesce(x ->> 'status', '') not in ('Supported', 'Partially Supported', 'Not Found', 'Contradicted', 'Unable to Verify')
       or coalesce(char_length(x ->> 'claim'), 0) not between 1 and 400
       or (x ->> 'status' in ('Supported', 'Partially Supported') and coalesce(jsonb_array_length(x -> 'files'), 0) = 0)
  );
$$;
revoke all on function private.findings_valid(jsonb) from public, anon, authenticated;

create function public.record_verification(p_payload text, p_signature text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  j jsonb := private.verified_payload(p_payload, p_signature, 'verification');
  v_org uuid;
  v_id uuid;
begin
  select c.organization_id into v_org from public.candidates c where c.id = (j ->> 'candidate_id')::uuid;
  if not found then
    raise exception 'Candidate not found' using errcode = 'P0001';
  end if;
  if not private.has_role(v_org, array['owner', 'admin', 'recruiter']) then
    raise exception 'permission denied for repository verification' using errcode = '42501';
  end if;
  if not private.findings_valid(j -> 'findings') then
    raise exception 'The forensic findings are not valid' using errcode = 'P0001';
  end if;
  insert into public.repository_verifications (organization_id, candidate_id, repo_url, status, commit_sha, findings, evidenced_skills,
                                               context, questions, error, engine_version, nonce, created_by)
  values (v_org, (j ->> 'candidate_id')::uuid, j ->> 'repo_url', j ->> 'status', j ->> 'commit_sha', coalesce(j -> 'findings', '[]'),
          coalesce((select array_agg(x) from jsonb_array_elements_text(j -> 'evidenced_skills') x), '{}'),
          coalesce(j -> 'context', '{}'), coalesce(j -> 'questions', '[]'), left(j ->> 'error', 300), left(j ->> 'engine_version', 40),
          (j ->> 'nonce')::uuid, (select auth.uid()))
  returning id into v_id;
  return v_id;
end;
$$;

-- Project evidence may be scored only when a completed forensic report exists for the candidate.
create or replace function private.criterion_evidence_ok(p_app uuid, p_criterion jsonb)
returns boolean
language sql
stable
set search_path = ''
as $$
  select p_criterion ->> 'id' <> 'project_evidence' or p_criterion ->> 'status' <> 'scored' or exists (
    select 1 from public.applications a join public.repository_verifications v on v.candidate_id = a.candidate_id
    where a.id = p_app and v.status = 'completed');
$$;

-- ---------------------------------------------------------------- AI insights and quota (Phase 6)

create table public.ai_insights (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  application_id  uuid not null,
  kind            text not null check (kind in ('assessment', 'requirement_mapping', 'interview_questions')),
  model           text not null check (char_length(model) between 1 and 80),
  output          jsonb not null check (jsonb_typeof(output) = 'object' and pg_column_size(output) < 60000),
  validation      jsonb not null default '{}' check (jsonb_typeof(validation) = 'object'),
  nonce           uuid not null unique,
  created_by      uuid default auth.uid() references auth.users (id) on delete set null,
  created_at      timestamptz not null default now(),
  foreign key (application_id, organization_id) references public.applications (id, organization_id) on delete cascade
);
create index ai_insights_app_idx on public.ai_insights (application_id, kind, created_at desc);
create index ai_insights_org_idx on public.ai_insights (organization_id);
create index ai_insights_by_idx on public.ai_insights (created_by);

create function public.record_ai_insight(p_payload text, p_signature text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  j jsonb := private.verified_payload(p_payload, p_signature, 'ai_insight');
  v_org uuid;
  v_id uuid;
begin
  select a.organization_id into v_org from public.applications a where a.id = (j ->> 'application_id')::uuid;
  if not found then
    raise exception 'Application not found' using errcode = 'P0001';
  end if;
  if not private.has_role(v_org, array['owner', 'admin', 'recruiter']) then
    raise exception 'permission denied for AI insights' using errcode = '42501';
  end if;
  insert into public.ai_insights (organization_id, application_id, kind, model, output, validation, nonce, created_by)
  values (v_org, (j ->> 'application_id')::uuid, j ->> 'insight_kind', left(j ->> 'model', 80), j -> 'output', coalesce(j -> 'validation', '{}'),
          (j ->> 'nonce')::uuid, (select auth.uid()))
  returning id into v_id;
  return v_id;
end;
$$;

create table private.ai_usage (
  day             date not null,
  organization_id uuid not null references public.organizations (id) on delete cascade,
  calls           int not null default 0,
  primary key (day, organization_id)
);
alter table private.ai_usage enable row level security;
revoke all on private.ai_usage from public, anon, authenticated;

create table private.ai_usage_global (
  day   date primary key,
  calls int not null default 0
);
alter table private.ai_usage_global enable row level security;
revoke all on private.ai_usage_global from public, anon, authenticated;

-- One AI call from the daily allowances: 200 per organization AND 500 across the whole deployment,
-- shared by every server instance. Both counters move together or not at all.
create function public.take_ai_quota(p_org uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_calls int;
  v_org_cap constant int := 200;
  v_global_cap constant int := 500;
begin
  if not private.has_role(p_org, array['owner', 'admin', 'recruiter']) then
    raise exception 'permission denied for AI usage' using errcode = '42501';
  end if;
  insert into private.ai_usage_global (day, calls) values (current_date, 1)
  on conflict (day) do update set calls = private.ai_usage_global.calls + 1
  where private.ai_usage_global.calls < v_global_cap
  returning calls into v_calls;
  if v_calls is null then
    return false;
  end if;
  v_calls := null;
  insert into private.ai_usage (day, organization_id, calls) values (current_date, p_org, 1)
  on conflict (day, organization_id) do update set calls = private.ai_usage.calls + 1
  where private.ai_usage.calls < v_org_cap
  returning calls into v_calls;
  if v_calls is null then
    update private.ai_usage_global set calls = calls - 1 where day = current_date;
    return false;
  end if;
  return true;
end;
$$;

-- ---------------------------------------------------------------- audit history (Phase 7)

create table public.audit_events (
  id              bigint generated always as identity primary key,
  organization_id uuid not null,  -- no FK: events are written during cascades; removed with the organization below
  actor           uuid,
  action          text not null,
  entity          text not null,
  entity_id       uuid,
  detail          jsonb not null default '{}',
  at              timestamptz not null default now()
);
create index audit_events_org_idx on public.audit_events (organization_id, at desc);

-- Records who did what. Details carry identifiers and states, not candidate personal data.
create function private.audit_row()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  r jsonb := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
  o jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) else null end;
  v_org uuid := (r ->> 'organization_id')::uuid;
  v_detail jsonb := '{}';
  v_entity_id uuid;
begin
  if not exists (select 1 from public.organizations x where x.id = v_org) then
    return null; -- the organization itself is being deleted
  end if;
  v_entity_id := case when tg_table_name = 'organization_members' then (r ->> 'user_id')::uuid else (r ->> 'id')::uuid end;
  v_detail := case tg_table_name
    when 'vacancies' then jsonb_build_object('status', r ->> 'status')
    when 'candidates' then case when tg_op = 'UPDATE' then jsonb_build_object('changed',
      (select coalesce(jsonb_agg(k), '[]') from jsonb_object_keys(r) k where k not in ('updated_at') and r -> k is distinct from o -> k)) else '{}' end
    when 'candidate_documents' then case when tg_op = 'UPDATE' then jsonb_build_object('from', o ->> 'status', 'to', r ->> 'status') else jsonb_build_object('status', r ->> 'status') end
    when 'applications' then jsonb_build_object('vacancy_id', r ->> 'vacancy_id', 'candidate_id', r ->> 'candidate_id')
    when 'evaluations' then jsonb_build_object('application_id', r ->> 'application_id', 'rubric_version_id', r ->> 'rubric_version_id', 'normalised', r -> 'normalised', 'coverage', r -> 'coverage')
    when 'criterion_assessments' then jsonb_build_object('application_id', r ->> 'application_id', 'criterion_id', r ->> 'criterion_id', 'points', r -> 'points')
    when 'hiring_decisions' then jsonb_build_object('application_id', r ->> 'application_id', 'from', r ->> 'previous_status', 'to', r ->> 'decision')
    when 'repository_verifications' then jsonb_build_object('candidate_id', r ->> 'candidate_id', 'repo_url', r ->> 'repo_url', 'status', r ->> 'status', 'commit_sha', r ->> 'commit_sha')
    when 'ai_insights' then jsonb_build_object('application_id', r ->> 'application_id', 'kind', r ->> 'kind', 'model', r ->> 'model')
    when 'organization_members' then jsonb_build_object('role', r ->> 'role', 'from', o ->> 'role')
    when 'organization_invites' then jsonb_build_object('role', r ->> 'role', 'restricted', (r ->> 'email') is not null)
    when 'rubric_versions' then jsonb_build_object('vacancy_id', r ->> 'vacancy_id', 'version', r -> 'version')
    else '{}' end;
  -- Only meaningful document updates: status changes.
  if tg_table_name = 'candidate_documents' and tg_op = 'UPDATE' and (o ->> 'status') = (r ->> 'status') then
    return null;
  end if;
  insert into public.audit_events (organization_id, actor, action, entity, entity_id, detail)
  values (v_org, (select auth.uid()), lower(tg_op), tg_table_name, v_entity_id, v_detail);
  return null;
end;
$$;
revoke all on function private.audit_row() from public, anon, authenticated;

create trigger audit_vacancies after insert or update of status on public.vacancies for each row execute function private.audit_row();
create trigger audit_rubric_versions after insert on public.rubric_versions for each row execute function private.audit_row();
create trigger audit_candidates after insert or update or delete on public.candidates for each row execute function private.audit_row();
create trigger audit_candidate_documents after insert or update of status or delete on public.candidate_documents for each row execute function private.audit_row();
create trigger audit_applications after insert on public.applications for each row execute function private.audit_row();
create trigger audit_evaluations after insert on public.evaluations for each row execute function private.audit_row();
create trigger audit_criterion_assessments after insert on public.criterion_assessments for each row execute function private.audit_row();
create trigger audit_hiring_decisions after insert on public.hiring_decisions for each row execute function private.audit_row();
create trigger audit_repository_verifications after insert on public.repository_verifications for each row execute function private.audit_row();
create trigger audit_ai_insights after insert on public.ai_insights for each row execute function private.audit_row();
create trigger audit_organization_members after insert or update of role or delete on public.organization_members for each row execute function private.audit_row();
create trigger audit_organization_invites after insert or delete on public.organization_invites for each row execute function private.audit_row();

create function private.drop_org_audit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.audit_events where organization_id = old.id;
  return null;
end;
$$;
revoke all on function private.drop_org_audit() from public, anon, authenticated;
create trigger organizations_drop_audit after delete on public.organizations for each row execute function private.drop_org_audit();

-- Exports are reads, so they are logged explicitly.
create function public.log_export(p_org uuid, p_vacancy uuid, p_format text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.has_role(p_org, array['owner', 'admin', 'recruiter']) then
    raise exception 'permission denied for exports' using errcode = '42501';
  end if;
  if not exists (select 1 from public.vacancies v where v.id = p_vacancy and v.organization_id = p_org) or p_format not in ('csv', 'json') then
    raise exception 'Unknown export' using errcode = 'P0001';
  end if;
  insert into public.audit_events (organization_id, actor, action, entity, entity_id, detail)
  values (p_org, (select auth.uid()), 'export', 'vacancies', p_vacancy, jsonb_build_object('format', p_format));
end;
$$;

-- ---------------------------------------------------------------- privileges and policies

revoke all on public.repository_verifications, public.ai_insights, public.audit_events from public, anon, authenticated;
grant select on public.repository_verifications, public.ai_insights, public.audit_events to authenticated;
alter table public.repository_verifications enable row level security;
alter table public.ai_insights enable row level security;
alter table public.audit_events enable row level security;

create policy repository_verifications_select on public.repository_verifications for select to authenticated
  using ((select private.member_role(organization_id)) is not null);
create policy ai_insights_select on public.ai_insights for select to authenticated
  using ((select private.member_role(organization_id)) is not null);
-- audit.view: owners and admins
create policy audit_events_select on public.audit_events for select to authenticated
  using ((select private.has_role(organization_id, array['owner', 'admin'])));

-- candidates.delete: owners and admins remove candidates (cascades to applications, evaluations,
-- assessments, decisions, forensic reports and AI insights) and their resume rows and files.
grant delete on public.candidates, public.candidate_documents to authenticated;
create policy candidates_delete on public.candidates for delete to authenticated
  using ((select private.has_role(organization_id, array['owner', 'admin'])));
create policy candidate_documents_delete on public.candidate_documents for delete to authenticated
  using ((select private.has_role(organization_id, array['owner', 'admin'])));
create policy resumes_delete on storage.objects for delete to authenticated
  using (bucket_id = 'resumes' and private.has_role(private.path_org(name), array['owner', 'admin']));

revoke all on function public.record_verification(text, text), public.record_ai_insight(text, text),
  public.take_ai_quota(uuid), public.log_export(uuid, uuid, text) from public, anon;
grant execute on function public.record_verification(text, text), public.record_ai_insight(text, text),
  public.take_ai_quota(uuid), public.log_export(uuid, uuid, text) to authenticated;

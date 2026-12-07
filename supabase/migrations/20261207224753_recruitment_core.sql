-- Milestone 2 (Phases 2–4): organization-owned recruitment data.
--
-- Every table carries organization_id and is reachable only through organization membership (RLS).
-- Child rows reference their parents with composite foreign keys that include organization_id (and
-- vacancy_id where relevant), so a row can never point at another organization's data even if a
-- client supplies mismatched ids.
--
-- Permission mapping (mirrors lib/auth/permissions.ts):
--   read everything ............ any member
--   vacancies.manage ........... owner, admin, recruiter   (vacancies, rubric versions)
--   candidates.upload .......... owner, admin, recruiter   (documents, candidates, applications, corrections)
--   evaluations.run ............ owner, admin, recruiter   (evaluations)
--   assessments.write .......... owner, admin, recruiter, reviewer (human criterion scores)
--   decisions.write ............ owner, admin, recruiter, reviewer (hiring decisions)
-- History tables (rubric versions, evaluations, assessments, decisions) are append-only.

-- ---------------------------------------------------------------- validation helpers

-- Criteria the deterministic engine can score. Anything else must be human-assessed.
create function private.auto_criteria()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['technical_skills', 'specialization', 'project_evidence', 'experience', 'education', 'publications', 'teaching'];
$$;

-- A rubric snapshot: 1–12 criteria with unique ids, whole-number weights totalling exactly 100,
-- each criterion "auto" (engine-scored, known id) or "human" (scored by a reviewer), and short skill lists.
create function private.rubric_is_valid(r jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_item  jsonb;
  v_total int := 0;
  v_ids   text[] := '{}';
  v_id    text;
begin
  if jsonb_typeof(r) <> 'object' or jsonb_typeof(r -> 'items') <> 'array' then return false; end if;
  if jsonb_array_length(r -> 'items') not between 1 and 12 then return false; end if;
  if jsonb_typeof(coalesce(r -> 'required', '[]')) <> 'array' or jsonb_array_length(coalesce(r -> 'required', '[]')) > 20 then return false; end if;
  if jsonb_typeof(coalesce(r -> 'preferred', '[]')) <> 'array' or jsonb_array_length(coalesce(r -> 'preferred', '[]')) > 20 then return false; end if;
  for v_item in select * from jsonb_array_elements(r -> 'items') loop
    v_id := v_item ->> 'id';
    if v_id is null or v_id !~ '^[a-z0-9_]{1,40}$' or v_id = any (v_ids) then return false; end if;
    v_ids := v_ids || v_id;
    if coalesce(char_length(btrim(v_item ->> 'label')), 0) not between 1 and 80 then return false; end if;
    if jsonb_typeof(v_item -> 'max') <> 'number' or (v_item ->> 'max') !~ '^[0-9]{1,3}$' then return false; end if;
    if (v_item ->> 'assess') not in ('auto', 'human') then return false; end if;
    if v_item ->> 'assess' = 'auto' and not (v_id = any (private.auto_criteria())) then return false; end if;
    v_total := v_total + (v_item ->> 'max')::int;
  end loop;
  return v_total = 100;
end;
$$;

-- First path segment of a storage object name as an organization id, or null if it is not a uuid.
create function private.path_org(p_name text)
returns uuid
language sql
immutable
set search_path = ''
as $$
  select case when split_part(p_name, '/', 1) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
              then split_part(p_name, '/', 1)::uuid end;
$$;

revoke all on function private.auto_criteria(), private.rubric_is_valid(jsonb), private.path_org(text) from public, anon;
grant execute on function private.auto_criteria(), private.rubric_is_valid(jsonb), private.path_org(text) to authenticated;

-- ---------------------------------------------------------------- tables

create table public.vacancies (
  id                        uuid primary key default gen_random_uuid(),
  organization_id           uuid not null references public.organizations (id) on delete cascade,
  title                     text not null check (char_length(btrim(title)) between 2 and 120),
  description               text not null default '' check (char_length(description) <= 20000),
  status                    text not null default 'open' check (status in ('open', 'archived')),
  current_rubric_version_id uuid,
  created_by                uuid default auth.uid() references auth.users (id) on delete set null,
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now(),
  unique (id, organization_id)
);
create index vacancies_org_idx on public.vacancies (organization_id, created_at desc);
create index vacancies_created_by_idx on public.vacancies (created_by);

create table public.rubric_versions (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  vacancy_id      uuid not null,
  version         int not null check (version between 1 and 1000),
  rubric          jsonb not null check (private.rubric_is_valid(rubric) and pg_column_size(rubric) < 20000),
  created_by      uuid default auth.uid() references auth.users (id) on delete set null,
  created_at      timestamptz not null default now(),
  unique (vacancy_id, version),
  unique (id, organization_id),
  unique (id, vacancy_id),
  foreign key (vacancy_id, organization_id) references public.vacancies (id, organization_id) on delete cascade
);
create index rubric_versions_org_idx on public.rubric_versions (organization_id);
create index rubric_versions_created_by_idx on public.rubric_versions (created_by);

-- The current rubric must be a version of this vacancy.
alter table public.vacancies
  add constraint vacancies_current_rubric_fk foreign key (current_rubric_version_id, id)
  references public.rubric_versions (id, vacancy_id) on delete set null (current_rubric_version_id)
  deferrable initially deferred;
create index vacancies_current_rubric_idx on public.vacancies (current_rubric_version_id);

create table public.candidates (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  full_name       text not null check (char_length(btrim(full_name)) between 1 and 120),
  email           text check (email is null or (char_length(email) <= 254 and email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$')),
  phone           text check (phone is null or char_length(phone) <= 40),
  email_norm      text generated always as (lower(btrim(email))) stored,
  phone_norm      text generated always as (nullif(regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g'), '')) stored,
  -- Extracted (and possibly corrected) structured data: skills, education, experience, links, repos …
  -- each value carries its source page or "manual".
  profile         jsonb not null default '{}' check (jsonb_typeof(profile) = 'object' and pg_column_size(profile) < 100000),
  corrected_at    timestamptz,
  corrected_by    uuid references auth.users (id) on delete set null,
  created_by      uuid default auth.uid() references auth.users (id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (id, organization_id)
);
-- Deduplication boundary is the organization: one candidate per email address.
create unique index candidates_org_email_uq on public.candidates (organization_id, email_norm) where email_norm is not null;
create index candidates_org_phone_idx on public.candidates (organization_id, phone_norm) where phone_norm is not null;
create index candidates_org_idx on public.candidates (organization_id, created_at desc);
create index candidates_created_by_idx on public.candidates (created_by);
create index candidates_corrected_by_idx on public.candidates (corrected_by);

create table public.candidate_documents (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  vacancy_id      uuid not null,
  candidate_id    uuid,
  storage_path    text not null unique,
  file_name       text not null check (char_length(file_name) between 1 and 200),
  size_bytes      int not null check (size_bytes between 1 and 5242880),
  sha256          text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  status          text not null default 'awaiting_upload'
                  check (status in ('awaiting_upload', 'processing', 'parsed', 'needs_review', 'failed', 'duplicate')),
  pages           int check (pages between 0 and 100),
  page_texts      jsonb check (page_texts is null or (jsonb_typeof(page_texts) = 'array' and pg_column_size(page_texts) < 400000)),
  diagnostics     jsonb not null default '[]' check (jsonb_typeof(diagnostics) = 'array' and pg_column_size(diagnostics) < 20000),
  error           text check (error is null or char_length(error) <= 500),
  duplicate_of    uuid references public.candidate_documents (id) on delete set null,
  processed_at    timestamptz,
  created_by      uuid default auth.uid() references auth.users (id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  -- The object path is fixed by the row: <organization>/<vacancy>/<document>.pdf
  check (storage_path = organization_id::text || '/' || vacancy_id::text || '/' || id::text || '.pdf'),
  -- The same file is stored once per vacancy.
  unique (organization_id, vacancy_id, sha256),
  unique (id, organization_id),
  foreign key (vacancy_id, organization_id) references public.vacancies (id, organization_id) on delete cascade,
  foreign key (candidate_id, organization_id) references public.candidates (id, organization_id) on delete set null (candidate_id)
);
create index candidate_documents_vacancy_idx on public.candidate_documents (vacancy_id, created_at desc);
create index candidate_documents_candidate_idx on public.candidate_documents (candidate_id);
create index candidate_documents_dup_idx on public.candidate_documents (duplicate_of);
create index candidate_documents_created_by_idx on public.candidate_documents (created_by);

create table public.applications (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  vacancy_id      uuid not null,
  candidate_id    uuid not null,
  document_id     uuid references public.candidate_documents (id) on delete set null,
  -- Changed only by recording a hiring decision (trigger below), never directly.
  status          text not null default 'new' check (status in ('new', 'shortlisted', 'interview', 'on_hold', 'rejected', 'selected')),
  created_by      uuid default auth.uid() references auth.users (id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (vacancy_id, candidate_id),
  unique (id, organization_id),
  unique (id, vacancy_id),
  foreign key (vacancy_id, organization_id) references public.vacancies (id, organization_id) on delete cascade,
  foreign key (candidate_id, organization_id) references public.candidates (id, organization_id) on delete cascade
);
create index applications_org_idx on public.applications (organization_id);
create index applications_candidate_idx on public.applications (candidate_id);
create index applications_document_idx on public.applications (document_id);
create index applications_created_by_idx on public.applications (created_by);

create table public.evaluations (
  id                uuid primary key default gen_random_uuid(),
  organization_id   uuid not null references public.organizations (id) on delete cascade,
  vacancy_id        uuid not null,
  application_id    uuid not null,
  rubric_version_id uuid not null,
  engine_version    text not null check (char_length(engine_version) between 1 and 40),
  result            jsonb not null check (jsonb_typeof(result) = 'object' and pg_column_size(result) < 200000),
  awarded           numeric(6, 2) not null check (awarded >= 0),
  assessable        int not null check (assessable between 0 and 100),
  normalised        numeric(5, 2) check (normalised between 0 and 100),
  coverage          int not null check (coverage between 0 and 100),
  created_by        uuid default auth.uid() references auth.users (id) on delete set null,
  created_at        timestamptz not null default now(),
  check (awarded <= assessable),
  check ((assessable = 0) = (normalised is null)),
  check (coverage = assessable),
  foreign key (application_id, organization_id) references public.applications (id, organization_id) on delete cascade,
  foreign key (application_id, vacancy_id) references public.applications (id, vacancy_id) on delete cascade,
  foreign key (rubric_version_id, vacancy_id) references public.rubric_versions (id, vacancy_id) on delete cascade
);
create index evaluations_application_idx on public.evaluations (application_id, created_at desc);
create index evaluations_vacancy_rubric_idx on public.evaluations (vacancy_id, rubric_version_id);
create index evaluations_org_idx on public.evaluations (organization_id);
create index evaluations_rubric_idx on public.evaluations (rubric_version_id);
create index evaluations_created_by_idx on public.evaluations (created_by);

create table public.criterion_assessments (
  id                uuid primary key default gen_random_uuid(),
  organization_id   uuid not null references public.organizations (id) on delete cascade,
  vacancy_id        uuid not null,
  application_id    uuid not null,
  rubric_version_id uuid not null,
  criterion_id      text not null check (criterion_id ~ '^[a-z0-9_]{1,40}$'),
  points            numeric(5, 2) not null check (points >= 0),
  note              text not null check (char_length(btrim(note)) between 3 and 2000),
  assessed_by       uuid default auth.uid() references auth.users (id) on delete set null,
  assessed_at       timestamptz not null default now(),
  foreign key (application_id, organization_id) references public.applications (id, organization_id) on delete cascade,
  foreign key (application_id, vacancy_id) references public.applications (id, vacancy_id) on delete cascade,
  foreign key (rubric_version_id, vacancy_id) references public.rubric_versions (id, vacancy_id) on delete cascade
);
create index criterion_assessments_app_idx on public.criterion_assessments (application_id, rubric_version_id, criterion_id, assessed_at desc);
create index criterion_assessments_org_idx on public.criterion_assessments (organization_id);
create index criterion_assessments_rubric_idx on public.criterion_assessments (rubric_version_id);
create index criterion_assessments_by_idx on public.criterion_assessments (assessed_by);

create table public.hiring_decisions (
  id                uuid primary key default gen_random_uuid(),
  organization_id   uuid not null references public.organizations (id) on delete cascade,
  application_id    uuid not null,
  decision          text not null check (decision in ('shortlisted', 'interview', 'on_hold', 'rejected', 'selected')),
  previous_status   text,
  reason            text not null check (char_length(btrim(reason)) between 3 and 2000),
  decided_by        uuid default auth.uid() references auth.users (id) on delete set null,
  decided_by_email  text,
  decided_at        timestamptz not null default now(),
  foreign key (application_id, organization_id) references public.applications (id, organization_id) on delete cascade
);
create index hiring_decisions_app_idx on public.hiring_decisions (application_id, decided_at desc);
create index hiring_decisions_org_idx on public.hiring_decisions (organization_id);
create index hiring_decisions_by_idx on public.hiring_decisions (decided_by);

-- ---------------------------------------------------------------- triggers

create trigger vacancies_touch before update on public.vacancies for each row execute function private.touch_updated_at();
create trigger candidates_touch before update on public.candidates for each row execute function private.touch_updated_at();
create trigger candidate_documents_touch before update on public.candidate_documents for each row execute function private.touch_updated_at();
create trigger applications_touch before update on public.applications for each row execute function private.touch_updated_at();

-- A human score must name a human-assessed criterion of that rubric version and stay within its weight.
create function private.check_assessment()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_item jsonb;
begin
  select i into v_item
  from public.rubric_versions rv, jsonb_array_elements(rv.rubric -> 'items') i
  where rv.id = new.rubric_version_id and i ->> 'id' = new.criterion_id;
  if v_item is null then
    raise exception 'That criterion is not part of this rubric' using errcode = 'P0001';
  end if;
  if v_item ->> 'assess' <> 'human' then
    raise exception 'This criterion is scored from evidence, not by hand' using errcode = 'P0001';
  end if;
  if new.points > (v_item ->> 'max')::numeric then
    raise exception 'Points cannot exceed the criterion maximum of %', v_item ->> 'max' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
create trigger criterion_assessments_check before insert on public.criterion_assessments
  for each row execute function private.check_assessment();

-- Recording a decision captures the previous status and moves the application to the new one, atomically.
-- Definer because clients have no UPDATE privilege on applications.status; the insert itself is still
-- subject to the hiring_decisions RLS policy, and a failed policy check rolls this update back.
create function private.apply_decision()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status text;
begin
  if (select auth.uid()) is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  -- Same rule as the insert policy, checked first so nothing is touched for an unauthorized caller.
  if not private.has_role(new.organization_id, array['owner', 'admin', 'recruiter', 'reviewer']) then
    raise exception 'permission denied for hiring decisions' using errcode = '42501';
  end if;
  select a.status into v_status from public.applications a
  where a.id = new.application_id and a.organization_id = new.organization_id
  for update;
  if not found then
    raise exception 'Application not found' using errcode = 'P0001';
  end if;
  new.previous_status := v_status;
  new.decided_by := (select auth.uid());
  new.decided_at := now();
  new.decided_by_email := (select m.email from public.organization_members m
                           where m.organization_id = new.organization_id and m.user_id = (select auth.uid()));
  update public.applications set status = new.decision where id = new.application_id;
  return new;
end;
$$;
revoke all on function private.apply_decision() from public, anon, authenticated;
create trigger hiring_decisions_apply before insert on public.hiring_decisions
  for each row execute function private.apply_decision();

-- ---------------------------------------------------------------- functions (security invoker: RLS applies)

-- Next immutable rubric version for a vacancy; becomes the vacancy's current rubric.
create function public.create_rubric_version(p_vacancy uuid, p_rubric jsonb)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_org  uuid;
  v_next int;
  v_id   uuid;
begin
  -- Locks the vacancy (needs UPDATE rights through RLS), which also serializes version numbering.
  select v.organization_id into v_org from public.vacancies v where v.id = p_vacancy for update;
  if not found then
    raise exception 'Vacancy not found' using errcode = 'P0001';
  end if;
  if not private.rubric_is_valid(p_rubric) then
    raise exception 'The rubric is not valid: weights must be whole numbers totalling exactly 100' using errcode = 'P0001';
  end if;
  select coalesce(max(rv.version), 0) + 1 into v_next from public.rubric_versions rv where rv.vacancy_id = p_vacancy;
  insert into public.rubric_versions (organization_id, vacancy_id, version, rubric)
  values (v_org, p_vacancy, v_next, p_rubric)
  returning id into v_id;
  update public.vacancies set current_rubric_version_id = v_id where id = p_vacancy;
  return v_id;
end;
$$;

create function public.create_vacancy(p_org uuid, p_title text, p_description text, p_rubric jsonb)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_id uuid;
begin
  insert into public.vacancies (organization_id, title, description)
  values (p_org, p_title, coalesce(p_description, ''))
  returning id into v_id;
  perform public.create_rubric_version(v_id, p_rubric);
  return v_id;
end;
$$;

revoke all on function public.create_rubric_version(uuid, jsonb), public.create_vacancy(uuid, text, text, jsonb) from public, anon;
grant execute on function public.create_rubric_version(uuid, jsonb), public.create_vacancy(uuid, text, text, jsonb) to authenticated;

-- ---------------------------------------------------------------- privileges

revoke all on public.vacancies, public.rubric_versions, public.candidates, public.candidate_documents,
  public.applications, public.evaluations, public.criterion_assessments, public.hiring_decisions
  from public, anon, authenticated;

grant select on public.vacancies, public.rubric_versions, public.candidates, public.candidate_documents,
  public.applications, public.evaluations, public.criterion_assessments, public.hiring_decisions to authenticated;

grant insert (organization_id, title, description) on public.vacancies to authenticated;
grant update (title, description, status, current_rubric_version_id) on public.vacancies to authenticated;
grant insert (organization_id, vacancy_id, version, rubric) on public.rubric_versions to authenticated;
grant insert (organization_id, full_name, email, phone, profile) on public.candidates to authenticated;
grant update (full_name, email, phone, profile, corrected_at, corrected_by) on public.candidates to authenticated;
grant insert (id, organization_id, vacancy_id, storage_path, file_name, size_bytes, sha256) on public.candidate_documents to authenticated;
grant update (status, candidate_id, pages, page_texts, diagnostics, error, duplicate_of, processed_at) on public.candidate_documents to authenticated;
grant insert (organization_id, vacancy_id, candidate_id, document_id) on public.applications to authenticated;
grant insert (organization_id, vacancy_id, application_id, rubric_version_id, engine_version, result, awarded, assessable, normalised, coverage)
  on public.evaluations to authenticated;
grant insert (organization_id, vacancy_id, application_id, rubric_version_id, criterion_id, points, note) on public.criterion_assessments to authenticated;
grant insert (organization_id, application_id, decision, reason) on public.hiring_decisions to authenticated;

-- ---------------------------------------------------------------- row level security

alter table public.vacancies enable row level security;
alter table public.rubric_versions enable row level security;
alter table public.candidates enable row level security;
alter table public.candidate_documents enable row level security;
alter table public.applications enable row level security;
alter table public.evaluations enable row level security;
alter table public.criterion_assessments enable row level security;
alter table public.hiring_decisions enable row level security;

-- Reads: any member of the owning organization.
create policy vacancies_select on public.vacancies for select to authenticated
  using ((select private.member_role(organization_id)) is not null);
create policy rubric_versions_select on public.rubric_versions for select to authenticated
  using ((select private.member_role(organization_id)) is not null);
create policy candidates_select on public.candidates for select to authenticated
  using ((select private.member_role(organization_id)) is not null);
create policy candidate_documents_select on public.candidate_documents for select to authenticated
  using ((select private.member_role(organization_id)) is not null);
create policy applications_select on public.applications for select to authenticated
  using ((select private.member_role(organization_id)) is not null);
create policy evaluations_select on public.evaluations for select to authenticated
  using ((select private.member_role(organization_id)) is not null);
create policy criterion_assessments_select on public.criterion_assessments for select to authenticated
  using ((select private.member_role(organization_id)) is not null);
create policy hiring_decisions_select on public.hiring_decisions for select to authenticated
  using ((select private.member_role(organization_id)) is not null);

-- vacancies.manage
create policy vacancies_insert on public.vacancies for insert to authenticated
  with check ((select private.has_role(organization_id, array['owner', 'admin', 'recruiter'])) and created_by = (select auth.uid()));
create policy vacancies_update on public.vacancies for update to authenticated
  using ((select private.has_role(organization_id, array['owner', 'admin', 'recruiter'])))
  with check ((select private.has_role(organization_id, array['owner', 'admin', 'recruiter'])));
create policy rubric_versions_insert on public.rubric_versions for insert to authenticated
  with check ((select private.has_role(organization_id, array['owner', 'admin', 'recruiter'])) and created_by = (select auth.uid()));

-- candidates.upload
create policy candidates_insert on public.candidates for insert to authenticated
  with check ((select private.has_role(organization_id, array['owner', 'admin', 'recruiter'])) and created_by = (select auth.uid()));
create policy candidates_update on public.candidates for update to authenticated
  using ((select private.has_role(organization_id, array['owner', 'admin', 'recruiter'])))
  with check ((select private.has_role(organization_id, array['owner', 'admin', 'recruiter']))
              and (corrected_by is null or corrected_by = (select auth.uid())));
create policy candidate_documents_insert on public.candidate_documents for insert to authenticated
  with check ((select private.has_role(organization_id, array['owner', 'admin', 'recruiter'])) and created_by = (select auth.uid()));
create policy candidate_documents_update on public.candidate_documents for update to authenticated
  using ((select private.has_role(organization_id, array['owner', 'admin', 'recruiter'])))
  with check ((select private.has_role(organization_id, array['owner', 'admin', 'recruiter'])));
create policy applications_insert on public.applications for insert to authenticated
  with check ((select private.has_role(organization_id, array['owner', 'admin', 'recruiter'])) and created_by = (select auth.uid()));

-- evaluations.run
create policy evaluations_insert on public.evaluations for insert to authenticated
  with check ((select private.has_role(organization_id, array['owner', 'admin', 'recruiter'])) and created_by = (select auth.uid()));

-- assessments.write
create policy criterion_assessments_insert on public.criterion_assessments for insert to authenticated
  with check ((select private.has_role(organization_id, array['owner', 'admin', 'recruiter', 'reviewer'])) and assessed_by = (select auth.uid()));

-- decisions.write (decided_by is forced to the caller by the trigger)
create policy hiring_decisions_insert on public.hiring_decisions for insert to authenticated
  with check ((select private.has_role(organization_id, array['owner', 'admin', 'recruiter', 'reviewer'])) and decided_by = (select auth.uid()));

-- ---------------------------------------------------------------- private resume storage

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('resumes', 'resumes', false, 5242880, array['application/pdf'])
on conflict (id) do update set public = false, file_size_limit = 5242880, allowed_mime_types = array['application/pdf'];

-- Members read their organization's files (the app only hands out short-lived signed URLs).
create policy resumes_select on storage.objects for select to authenticated
  using (bucket_id = 'resumes' and private.member_role(private.path_org(name)) is not null);

-- Uploaders may write only to the exact path of a document row registered in their organization and
-- still awaiting its file. No UPDATE policy: files are never overwritten.
create policy resumes_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'resumes'
    and private.has_role(private.path_org(name), array['owner', 'admin', 'recruiter'])
    and exists (select 1 from public.candidate_documents d
                where d.storage_path = name and d.status = 'awaiting_upload')
  );

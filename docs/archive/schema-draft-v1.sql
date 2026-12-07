-- ARCHIVED DRAFT (not applied, not used by any code). Superseded by supabase/migrations/.
-- Kept only as reference for Phase 2 table design. Known defects are listed in docs/phase1-report.md.

-- ATS 2.0 persistence schema (Supabase / PostgreSQL).
-- STATUS: provided for deployment with Supabase. The current build runs in browser-only demo mode and does not
-- yet read or write these tables (see README, "What is not built yet"). Candidates never have accounts:
-- every row belongs to an organization whose members (recruiters, placement officers) own the data.

create table if not exists organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  template text not null check (template in ('corporate','campus')),
  created_at timestamptz not null default now()
);

create table if not exists organization_members (
  organization_id uuid not null references organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'recruiter' check (role in ('owner','recruiter','viewer')),
  primary key (organization_id, user_id)
);

create or replace function is_org_member(org uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from organization_members m where m.organization_id = org and m.user_id = auth.uid());
$$;

create table if not exists jobs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  title text not null,
  jd_text text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists job_rubrics (
  job_id uuid primary key references jobs(id) on delete cascade,
  preset text not null check (preset in ('software','data-ai','business','placement','faculty')),
  required_skills text[] not null default '{}',
  preferred_skills text[] not null default '{}',
  items jsonb not null,  -- [{id,label,max}] ; weights validated to total exactly 100 by the application and by the trigger below
  updated_at timestamptz not null default now()
);

create or replace function check_rubric_total() returns trigger language plpgsql as $$
declare total int;
begin
  select coalesce(sum((i->>'max')::int), 0) into total from jsonb_array_elements(new.items) i;
  if total <> 100 then raise exception 'Rubric weights must total exactly 100 (got %)', total; end if;
  return new;
end $$;
drop trigger if exists job_rubrics_total on job_rubrics;
create trigger job_rubrics_total before insert or update on job_rubrics for each row execute function check_rubric_total();

create table if not exists candidates (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references jobs(id) on delete cascade,
  display_name text not null,
  profile jsonb not null default '{}',   -- email, phone, education, certifications, links (only what was found)
  parse_warnings text[] not null default '{}',
  created_at timestamptz not null default now()
);

create table if not exists candidate_documents (
  id uuid primary key default gen_random_uuid(),
  candidate_id uuid not null references candidates(id) on delete cascade,
  storage_path text not null,            -- private Supabase Storage bucket "candidate-documents"
  page_count int,
  extracted_text text not null
);

create table if not exists candidate_projects (
  id uuid primary key default gen_random_uuid(),
  candidate_id uuid not null references candidates(id) on delete cascade,
  repo_url text not null check (repo_url ~ '^https://github\.com/[A-Za-z0-9-]+/[A-Za-z0-9._-]+$')
);

create table if not exists evaluation_runs (
  id uuid primary key default gen_random_uuid(),
  candidate_id uuid not null references candidates(id) on delete cascade,
  project_id uuid references candidate_projects(id) on delete set null,
  files_in_tree int, files_inspected int, commits int, truncated boolean default false,
  ai_source text not null default 'rules' check (ai_source in ('rules','gemini')),
  created_at timestamptz not null default now()
);

create table if not exists evaluation_findings (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references evaluation_runs(id) on delete cascade,
  kind text not null check (kind in ('strength','missing_evidence','ai_observation','question')),
  body text not null,
  anchor text
);

create table if not exists claim_verifications (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references evaluation_runs(id) on delete cascade,
  claim text not null,
  status text not null check (status in ('Supported','Partially Supported','Not Found','Contradicted','Unable to Verify')),
  explanation text not null,
  files text[] not null default '{}',        -- only paths verified to exist in the retrieved tree
  excerpts jsonb not null default '[]',      -- only excerpts verified to occur in the retrieved file content
  limitations text not null default ''
);

create table if not exists candidate_scorecards (
  candidate_id uuid primary key references candidates(id) on delete cascade,
  total int not null check (total between 0 and 100),
  potential text not null,
  confidence int not null, consistency int, coverage int not null,
  breakdown jsonb not null,
  computed_at timestamptz not null default now()
);

-- Human-in-the-loop log. Only a reviewer writes here; scores never do.
create table if not exists hiring_decisions (
  id uuid primary key default gen_random_uuid(),
  candidate_id uuid not null references candidates(id) on delete cascade,
  decision text not null check (decision in ('Shortlisted','Interview Scheduled','On Hold','Rejected','Selected')),
  note text not null check (length(trim(note)) > 0),
  decided_by uuid not null references auth.users(id),
  decided_at timestamptz not null default now()
);

-- Row Level Security: every table is reachable only through organization membership.
alter table organizations enable row level security;
alter table organization_members enable row level security;
alter table jobs enable row level security;
alter table job_rubrics enable row level security;
alter table candidates enable row level security;
alter table candidate_documents enable row level security;
alter table candidate_projects enable row level security;
alter table evaluation_runs enable row level security;
alter table evaluation_findings enable row level security;
alter table claim_verifications enable row level security;
alter table candidate_scorecards enable row level security;
alter table hiring_decisions enable row level security;

create policy org_read on organizations for select using (is_org_member(id));
create policy members_read on organization_members for select using (user_id = auth.uid() or is_org_member(organization_id));
create policy jobs_all on jobs for all using (is_org_member(organization_id)) with check (is_org_member(organization_id));
create policy rubrics_all on job_rubrics for all using (exists (select 1 from jobs j where j.id = job_id and is_org_member(j.organization_id)));
create policy candidates_all on candidates for all using (exists (select 1 from jobs j where j.id = job_id and is_org_member(j.organization_id)));
create policy docs_all on candidate_documents for all using (exists (select 1 from candidates c join jobs j on j.id = c.job_id where c.id = candidate_id and is_org_member(j.organization_id)));
create policy projects_all on candidate_projects for all using (exists (select 1 from candidates c join jobs j on j.id = c.job_id where c.id = candidate_id and is_org_member(j.organization_id)));
create policy runs_all on evaluation_runs for all using (exists (select 1 from candidates c join jobs j on j.id = c.job_id where c.id = candidate_id and is_org_member(j.organization_id)));
create policy findings_all on evaluation_findings for all using (exists (select 1 from evaluation_runs r join candidates c on c.id = r.candidate_id join jobs j on j.id = c.job_id where r.id = run_id and is_org_member(j.organization_id)));
create policy claims_all on claim_verifications for all using (exists (select 1 from evaluation_runs r join candidates c on c.id = r.candidate_id join jobs j on j.id = c.job_id where r.id = run_id and is_org_member(j.organization_id)));
create policy scorecards_all on candidate_scorecards for all using (exists (select 1 from candidates c join jobs j on j.id = c.job_id where c.id = candidate_id and is_org_member(j.organization_id)));
create policy decisions_all on hiring_decisions for all using (exists (select 1 from candidates c join jobs j on j.id = c.job_id where c.id = candidate_id and is_org_member(j.organization_id)));

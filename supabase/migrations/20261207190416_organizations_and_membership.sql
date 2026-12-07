-- ATS 2.0 · Phase 1 · Organizations, membership, roles and invitations.
--
-- Security model
--   * Every organization-owned row is reachable only through organization_members.
--   * Roles: owner > admin > recruiter > reviewer > viewer.
--   * Tables are NOT writable for membership creation directly. Organizations and memberships are created only
--     through public.create_organization() and public.accept_invite(), which validate the caller.
--   * Helper functions used inside policies live in the non-exposed `private` schema.
--   * Supabase no longer exposes new tables to the Data API automatically, so every privilege is granted explicitly
--     and only to `authenticated`. `anon` gets nothing.

create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated;

-- ---------------------------------------------------------------- tables

create table public.organizations (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(btrim(name)) between 2 and 80),
  template    text not null default 'corporate' check (template in ('corporate', 'campus')),
  created_by  uuid references auth.users (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index organizations_created_by_idx on public.organizations (created_by);

create table public.organization_members (
  organization_id uuid not null references public.organizations (id) on delete cascade,
  user_id         uuid not null references auth.users (id) on delete cascade,
  role            text not null check (role in ('owner', 'admin', 'recruiter', 'reviewer', 'viewer')),
  -- Copied from auth.users at join time by the trusted functions below (members cannot read auth.users).
  -- Not writable by clients: only the `role` column is granted for UPDATE.
  email           text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  primary key (organization_id, user_id)
);
-- The primary key already indexes (organization_id, user_id); this serves "which orgs am I in?".
create index organization_members_user_id_idx on public.organization_members (user_id);

create table public.organization_invites (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  -- Owners cannot be invited directly; an owner promotes a member after they join.
  role            text not null check (role in ('admin', 'recruiter', 'reviewer', 'viewer')),
  -- Optional: when set, only a signed-in user with this email can accept.
  email           text check (email is null or (char_length(email) <= 254 and email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$')),
  -- SHA-256 of the one-time token. The token itself is never stored.
  token_hash      text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  created_by      uuid not null references auth.users (id) on delete cascade,
  created_at      timestamptz not null default now(),
  expires_at      timestamptz not null,
  used_at         timestamptz,
  used_by         uuid references auth.users (id) on delete set null,
  constraint organization_invites_expiry_window check (expires_at > created_at and expires_at <= created_at + interval '30 days')
);
create index organization_invites_organization_id_idx on public.organization_invites (organization_id);
create index organization_invites_created_by_idx on public.organization_invites (created_by);
create index organization_invites_used_by_idx on public.organization_invites (used_by);

-- ---------------------------------------------------------------- helpers (not exposed through the API)

-- Role of the CALLING user in an organization, or null. Security definer so policies on
-- organization_members can call it without recursive RLS evaluation. It only ever reveals the caller's own role.
create function private.member_role(p_org uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select m.role
  from public.organization_members m
  where m.organization_id = p_org
    and m.user_id = (select auth.uid());
$$;

create function private.has_role(p_org uuid, p_roles text[])
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(private.member_role(p_org) = any (p_roles), false);
$$;

revoke all on function private.member_role(uuid) from public, anon;
revoke all on function private.has_role(uuid, text[]) from public, anon;
grant execute on function private.member_role(uuid) to authenticated;
grant execute on function private.has_role(uuid, text[]) to authenticated;

create function private.touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- An organization must always keep at least one owner. Runs as definer so it can lock the parent row
-- and count owners regardless of the caller's role. Trigger functions cannot be called directly.
create function private.guard_last_owner()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owners int;
begin
  if old.role = 'owner' and (tg_op = 'DELETE' or new.role <> 'owner') then
    -- Serialize concurrent ownership changes in the same organization.
    perform 1 from public.organizations o where o.id = old.organization_id for update;
    if found then -- not found means the organization itself is being deleted (cascade)
      select count(*) into v_owners
      from public.organization_members m
      where m.organization_id = old.organization_id and m.role = 'owner';
      if v_owners <= 1 then
        raise exception 'An organization must keep at least one owner' using errcode = 'P0001';
      end if;
    end if;
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;
revoke all on function private.guard_last_owner() from public, anon, authenticated;
revoke all on function private.touch_updated_at() from public, anon, authenticated;

create trigger organizations_touch before update on public.organizations
  for each row execute function private.touch_updated_at();
create trigger organization_members_touch before update on public.organization_members
  for each row execute function private.touch_updated_at();
create trigger organization_members_last_owner before update or delete on public.organization_members
  for each row execute function private.guard_last_owner();

-- ---------------------------------------------------------------- RPCs (callable by signed-in users only)

create function public.create_organization(p_name text, p_template text default 'corporate')
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_id  uuid;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  if (select count(*) from public.organization_members m where m.user_id = v_uid and m.role = 'owner') >= 10 then
    raise exception 'You already own the maximum of 10 organizations' using errcode = 'P0001';
  end if;
  insert into public.organizations (name, template, created_by)
  values (btrim(p_name), coalesce(p_template, 'corporate'), v_uid)
  returning id into v_id;
  insert into public.organization_members (organization_id, user_id, role, email)
  values (v_id, v_uid, 'owner', (select u.email from auth.users u where u.id = v_uid));
  return v_id;
end;
$$;

create function public.accept_invite(p_token text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid   uuid := (select auth.uid());
  v_inv   public.organization_invites%rowtype;
  v_email text;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  if p_token is null or char_length(p_token) not between 32 and 128 then
    raise exception 'This invitation is invalid, expired or already used' using errcode = 'P0001';
  end if;

  select * into v_inv
  from public.organization_invites i
  where i.token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex')
  for update;

  if not found or v_inv.used_at is not null or v_inv.expires_at <= now() then
    raise exception 'This invitation is invalid, expired or already used' using errcode = 'P0001';
  end if;

  select u.email into v_email from auth.users u where u.id = v_uid;
  if v_inv.email is not null then
    if lower(coalesce(v_email, '')) <> lower(v_inv.email) then
      raise exception 'This invitation was issued for a different email address' using errcode = 'P0001';
    end if;
  end if;

  -- An existing member keeps their current role; the invite cannot change it.
  insert into public.organization_members (organization_id, user_id, role, email)
  values (v_inv.organization_id, v_uid, v_inv.role, v_email)
  on conflict (organization_id, user_id) do nothing;

  update public.organization_invites
  set used_at = now(), used_by = v_uid
  where id = v_inv.id;

  return v_inv.organization_id;
end;
$$;

-- Lets the holder of a valid token see which organization and role it grants before accepting.
create function public.invite_preview(p_token text)
returns table (organization_name text, role text, expires_at timestamptz, email_restricted boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select o.name, i.role, i.expires_at, i.email is not null
  from public.organization_invites i
  join public.organizations o on o.id = i.organization_id
  where (select auth.uid()) is not null
    and p_token is not null
    and char_length(p_token) between 32 and 128
    and i.token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex')
    and i.used_at is null
    and i.expires_at > now();
$$;

revoke all on function public.create_organization(text, text) from public, anon;
revoke all on function public.accept_invite(text) from public, anon;
revoke all on function public.invite_preview(text) from public, anon;
grant execute on function public.create_organization(text, text) to authenticated;
grant execute on function public.accept_invite(text) to authenticated;
grant execute on function public.invite_preview(text) to authenticated;

-- ---------------------------------------------------------------- privileges (explicit, least privilege)

revoke all on public.organizations, public.organization_members, public.organization_invites from public, anon, authenticated;

grant select, delete on public.organizations to authenticated;
grant update (name, template) on public.organizations to authenticated;

grant select, delete on public.organization_members to authenticated;
grant update (role) on public.organization_members to authenticated;

-- token_hash is deliberately not readable.
grant select (id, organization_id, role, email, created_by, created_at, expires_at, used_at, used_by)
  on public.organization_invites to authenticated;
grant insert (organization_id, role, email, token_hash, expires_at, created_by)
  on public.organization_invites to authenticated;
grant delete on public.organization_invites to authenticated;

-- ---------------------------------------------------------------- row level security

alter table public.organizations enable row level security;
alter table public.organization_members enable row level security;
alter table public.organization_invites enable row level security;

-- organizations: no INSERT policy (creation only via create_organization).
create policy organizations_select on public.organizations
  for select to authenticated
  using ((select private.member_role(id)) is not null);

create policy organizations_update on public.organizations
  for update to authenticated
  using ((select private.has_role(id, array['owner', 'admin'])))
  with check ((select private.has_role(id, array['owner', 'admin'])));

create policy organizations_delete on public.organizations
  for delete to authenticated
  using ((select private.has_role(id, array['owner'])));

-- organization_members: no INSERT policy (joins only via create_organization / accept_invite).
create policy organization_members_select on public.organization_members
  for select to authenticated
  using ((select private.member_role(organization_id)) is not null);

-- Owners manage every role. Admins manage recruiter/reviewer/viewer only, and cannot grant admin or owner.
create policy organization_members_update on public.organization_members
  for update to authenticated
  using (
    (select private.has_role(organization_id, array['owner']))
    or ((select private.has_role(organization_id, array['admin'])) and role in ('recruiter', 'reviewer', 'viewer'))
  )
  with check (
    (select private.has_role(organization_id, array['owner']))
    or ((select private.has_role(organization_id, array['admin'])) and role in ('recruiter', 'reviewer', 'viewer'))
  );

-- Anyone may leave; owners remove anyone; admins remove recruiter/reviewer/viewer. Last owner is protected by trigger.
create policy organization_members_delete on public.organization_members
  for delete to authenticated
  using (
    user_id = (select auth.uid())
    or (select private.has_role(organization_id, array['owner']))
    or ((select private.has_role(organization_id, array['admin'])) and role in ('recruiter', 'reviewer', 'viewer'))
  );

-- organization_invites: owners and admins only. Only owners may invite admins.
create policy organization_invites_select on public.organization_invites
  for select to authenticated
  using ((select private.has_role(organization_id, array['owner', 'admin'])));

create policy organization_invites_insert on public.organization_invites
  for insert to authenticated
  with check (
    (select private.has_role(organization_id, array['owner', 'admin']))
    and created_by = (select auth.uid())
    and (role <> 'admin' or (select private.has_role(organization_id, array['owner'])))
  );

create policy organization_invites_delete on public.organization_invites
  for delete to authenticated
  using ((select private.has_role(organization_id, array['owner', 'admin'])));

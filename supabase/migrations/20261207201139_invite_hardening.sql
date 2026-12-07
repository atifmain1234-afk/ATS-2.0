-- Phase 1 audit: invitation hardening.
--
-- 1. Email-restricted invitations now require a mailbox the user has proven they control.
--    With "Confirm email" off, Supabase auto-confirms every sign-up (email_confirmed_at is set,
--    but no confirmation email is ever sent), so anyone could register someone else's address and
--    satisfy the email match. A restricted invitation is therefore accepted only when a
--    confirmation email was actually sent (confirmation_sent_at) and confirmed (email_confirmed_at).
--    Unrestricted invitations are bearer links and are unaffected.
-- 2. An existing member opening an invitation to their own organization no longer consumes it,
--    so a mistaken self-invite or double-click cannot burn a link meant for someone else.
-- 3. invite_preview reports whether the caller is already a member and whether the caller's
--    verified email satisfies a restriction, so the page can explain instead of failing.

create or replace function public.accept_invite(p_token text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid       uuid := (select auth.uid());
  v_inv       public.organization_invites%rowtype;
  v_email     text;
  v_confirmed timestamptz;
  v_sent      timestamptz;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  if p_token is null or char_length(p_token) not between 32 and 128 then
    raise exception 'This invitation is invalid, expired or already used' using errcode = 'P0001';
  end if;

  -- Row lock: concurrent acceptances of one invitation are serialized; the second sees used_at.
  select * into v_inv
  from public.organization_invites i
  where i.token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex')
  for update;

  if not found then
    raise exception 'This invitation is invalid, expired or already used' using errcode = 'P0001';
  end if;

  -- Already a member: nothing to grant, and the invitation stays available. The caller learns only
  -- the id of an organization they already belong to.
  if exists (select 1 from public.organization_members m
             where m.organization_id = v_inv.organization_id and m.user_id = v_uid) then
    return v_inv.organization_id;
  end if;

  if v_inv.used_at is not null or v_inv.expires_at <= now() then
    raise exception 'This invitation is invalid, expired or already used' using errcode = 'P0001';
  end if;

  select u.email, u.email_confirmed_at, u.confirmation_sent_at
    into v_email, v_confirmed, v_sent
  from auth.users u where u.id = v_uid;

  if v_inv.email is not null then
    if lower(coalesce(v_email, '')) <> lower(v_inv.email) then
      raise exception 'This invitation was issued for a different email address' using errcode = 'P0001';
    end if;
    if v_confirmed is null or v_sent is null then
      raise exception 'This invitation is restricted to a verified email address. Confirm your email address first, or ask for an unrestricted link'
        using errcode = 'P0001';
    end if;
  end if;

  insert into public.organization_members (organization_id, user_id, role, email)
  values (v_inv.organization_id, v_uid, v_inv.role, v_email)
  on conflict (organization_id, user_id) do nothing;

  update public.organization_invites
  set used_at = now(), used_by = v_uid
  where id = v_inv.id;

  return v_inv.organization_id;
end;
$$;

-- The result shape changes, which create or replace cannot do.
drop function public.invite_preview(text);

create function public.invite_preview(p_token text)
returns table (
  organization_id uuid,
  organization_name text,
  role text,
  expires_at timestamptz,
  email_restricted boolean,
  already_member boolean,
  email_matches boolean,
  email_verified boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  -- The organization id is disclosed only to people who are already members.
  select case when exists (select 1 from public.organization_members m
                           where m.organization_id = i.organization_id and m.user_id = (select auth.uid()))
              then o.id end,
         o.name, i.role, i.expires_at,
         i.email is not null,
         exists (select 1 from public.organization_members m
                 where m.organization_id = i.organization_id and m.user_id = (select auth.uid())),
         i.email is null or lower(i.email) = lower(coalesce(u.email, '')),
         u.email_confirmed_at is not null and u.confirmation_sent_at is not null
  from public.organization_invites i
  join public.organizations o on o.id = i.organization_id
  left join auth.users u on u.id = (select auth.uid())
  where (select auth.uid()) is not null
    and p_token is not null
    and char_length(p_token) between 32 and 128
    and i.token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex')
    and i.used_at is null
    and i.expires_at > now();
$$;

revoke all on function public.accept_invite(text) from public, anon;
revoke all on function public.invite_preview(text) from public, anon;
grant execute on function public.accept_invite(text) to authenticated;
grant execute on function public.invite_preview(text) to authenticated;

-- Hosted tenant-isolation and authorization check for ATS 2.0 (Phase 1).
-- Run in the Supabase SQL editor (or via MCP execute_sql) on a project where the migrations are applied.
-- Everything runs inside one transaction that is deliberately rolled back by the final RAISE,
-- so no test users, organizations or invitations are left behind. Results appear in the error message.
-- Synthetic users only; no real accounts are read or modified.
do $$
declare
  u_oa  uuid := 'a0000000-0000-4000-8000-0000000000a1';  -- owner A
  u_aa  uuid := 'a0000000-0000-4000-8000-0000000000a2';  -- admin A
  u_ra  uuid := 'a0000000-0000-4000-8000-0000000000a3';  -- recruiter A
  u_rv  uuid := 'a0000000-0000-4000-8000-0000000000a4';  -- reviewer A
  u_va  uuid := 'a0000000-0000-4000-8000-0000000000a5';  -- viewer A
  u_ob  uuid := 'b0000000-0000-4000-8000-0000000000b1';  -- owner B
  u_out uuid := 'c0000000-0000-4000-8000-0000000000c1';  -- verified outsider
  u_imp uuid := 'c0000000-0000-4000-8000-0000000000c2';  -- auto-confirmed impostor of victim@example.com
  u_vic uuid := 'c0000000-0000-4000-8000-0000000000c3';  -- verified owner of victim2@example.com
  o_a uuid; o_b uuid; n int; ids uuid[]; r text[] := '{}'; x uuid; who uuid;
  tok      text := 'Hosted-check-token-0123456789-abcdefghijklmnop';
  tok_rest text := 'Hosted-check-restricted-0123456789-abcdefghij';
  tok_rst2 text := 'Hosted-check-restricted2-0123456789-abcdefghi';
  tok_exp  text := 'Hosted-check-expired-0123456789-abcdefghijklm';
  tok_mem  text := 'Hosted-check-member-0123456789-abcdefghijklmn';
begin
  insert into auth.users (id, email, email_confirmed_at, confirmation_sent_at) values
    (u_oa, 'owner-a@example.com', now(), now()), (u_aa, 'admin-a@example.com', now(), now()),
    (u_ra, 'recruiter-a@example.com', now(), now()), (u_rv, 'reviewer-a@example.com', now(), now()),
    (u_va, 'viewer-a@example.com', now(), now()), (u_ob, 'owner-b@example.com', now(), now()),
    (u_out, 'outsider@example.com', now(), now()),
    (u_imp, 'victim@example.com', now(), null),           -- "Confirm email" off: confirmed at sign-up, no email sent
    (u_vic, 'victim2@example.com', now(), now());

  perform set_config('request.jwt.claims', json_build_object('sub', u_oa, 'role', 'authenticated')::text, true);
  set local role authenticated;
  o_a := public.create_organization('Hosted Org A', 'corporate');
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', u_ob, 'role', 'authenticated')::text, true);
  set local role authenticated;
  o_b := public.create_organization('Hosted Org B', 'campus');
  reset role;
  insert into public.organization_members (organization_id, user_id, role) values
    (o_a, u_aa, 'admin'), (o_a, u_ra, 'recruiter'), (o_a, u_rv, 'reviewer'), (o_a, u_va, 'viewer');
  insert into public.organization_invites (organization_id, role, email, token_hash, created_at, expires_at, created_by) values
    (o_a, 'recruiter', null, encode(sha256(convert_to(tok, 'UTF8')), 'hex'), now(), now() + interval '7 days', u_oa),
    (o_a, 'reviewer', 'victim@example.com', encode(sha256(convert_to(tok_rest, 'UTF8')), 'hex'), now(), now() + interval '7 days', u_oa),
    (o_a, 'reviewer', 'victim2@example.com', encode(sha256(convert_to(tok_rst2, 'UTF8')), 'hex'), now(), now() + interval '7 days', u_oa),
    (o_a, 'viewer', null, encode(sha256(convert_to(tok_exp, 'UTF8')), 'hex'), now() - interval '3 days', now() - interval '1 day', u_oa),
    (o_a, 'admin', null, encode(sha256(convert_to(tok_mem, 'UTF8')), 'hex'), now(), now() + interval '7 days', u_oa);

  -- 1. Cross-tenant isolation, for every role in Org A
  foreach who in array array[u_oa, u_aa, u_ra, u_rv, u_va] loop
    perform set_config('request.jwt.claims', json_build_object('sub', who, 'role', 'authenticated')::text, true);
    set local role authenticated;
    select array_agg(id) into ids from public.organizations;
    r := r || case when ids = array[o_a] then 'PASS ' || right(who::text, 2) || ' sees only Org A' else 'FAIL ' || right(who::text, 2) || ' sees ' || coalesce(ids::text, 'none') end;
    select count(*) into n from public.organization_members where organization_id = o_b;
    r := r || case when n = 0 then 'PASS ' || right(who::text, 2) || ' cannot read Org B members' else 'FAIL ' || right(who::text, 2) || ' read Org B members' end;
    update public.organizations set name = 'pwned' where id = o_b; get diagnostics n = row_count;
    r := r || case when n = 0 then 'PASS ' || right(who::text, 2) || ' UPDATE Org B: 0 rows' else 'FAIL ' || right(who::text, 2) || ' updated Org B' end;
    delete from public.organization_members where organization_id = o_b; get diagnostics n = row_count;
    r := r || case when n = 0 then 'PASS ' || right(who::text, 2) || ' DELETE Org B members: 0 rows' else 'FAIL ' || right(who::text, 2) || ' deleted Org B members' end;
    reset role;
  end loop;

  -- 2. Owner A cannot write into Org B by any route
  perform set_config('request.jwt.claims', json_build_object('sub', u_oa, 'role', 'authenticated')::text, true);
  set local role authenticated;
  delete from public.organizations where id = o_b; get diagnostics n = row_count;
  r := r || case when n = 0 then 'PASS owner A DELETE Org B: 0 rows' else 'FAIL owner A deleted Org B' end;
  begin
    insert into public.organization_invites (organization_id, role, token_hash, expires_at, created_by)
    values (o_b, 'viewer', encode(sha256('x'::bytea), 'hex'), now() + interval '1 day', u_oa);
    r := r || 'FAIL owner A inserted invite into Org B'::text;
  exception when others then r := r || ('PASS owner A invite into Org B denied: ' || sqlerrm); end;
  begin
    insert into public.organization_members (organization_id, user_id, role) values (o_b, u_oa, 'owner');
    r := r || 'FAIL owner A joined Org B by direct insert'::text;
  exception when others then r := r || ('PASS direct membership insert denied: ' || sqlerrm); end;
  begin
    update public.organization_members set organization_id = o_b where user_id = u_va;
    r := r || 'FAIL membership row moved to Org B'::text;
  exception when others then r := r || ('PASS moving a membership row denied: ' || sqlerrm); end;
  begin
    perform token_hash from public.organization_invites;
    r := r || 'FAIL token_hash readable'::text;
  exception when others then r := r || ('PASS token_hash unreadable: ' || sqlerrm); end;
  begin
    update public.organization_invites set used_at = null, expires_at = now() + interval '30 days' where organization_id = o_a;
    r := r || 'FAIL invite expiry/used columns writable'::text;
  exception when others then r := r || ('PASS invite used/expiry columns not writable: ' || sqlerrm); end;
  r := r || case when private.has_role(o_b, array['owner','admin','recruiter','reviewer','viewer']) then 'FAIL has_role true for Org B' else 'PASS has_role false for a foreign org' end;
  begin
    update public.organization_members set role = 'admin' where organization_id = o_a and user_id = u_oa;
    r := r || 'FAIL sole owner demoted'::text;
  exception when others then r := r || ('PASS sole owner cannot be demoted: ' || sqlerrm); end;
  begin
    delete from public.organization_members where organization_id = o_a and user_id = u_oa;
    r := r || 'FAIL last owner removed'::text;
  exception when others then r := r || ('PASS last owner cannot leave: ' || sqlerrm); end;
  reset role;

  -- 3. Role matrix inside Org A
  perform set_config('request.jwt.claims', json_build_object('sub', u_aa, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin
    insert into public.organization_invites (organization_id, role, token_hash, expires_at, created_by)
    values (o_a, 'admin', encode(sha256('y'::bytea), 'hex'), now() + interval '1 day', u_aa);
    r := r || 'FAIL admin invited an admin'::text;
  exception when others then r := r || ('PASS admin cannot invite admins: ' || sqlerrm); end;
  update public.organization_members set role = 'viewer' where organization_id = o_a and user_id = u_oa; get diagnostics n = row_count;
  r := r || case when n = 0 then 'PASS admin cannot demote the owner' else 'FAIL admin demoted owner' end;
  update public.organization_members set role = 'admin' where organization_id = o_a and user_id = u_aa; get diagnostics n = row_count;
  r := r || case when n = 0 then 'PASS admin cannot promote to admin' else 'FAIL admin self-promoted' end;
  update public.organization_members set role = 'reviewer' where organization_id = o_a and user_id = u_va; get diagnostics n = row_count;
  r := r || case when n = 1 then 'PASS admin can move viewer to reviewer (positive control)' else 'FAIL admin could not manage a viewer' end;
  update public.organization_members set role = 'viewer' where organization_id = o_a and user_id = u_va;
  delete from public.organizations where id = o_a; get diagnostics n = row_count;
  r := r || case when n = 0 then 'PASS admin cannot delete the organization' else 'FAIL admin deleted the organization' end;
  reset role;

  foreach who in array array[u_ra, u_rv, u_va] loop
    perform set_config('request.jwt.claims', json_build_object('sub', who, 'role', 'authenticated')::text, true);
    set local role authenticated;
    select count(*) into n from public.organization_invites;
    r := r || case when n = 0 then 'PASS ' || right(who::text, 2) || ' cannot see invites' else 'FAIL ' || right(who::text, 2) || ' sees invites' end;
    begin
      insert into public.organization_invites (organization_id, role, token_hash, expires_at, created_by)
      values (o_a, 'viewer', encode(sha256(convert_to(who::text, 'UTF8')), 'hex'), now() + interval '1 day', who);
      r := r || ('FAIL ' || right(who::text, 2) || ' created an invite');
    exception when others then r := r || ('PASS ' || right(who::text, 2) || ' cannot invite: ' || sqlerrm); end;
    update public.organization_members set role = 'admin' where organization_id = o_a and user_id = who; get diagnostics n = row_count;
    r := r || case when n = 0 then 'PASS ' || right(who::text, 2) || ' cannot self-promote' else 'FAIL ' || right(who::text, 2) || ' self-promoted' end;
    update public.organizations set name = 'renamed' where id = o_a; get diagnostics n = row_count;
    r := r || case when n = 0 then 'PASS ' || right(who::text, 2) || ' cannot rename' else 'FAIL ' || right(who::text, 2) || ' renamed' end;
    delete from public.organization_members where organization_id = o_a and user_id = u_aa; get diagnostics n = row_count;
    r := r || case when n = 0 then 'PASS ' || right(who::text, 2) || ' cannot remove an admin' else 'FAIL ' || right(who::text, 2) || ' removed an admin' end;
    reset role;
  end loop;

  -- 4. Invitation lifecycle
  perform set_config('request.jwt.claims', json_build_object('sub', u_aa, 'role', 'authenticated')::text, true);
  set local role authenticated;
  x := public.accept_invite(tok_mem);   -- admin-role invite opened by an existing member
  reset role;
  select count(*) into n from public.organization_invites where token_hash = encode(sha256(convert_to(tok_mem, 'UTF8')), 'hex') and used_at is null;
  r := r || case when x = o_a and n = 1 then 'PASS existing member: invite not consumed' else 'FAIL existing member consumed invite' end;
  select count(*) into n from public.organization_members where organization_id = o_a and user_id = u_aa and role = 'admin';
  r := r || case when n = 1 then 'PASS existing member role unchanged by invite' else 'FAIL invite changed an existing role' end;

  perform set_config('request.jwt.claims', json_build_object('sub', u_imp, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin
    perform public.accept_invite(tok_rest);
    r := r || 'FAIL auto-confirmed impostor claimed email-restricted invite'::text;
  exception when others then r := r || ('PASS impostor blocked: ' || sqlerrm); end;
  begin
    perform public.accept_invite(tok_exp);
    r := r || 'FAIL expired invite accepted'::text;
  exception when others then r := r || ('PASS expired invite rejected: ' || sqlerrm); end;
  select count(*) into n from public.invite_preview('not-a-real-token-0123456789-abcdefghijklmnopq');
  r := r || case when n = 0 then 'PASS unknown token previews nothing' else 'FAIL unknown token previewed' end;
  reset role;

  perform set_config('request.jwt.claims', json_build_object('sub', u_out, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin
    perform public.accept_invite(tok_rst2);
    r := r || 'FAIL wrong email accepted restricted invite'::text;
  exception when others then r := r || ('PASS wrong email rejected: ' || sqlerrm); end;
  select count(*) into n from public.organizations;
  r := r || case when n = 0 then 'PASS outsider sees no organizations' else 'FAIL outsider sees organizations' end;
  perform public.accept_invite(tok);
  select count(*) into n from public.organization_members where organization_id = o_a and user_id = u_out and role = 'recruiter';
  r := r || case when n = 1 then 'PASS unrestricted invite grants exactly the invited role' else 'FAIL invite role mismatch' end;
  select count(*) into n from public.organizations where id = o_b;
  r := r || case when n = 0 then 'PASS invitee still cannot see Org B' else 'FAIL invitee sees Org B' end;
  reset role;

  perform set_config('request.jwt.claims', json_build_object('sub', u_vic, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.accept_invite(tok_rst2);
  select count(*) into n from public.organization_members where organization_id = o_a and user_id = u_vic and role = 'reviewer';
  r := r || case when n = 1 then 'PASS verified owner of the address accepts restricted invite' else 'FAIL verified user could not accept' end;
  reset role;

  perform set_config('request.jwt.claims', json_build_object('sub', u_ob, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin
    perform public.accept_invite(tok);
    r := r || 'FAIL used invite accepted twice'::text;
  exception when others then r := r || ('PASS used invite rejected: ' || sqlerrm); end;
  select count(*) into n from public.organization_invites where organization_id = o_a;
  r := r || case when n = 0 then 'PASS owner B cannot read Org A invites' else 'FAIL owner B read Org A invites' end;
  reset role;

  -- 5. Anonymous access
  set local role anon;
  begin
    perform 1 from public.organizations;
    r := r || 'FAIL anon read organizations'::text;
  exception when others then r := r || ('PASS anon table read denied: ' || sqlerrm); end;
  begin
    perform public.create_organization('anon org');
    r := r || 'FAIL anon created organization'::text;
  exception when others then r := r || ('PASS anon cannot call create_organization: ' || sqlerrm); end;
  begin
    perform public.accept_invite(tok);
    r := r || 'FAIL anon called accept_invite'::text;
  exception when others then r := r || ('PASS anon cannot call accept_invite: ' || sqlerrm); end;
  begin
    perform * from public.invite_preview(tok);
    r := r || 'FAIL anon called invite_preview'::text;
  exception when others then r := r || ('PASS anon cannot call invite_preview: ' || sqlerrm); end;
  begin
    perform private.has_role(o_a, array['owner']);
    r := r || 'FAIL anon called private helper'::text;
  exception when others then r := r || ('PASS anon cannot call private helpers: ' || sqlerrm); end;
  reset role;

  -- 6. Owner deletion cascades only within the owner's organization
  perform set_config('request.jwt.claims', json_build_object('sub', u_oa, 'role', 'authenticated')::text, true);
  set local role authenticated;
  delete from public.organizations where id = o_a; get diagnostics n = row_count;
  reset role;
  select count(*) into n from public.organization_members where organization_id = o_a;
  r := r || case when n = 0 then 'PASS owner delete cascades memberships' else 'FAIL memberships orphaned' end;
  select count(*) into n from public.organization_members where organization_id = o_b;
  r := r || case when n = 1 then 'PASS Org B untouched by Org A deletion' else 'FAIL Org B affected' end;

  raise exception E'HOSTED RESULTS (rolled back, nothing persisted): % checks, % failed\n%',
    cardinality(r), (select count(*) from unnest(r) t where t like 'FAIL%'), array_to_string(r, E'\n');
end $$;

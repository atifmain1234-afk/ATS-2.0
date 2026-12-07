-- Hosted tenant-isolation check for ATS 2.0 (Phase 1).
-- Run in the Supabase SQL editor (or via MCP execute_sql) on a project where the migrations are applied.
-- Everything runs inside one transaction that is deliberately rolled back by the final RAISE,
-- so no test users or organizations are left behind. The results appear in the error message.
-- Last run: 2026-12-08 on project mntjexxluididyuemoiv (ap-south-1): 21/21 PASS.
do $$
declare
  u_oa uuid := 'a0000000-0000-4000-8000-0000000000a1';
  u_aa uuid := 'a0000000-0000-4000-8000-0000000000a2';
  u_va uuid := 'a0000000-0000-4000-8000-0000000000a5';
  u_ob uuid := 'b0000000-0000-4000-8000-0000000000b1';
  u_out uuid := 'c0000000-0000-4000-8000-0000000000c1';
  o_a uuid; o_b uuid; n int; ids uuid[]; r text[] := '{}';
  tok text := 'Hosted-check-token-0123456789-abcdefghijklmnop';
begin
  insert into auth.users (id, email) values
    (u_oa, 'owner-a@example.com'), (u_aa, 'admin-a@example.com'), (u_va, 'viewer-a@example.com'),
    (u_ob, 'owner-b@example.com'), (u_out, 'outsider@example.com');

  perform set_config('request.jwt.claims', json_build_object('sub', u_oa, 'role', 'authenticated')::text, true);
  set local role authenticated;
  o_a := public.create_organization('Hosted Org A', 'corporate');
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', u_ob, 'role', 'authenticated')::text, true);
  set local role authenticated;
  o_b := public.create_organization('Hosted Org B', 'campus');
  reset role;
  insert into public.organization_members (organization_id, user_id, role) values (o_a, u_aa, 'admin'), (o_a, u_va, 'viewer');

  perform set_config('request.jwt.claims', json_build_object('sub', u_oa, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select array_agg(id) into ids from public.organizations;
  r := r || case when ids = array[o_a] then 'PASS owner A sees only Org A' else 'FAIL owner A sees ' || coalesce(ids::text,'none') end;
  select count(*) into n from public.organization_members where organization_id = o_b;
  r := r || case when n = 0 then 'PASS owner A cannot read Org B members' else 'FAIL owner A read Org B members' end;
  update public.organizations set name = 'pwned' where id = o_b; get diagnostics n = row_count;
  r := r || case when n = 0 then 'PASS owner A UPDATE on Org B affected 0 rows' else 'FAIL owner A updated Org B' end;
  delete from public.organizations where id = o_b; get diagnostics n = row_count;
  r := r || case when n = 0 then 'PASS owner A DELETE on Org B affected 0 rows' else 'FAIL owner A deleted Org B' end;
  begin
    insert into public.organization_invites (organization_id, role, token_hash, expires_at, created_by)
    values (o_b, 'viewer', encode(sha256('x'::bytea), 'hex'), now() + interval '1 day', u_oa);
    r := r || 'FAIL owner A inserted invite into Org B'::text;
  exception when others then r := r || ('PASS owner A INSERT invite into Org B denied: ' || sqlerrm); end;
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
  insert into public.organization_invites (organization_id, role, token_hash, expires_at, created_by)
  values (o_a, 'recruiter', encode(sha256(convert_to(tok, 'UTF8')), 'hex'), now() + interval '7 days', u_oa);
  begin
    delete from public.organization_members where organization_id = o_a and user_id = u_oa;
    r := r || 'FAIL last owner removed'::text;
  exception when others then r := r || ('PASS last owner protected: ' || sqlerrm); end;
  reset role;

  perform set_config('request.jwt.claims', json_build_object('sub', u_ob, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select array_agg(id) into ids from public.organizations;
  r := r || case when ids = array[o_b] then 'PASS owner B sees only Org B' else 'FAIL owner B sees ' || coalesce(ids::text,'none') end;
  select count(*) into n from public.organization_invites where organization_id = o_a;
  r := r || case when n = 0 then 'PASS owner B cannot read Org A invites' else 'FAIL owner B read Org A invites' end;
  reset role;

  perform set_config('request.jwt.claims', json_build_object('sub', u_va, 'role', 'authenticated')::text, true);
  set local role authenticated;
  update public.organizations set name = 'viewer rename' where id = o_a; get diagnostics n = row_count;
  r := r || case when n = 0 then 'PASS viewer cannot rename organization' else 'FAIL viewer renamed organization' end;
  select count(*) into n from public.organization_invites;
  r := r || case when n = 0 then 'PASS viewer cannot see invites' else 'FAIL viewer sees invites' end;
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', u_aa, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin
    insert into public.organization_invites (organization_id, role, token_hash, expires_at, created_by)
    values (o_a, 'admin', encode(sha256('y'::bytea), 'hex'), now() + interval '1 day', u_aa);
    r := r || 'FAIL admin invited an admin'::text;
  exception when others then r := r || ('PASS admin cannot invite admins: ' || sqlerrm); end;
  update public.organization_members set role = 'viewer' where organization_id = o_a and user_id = u_oa; get diagnostics n = row_count;
  r := r || case when n = 0 then 'PASS admin cannot demote the owner' else 'FAIL admin demoted owner' end;
  reset role;

  perform set_config('request.jwt.claims', json_build_object('sub', u_out, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select count(*) into n from public.organizations;
  r := r || case when n = 0 then 'PASS outsider sees no organizations' else 'FAIL outsider sees organizations' end;
  perform public.accept_invite(tok);
  select count(*) into n from public.organizations where id = o_a;
  r := r || case when n = 1 then 'PASS valid invite grants Org A only' else 'FAIL invite did not grant access' end;
  select count(*) into n from public.organizations where id = o_b;
  r := r || case when n = 0 then 'PASS invitee still cannot see Org B' else 'FAIL invitee sees Org B' end;
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', u_ob, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin
    perform public.accept_invite(tok);
    r := r || 'FAIL used invite accepted twice'::text;
  exception when others then r := r || ('PASS used invite rejected: ' || sqlerrm); end;
  reset role;

  set local role anon;
  begin
    perform 1 from public.organizations;
    r := r || 'FAIL anon read organizations'::text;
  exception when others then r := r || ('PASS anon denied: ' || sqlerrm); end;
  begin
    perform public.create_organization('anon org');
    r := r || 'FAIL anon created organization'::text;
  exception when others then r := r || ('PASS anon cannot call RPC: ' || sqlerrm); end;
  reset role;

  raise exception E'HOSTED RESULTS (rolled back, nothing persisted):\n%', array_to_string(r, E'\n');
end $$;

-- Hosted check for the Milestone 3 schema (forensic reports, AI insights, quota, audit, deletion, export log).
-- Run after 20261207234506_evaluation_integrity and 20261207234600_forensics_ai_audit are applied. Everything is
-- rolled back by the final RAISE; synthetic data only.
do $$
declare
  u_o uuid := 'a2000000-0000-4000-8000-0000000000a1'; u_r uuid := 'a2000000-0000-4000-8000-0000000000a3';
  u_v uuid := 'a2000000-0000-4000-8000-0000000000a5'; u_b uuid := 'b2000000-0000-4000-8000-0000000000b1';
  o_a uuid; o_b uuid; v_a uuid; c_a uuid; app_a uuid; k text; payload text; sig text; n int; ok boolean; r text[] := '{}';
  rubric jsonb := '{"kind":"role","preset":"software","title":"T","required":["SQL"],"preferred":[],"items":[
    {"id":"technical_skills","label":"Skills","max":50,"assess":"auto"},{"id":"project_evidence","label":"Projects","max":50,"assess":"auto"}]}';
begin
  insert into auth.users (id, email, email_confirmed_at, confirmation_sent_at) values
    (u_o, 'm3-owner@example.com', now(), now()), (u_r, 'm3-recruiter@example.com', now(), now()), (u_v, 'm3-viewer@example.com', now(), now()), (u_b, 'm3-other@example.com', now(), now());
  perform set_config('request.jwt.claims', json_build_object('sub', u_o, 'role', 'authenticated')::text, true);
  set local role authenticated; o_a := public.create_organization('M3 Hosted A', 'corporate'); reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', u_b, 'role', 'authenticated')::text, true);
  set local role authenticated; o_b := public.create_organization('M3 Hosted B', 'campus'); reset role;
  insert into public.organization_members (organization_id, user_id, role) values (o_a, u_r, 'recruiter'), (o_a, u_v, 'viewer');
  perform set_config('request.jwt.claims', json_build_object('sub', u_r, 'role', 'authenticated')::text, true);
  set local role authenticated;
  v_a := public.create_vacancy(o_a, 'M3 vacancy', '', rubric);
  insert into public.candidates (organization_id, full_name) values (o_a, 'Synthetic') returning id into c_a;
  insert into public.applications (organization_id, vacancy_id, candidate_id) values (o_a, v_a, c_a) returning id into app_a;
  reset role;
  select value into k from private.app_secrets where name = 'evaluation_signing_key';
  r := r || case when k is not null and char_length(k) >= 32 then 'PASS signing key generated in the database' else 'FAIL no signing key' end;

  -- forensic report through the signed function only
  payload := jsonb_build_object('v', 1, 'kind', 'verification', 'actor', u_r, 'issued_at', (extract(epoch from now()) * 1000)::bigint, 'nonce', gen_random_uuid(),
    'candidate_id', c_a, 'repo_url', 'https://github.com/synthetic/repo', 'status', 'completed', 'commit_sha', repeat('a', 40), 'engine_version', 'hosted',
    'findings', jsonb_build_array(jsonb_build_object('claim', 'Built an API', 'status', 'Supported', 'files', jsonb_build_array('src/api.ts'))), 'evidenced_skills', jsonb_build_array('SQL'))::text;
  sig := encode(private.hmac_sha256(convert_to(k, 'UTF8'), convert_to(payload, 'UTF8')), 'hex');
  perform set_config('request.jwt.claims', json_build_object('sub', u_r, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin insert into public.repository_verifications (organization_id, candidate_id, repo_url, status, engine_version, nonce) values (o_a, c_a, 'https://github.com/a/b', 'failed', 'x', gen_random_uuid()); r := r || 'FAIL direct forensic write'::text;
  exception when others then r := r || ('PASS direct forensic writes refused: ' || sqlerrm); end;
  begin perform public.record_verification(payload, repeat('1', 64)); r := r || 'FAIL forged forensic report accepted'::text;
  exception when others then r := r || ('PASS forged forensic report rejected: ' || sqlerrm); end;
  perform public.record_verification(payload, sig);
  r := r || 'PASS signed forensic report recorded'::text;
  ok := public.take_ai_quota(o_a);
  r := r || case when ok then 'PASS AI quota granted to a recruiter' else 'FAIL AI quota' end;
  perform public.log_export(o_a, v_a, 'csv');
  r := r || 'PASS export logged'::text;
  delete from public.candidates where id = c_a; get diagnostics n = row_count;
  r := r || case when n = 0 then 'PASS recruiter cannot delete candidates' else 'FAIL recruiter deleted a candidate' end;
  select count(*) into n from public.audit_events where organization_id = o_a;
  r := r || case when n = 0 then 'PASS recruiter cannot read audit history' else 'FAIL recruiter read audit history' end;
  reset role;

  perform set_config('request.jwt.claims', json_build_object('sub', u_v, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin perform public.take_ai_quota(o_a); r := r || 'FAIL viewer used AI quota'::text;
  exception when others then r := r || ('PASS viewer cannot use AI quota: ' || sqlerrm); end;
  select count(*) into n from public.repository_verifications where organization_id = o_a;
  r := r || case when n = 1 then 'PASS members can read forensic reports' else 'FAIL viewer sees ' || n end;
  reset role;

  perform set_config('request.jwt.claims', json_build_object('sub', u_b, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select (select count(*) from public.repository_verifications where organization_id = o_a) + (select count(*) from public.ai_insights where organization_id = o_a)
       + (select count(*) from public.audit_events where organization_id = o_a) into n;
  r := r || case when n = 0 then 'PASS other organization reads nothing' else 'FAIL other organization read ' || n end;
  reset role;

  perform set_config('request.jwt.claims', json_build_object('sub', u_o, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select count(*) into n from public.audit_events where organization_id = o_a and entity in ('repository_verifications', 'candidates', 'vacancies') ;
  r := r || case when n >= 3 then 'PASS owner reads audit history (' || n || ' events)' else 'FAIL audit events missing' end;
  delete from public.candidates where id = c_a; get diagnostics n = row_count;
  r := r || case when n = 1 then 'PASS owner deleted the candidate' else 'FAIL owner could not delete' end;
  select count(*) into n from public.repository_verifications where organization_id = o_a;
  r := r || case when n = 0 then 'PASS derived forensic reports removed with the candidate' else 'FAIL reports left behind' end;
  reset role;

  select count(*) into n from unnest(r) x where x like 'FAIL%';
  raise exception E'HOSTED M3 RESULTS (rolled back, nothing persisted): % checks, % failed\n%', array_length(r, 1), n, array_to_string(r, E'\n');
end $$;

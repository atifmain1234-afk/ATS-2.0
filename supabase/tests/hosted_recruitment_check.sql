-- Hosted authorization and isolation check for the Milestone 2 recruitment schema and private storage.
-- Run on the hosted project after 20261207224753_recruitment_core is applied (Supabase SQL editor or MCP execute_sql).
-- Everything runs in one transaction that the final RAISE rolls back: no users, organizations, vacancies,
-- candidates or storage rows are left behind. Synthetic data only. Results are in the error message.
do $$
declare
  u_oa uuid := 'a1000000-0000-4000-8000-0000000000a1'; u_ra uuid := 'a1000000-0000-4000-8000-0000000000a3';
  u_rv uuid := 'a1000000-0000-4000-8000-0000000000a4'; u_va uuid := 'a1000000-0000-4000-8000-0000000000a5';
  u_ob uuid := 'b1000000-0000-4000-8000-0000000000b1';
  o_a uuid; o_b uuid; v_a uuid; v_b uuid; rv_a uuid; c_a uuid; c_b uuid; app_a uuid; app_b uuid; d_a uuid := gen_random_uuid();
  rubric jsonb := '{"kind":"role","preset":"software","title":"T","required":["React"],"preferred":[],"items":[
    {"id":"technical_skills","label":"Skills","max":60,"assess":"auto"},{"id":"practical","label":"Task","max":40,"assess":"human"}]}';
  n int; who uuid; r text[] := '{}'; ok boolean; payload text; sig text;
begin
  insert into auth.users (id, email, email_confirmed_at, confirmation_sent_at) values
    (u_oa, 'm2-owner-a@example.com', now(), now()), (u_ra, 'm2-recruiter-a@example.com', now(), now()),
    (u_rv, 'm2-reviewer-a@example.com', now(), now()), (u_va, 'm2-viewer-a@example.com', now(), now()),
    (u_ob, 'm2-owner-b@example.com', now(), now());
  perform set_config('request.jwt.claims', json_build_object('sub', u_oa, 'role', 'authenticated')::text, true);
  set local role authenticated; o_a := public.create_organization('M2 Hosted Org A', 'corporate'); reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', u_ob, 'role', 'authenticated')::text, true);
  set local role authenticated; o_b := public.create_organization('M2 Hosted Org B', 'campus');
  v_b := public.create_vacancy(o_b, 'B vacancy', '', rubric);
  insert into public.candidates (organization_id, full_name, email) values (o_b, 'B person', 'b-person@example.com') returning id into c_b;
  insert into public.applications (organization_id, vacancy_id, candidate_id) values (o_b, v_b, c_b) returning id into app_b;
  reset role;
  insert into public.organization_members (organization_id, user_id, role) values (o_a, u_ra, 'recruiter'), (o_a, u_rv, 'reviewer'), (o_a, u_va, 'viewer');

  -- 1. Who may create vacancies
  foreach who in array array[u_rv, u_va] loop
    perform set_config('request.jwt.claims', json_build_object('sub', who, 'role', 'authenticated')::text, true);
    begin set local role authenticated; perform public.create_vacancy(o_a, 'Not allowed', '', rubric); reset role; r := r || ('FAIL ' || right(who::text, 2) || ' created a vacancy');
    exception when others then reset role; r := r || ('PASS ' || right(who::text, 2) || ' cannot create a vacancy'); end;
  end loop;
  perform set_config('request.jwt.claims', json_build_object('sub', u_ra, 'role', 'authenticated')::text, true);
  set local role authenticated;
  v_a := public.create_vacancy(o_a, 'A vacancy', 'React', rubric);
  select current_rubric_version_id into rv_a from public.vacancies where id = v_a;
  r := r || case when rv_a is not null then 'PASS recruiter created a vacancy with rubric v1' else 'FAIL no rubric version' end;
  begin perform public.create_rubric_version(v_a, '{"kind":"role","preset":"software","title":"T","required":[],"preferred":[],"items":[{"id":"technical_skills","label":"S","max":99,"assess":"auto"}]}'); r := r || 'FAIL invalid rubric accepted'::text;
  exception when others then r := r || ('PASS invalid rubric rejected: ' || sqlerrm); end;
  insert into public.candidates (organization_id, full_name, email) values (o_a, 'A person', 'a-person@example.com') returning id into c_a;
  insert into public.applications (organization_id, vacancy_id, candidate_id) values (o_a, v_a, c_a) returning id into app_a;
  insert into public.candidate_documents (id, organization_id, vacancy_id, storage_path, file_name, size_bytes, sha256)
    values (d_a, o_a, v_a, o_a || '/' || v_a || '/' || d_a || '.pdf', 'cv.pdf', 100, repeat('a', 64));
  begin insert into public.applications (organization_id, vacancy_id, candidate_id) values (o_a, v_a, c_b); r := r || 'FAIL linked Org B candidate'::text;
  exception when others then r := r || ('PASS cannot link Org B candidate: ' || sqlerrm); end;

  -- 2. Storage: uploads only to a registered path, by uploaders of that organization
  begin insert into storage.objects (bucket_id, name) values ('resumes', o_a || '/' || v_a || '/' || gen_random_uuid() || '.pdf'); r := r || 'FAIL unregistered path accepted'::text;
  exception when others then r := r || ('PASS unregistered storage path rejected: ' || sqlerrm); end;
  begin insert into storage.objects (bucket_id, name) values ('resumes', o_a || '/' || v_a || '/' || d_a || '.pdf'); r := r || 'PASS recruiter uploaded to the registered path'::text;
  exception when others then r := r || ('FAIL registered upload refused: ' || sqlerrm); end;
  reset role;
  foreach who in array array[u_va, u_ob] loop
    perform set_config('request.jwt.claims', json_build_object('sub', who, 'role', 'authenticated')::text, true);
    begin set local role authenticated; insert into storage.objects (bucket_id, name) values ('resumes', o_a || '/' || v_a || '/' || gen_random_uuid() || '.pdf'); reset role; r := r || ('FAIL ' || right(who::text, 2) || ' uploaded');
    exception when others then reset role; r := r || ('PASS ' || right(who::text, 2) || ' cannot upload'); end;
    set local role authenticated;
    select count(*) into n from storage.objects where bucket_id = 'resumes' and name like o_a || '/%';
    reset role;
    r := r || case when (who = u_va and n = 1) or (who = u_ob and n = 0) then 'PASS ' || right(who::text, 2) || ' sees ' || n || ' Org A file(s)' else 'FAIL ' || right(who::text, 2) || ' sees ' || n end;
  end loop;

  -- 3. Org B owner sees nothing of Org A and cannot write into it
  perform set_config('request.jwt.claims', json_build_object('sub', u_ob, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select (select count(*) from public.vacancies where organization_id = o_a) + (select count(*) from public.candidates where organization_id = o_a)
       + (select count(*) from public.candidate_documents where organization_id = o_a) + (select count(*) from public.applications where organization_id = o_a)
       + (select count(*) from public.rubric_versions where organization_id = o_a) into n;
  r := r || case when n = 0 then 'PASS Org B owner reads 0 Org A recruitment rows' else 'FAIL Org B owner read ' || n || ' rows' end;
  update public.candidates set full_name = 'x' where id = c_a; get diagnostics n = row_count;
  r := r || case when n = 0 then 'PASS Org B owner UPDATE Org A candidate: 0 rows' else 'FAIL Org B updated Org A' end;
  begin insert into public.hiring_decisions (organization_id, application_id, decision, reason) values (o_a, app_a, 'rejected', 'cross org'); r := r || 'FAIL cross-org decision'::text;
  exception when others then r := r || ('PASS cross-org decision rejected: ' || sqlerrm); end;
  reset role;

  -- 4. Evaluations, human assessments, decisions
  perform set_config('request.jwt.claims', json_build_object('sub', u_rv, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin insert into public.evaluations (organization_id, vacancy_id, application_id, rubric_version_id, engine_version, result, awarded, assessable, normalised, coverage)
    values (o_a, v_a, app_a, rv_a, '2.0.0', '{}', 10, 60, 16.67, 60); r := r || 'FAIL reviewer wrote an evaluation'::text;
  exception when others then r := r || ('PASS reviewer cannot write evaluations: ' || sqlerrm); end;
  begin insert into public.criterion_assessments (organization_id, vacancy_id, application_id, rubric_version_id, criterion_id, points, note) values (o_a, v_a, app_a, rv_a, 'practical', 30, 'good task');
    r := r || 'PASS reviewer scored a human criterion'::text;
  exception when others then r := r || ('FAIL reviewer assessment refused: ' || sqlerrm); end;
  begin insert into public.criterion_assessments (organization_id, vacancy_id, application_id, rubric_version_id, criterion_id, points, note) values (o_a, v_a, app_a, rv_a, 'technical_skills', 30, 'override');
    r := r || 'FAIL automatic criterion hand-scored'::text;
  exception when others then r := r || ('PASS automatic criterion cannot be hand-scored: ' || sqlerrm); end;
  begin insert into public.criterion_assessments (organization_id, vacancy_id, application_id, rubric_version_id, criterion_id, points, note) values (o_a, v_a, app_a, rv_a, 'practical', 41, 'too many');
    r := r || 'FAIL points above maximum accepted'::text;
  exception when others then r := r || ('PASS points above maximum rejected: ' || sqlerrm); end;
  insert into public.hiring_decisions (organization_id, application_id, decision, reason) values (o_a, app_a, 'shortlisted', 'evidence reviewed');
  reset role;
  select count(*) into n from public.hiring_decisions where application_id = app_a and previous_status = 'new' and decided_by = u_rv;
  select status = 'shortlisted' into ok from public.applications where id = app_a;
  r := r || case when n = 1 and ok then 'PASS decision recorded with previous status and attribution' else 'FAIL decision bookkeeping' end;
  -- Evaluation integrity: direct writes are refused for everyone; only signed, validated results are recorded.
  payload := jsonb_build_object('v', 1, 'kind', 'evaluation', 'actor', u_ra, 'issued_at', (extract(epoch from now()) * 1000)::bigint,
    'nonce', gen_random_uuid(), 'application_id', app_a, 'rubric_version_id', rv_a, 'engine_version', 'hosted-check', 'inputs_hash', repeat('b', 64),
    'result', jsonb_build_object('criteria', jsonb_build_array(
        jsonb_build_object('id', 'technical_skills', 'max', 60, 'assess', 'auto', 'status', 'not_available', 'points', null),
        jsonb_build_object('id', 'practical', 'max', 40, 'assess', 'human', 'status', 'scored', 'points', 30)),
      'awarded', 30, 'assessable', 40, 'coverage', 40, 'normalised', 75))::text;
  select encode(private.hmac_sha256(convert_to(s.value, 'UTF8'), convert_to(payload, 'UTF8')), 'hex') into sig from private.app_secrets s where s.name = 'evaluation_signing_key';
  perform set_config('request.jwt.claims', json_build_object('sub', u_ra, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin insert into public.evaluations (organization_id, vacancy_id, application_id, rubric_version_id, engine_version, result, awarded, assessable, normalised, coverage)
    values (o_a, v_a, app_a, rv_a, 'forged', '{}', 60, 60, 100, 60); r := r || 'FAIL recruiter wrote an evaluation directly'::text;
  exception when others then r := r || ('PASS direct evaluation writes refused: ' || sqlerrm); end;
  begin perform public.record_evaluation(payload, repeat('0', 64)); r := r || 'FAIL forged signature accepted'::text;
  exception when others then r := r || ('PASS forged signature rejected: ' || sqlerrm); end;
  begin perform public.record_evaluation(replace(payload, '"awarded": 30', '"awarded": 40'), sig); r := r || 'FAIL tampered payload accepted'::text;
  exception when others then r := r || ('PASS tampered payload rejected: ' || sqlerrm); end;
  perform public.record_evaluation(payload, sig);
  select count(*) into n from public.evaluations where application_id = app_a and signed and created_by = u_ra and normalised = 75;
  r := r || case when n = 1 then 'PASS signed evaluation recorded with provenance' else 'FAIL signed evaluation missing' end;
  begin update public.evaluations set awarded = 60 where application_id = app_a; r := r || 'FAIL evaluation edited'::text;
  exception when others then r := r || ('PASS evaluations are append-only: ' || sqlerrm); end;
  begin update public.applications set status = 'selected' where id = app_a; r := r || 'FAIL status set directly'::text;
  exception when others then r := r || ('PASS status changes only through decisions: ' || sqlerrm); end;
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', u_va, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin insert into public.hiring_decisions (organization_id, application_id, decision, reason) values (o_a, app_a, 'rejected', 'viewer'); r := r || 'FAIL viewer decided'::text;
  exception when others then r := r || ('PASS viewer cannot decide: ' || sqlerrm); end;
  reset role;

  -- 5. Anonymous access and bucket privacy
  begin set local role anon; perform 1 from public.vacancies limit 1; reset role; r := r || 'FAIL anon read vacancies'::text;
  exception when others then reset role; r := r || ('PASS anon cannot read vacancies: ' || sqlerrm); end;
  select not public into ok from storage.buckets where id = 'resumes';
  r := r || case when ok then 'PASS resumes bucket is private' else 'FAIL resumes bucket is public' end;

  select count(*) into n from unnest(r) x where x like 'FAIL%';
  raise exception E'HOSTED M2 RESULTS (rolled back, nothing persisted): % checks, % failed\n%', array_length(r, 1), n, array_to_string(r, E'\n');
end $$;

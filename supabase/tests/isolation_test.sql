-- =====================================================================
-- Sepyant tenant-isolation test
--
-- Proves that one user cannot see or change another user's data.
-- Creates two temporary test users (Alice, Bob) and Alice's project,
-- runs ~40 checks as Bob and as a signed-out visitor, then UNDOES
-- EVERYTHING. Nothing is left behind in the database.
--
-- HOW TO RUN
--   Supabase Dashboard -> SQL Editor -> New query -> paste -> Run.
--
-- READING THE RESULT
--   The SQL Editor shows the report as an ERROR on purpose: ending with
--   an error is what undoes all test data. Look for the line
--      RESULT: ALL n CHECKS PASSED
--   Any line starting with FAIL needs attention.
-- =====================================================================

do $$
declare
  a      uuid := gen_random_uuid();   -- Alice (owner)
  b      uuid := gen_random_uuid();   -- Bob (outsider)
  p      uuid := gen_random_uuid();   -- Alice's project
  v_tp   uuid;
  v_ts   uuid;
  v_tc   uuid;
  n      bigint;
  report text := '';
  passed int  := 0;
  failed int  := 0;
  t      text;

  -- tables Bob must not see anything in
  read_tables text[] := array[
    'public.projects','public.requirements','public.test_plans','public.test_scenarios',
    'public.test_cases','public.ai_conversations','public.ai_usage_log','public.audit_log',
    'public.test_plan_versions','public.test_case_versions'];
begin
  -- -------------------------------------------------------------- setup (as admin)
  insert into auth.users (id, email, aud, role)
  values (a, 'iso-alice-' || a || '@test.local', 'authenticated', 'authenticated'),
         (b, 'iso-bob-'   || b || '@test.local', 'authenticated', 'authenticated');

  insert into public.projects (id, owner_id, name) values (p, a, 'Isolation test project');
  insert into public.requirements (project_id, source_type, raw_content) values (p, 'text', 'req');
  insert into public.test_plans (project_id, content_json) values (p, '{"overview":"x"}') returning id into v_tp;
  insert into public.test_scenarios (test_plan_id, title) values (v_tp, 's') returning id into v_ts;
  insert into public.test_cases (test_scenario_id, title, expected_result) values (v_ts, 'c', 'ok') returning id into v_tc;
  update public.test_cases set title = 'c2' where id = v_tc;            -- creates a version
  update public.test_plans set content_json = '{"overview":"y"}' where id = v_tp;
  insert into public.ai_conversations (project_id, user_id, messages_json) values (p, a, '[]');
  insert into public.ai_usage_log (project_id, user_id, task_type) values (p, a, 'test');
  insert into storage.objects (bucket_id, name) values ('project-files', p || '/test.txt');

  -- -------------------------------------------------------------- sanity: Alice sees her data
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', a::text, true);
  set local role authenticated;
  foreach t in array read_tables loop
    execute format('select count(*) from %s', t) into n;
    if n > 0 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  Alice cannot see her own ' || t; end if;
  end loop;
  select count(*) into n from storage.objects where name like p || '/%';
  if n > 0 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  Alice cannot see her own file'; end if;
  reset role;

  -- -------------------------------------------------------------- Bob: read nothing
  perform set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', b::text, true);
  set local role authenticated;
  foreach t in array read_tables loop
    execute format('select count(*) from %s', t) into n;
    if n = 0 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  Bob can READ ' || t || ' (' || n || ' rows)'; end if;
  end loop;
  select count(*) into n from storage.objects where name like p || '/%';
  if n = 0 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  Bob can READ Alice''s files'; end if;
  select count(*) into n from public.profiles where id = a;
  if n = 0 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  Bob can READ Alice''s profile'; end if;

  -- -------------------------------------------------------------- Bob: change nothing
  update public.projects set name = 'hacked' where id = p;                      get diagnostics n = row_count;
  if n = 0 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  Bob can EDIT the project'; end if;
  update public.test_cases set title = 'hacked' where id = v_tc;                get diagnostics n = row_count;
  if n = 0 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  Bob can EDIT a test case'; end if;
  update public.profiles set full_name = 'hacked' where id = a;                 get diagnostics n = row_count;
  if n = 0 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  Bob can EDIT Alice''s profile'; end if;
  delete from public.test_plans where project_id = p;                           get diagnostics n = row_count;
  if n = 0 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  Bob can DELETE a test plan'; end if;
  delete from public.projects where id = p;                                     get diagnostics n = row_count;
  if n = 0 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  Bob can DELETE the project'; end if;

  -- inserts into Alice's project must be refused
  begin insert into public.requirements (project_id, source_type, raw_content) values (p, 'text', 'x');
        failed := failed + 1; report := report || E'\nFAIL  Bob can ADD a requirement';
  exception when insufficient_privilege then passed := passed + 1; end;
  begin insert into public.test_plans (project_id, content_json) values (p, '{}');
        failed := failed + 1; report := report || E'\nFAIL  Bob can ADD a test plan';
  exception when insufficient_privilege then passed := passed + 1; end;
  begin insert into public.test_scenarios (test_plan_id, title) values (v_tp, 'x');
        failed := failed + 1; report := report || E'\nFAIL  Bob can ADD a scenario';
  exception when insufficient_privilege then passed := passed + 1; end;
  begin insert into public.test_cases (test_scenario_id, title, expected_result) values (v_ts, 'x', 'x');
        failed := failed + 1; report := report || E'\nFAIL  Bob can ADD a test case';
  exception when insufficient_privilege then passed := passed + 1; end;
  begin insert into public.ai_conversations (project_id, user_id, messages_json) values (p, b, '[]');
        failed := failed + 1; report := report || E'\nFAIL  Bob can ADD a conversation';
  exception when insufficient_privilege then passed := passed + 1; end;
  begin insert into public.ai_usage_log (project_id, task_type) values (p, 'x');
        failed := failed + 1; report := report || E'\nFAIL  Bob can WRITE usage logs';
  exception when insufficient_privilege then passed := passed + 1; end;
  begin insert into public.audit_log (project_id, table_name, record_id, action) values (p, 'x', p, 'insert');
        failed := failed + 1; report := report || E'\nFAIL  Bob can WRITE the audit log';
  exception when insufficient_privilege then passed := passed + 1; end;
  begin perform public.save_generated_test_plan(p, 'x', '{"scenarios":[{"title":"s","test_cases":[]}]}'::jsonb);
        failed := failed + 1; report := report || E'\nFAIL  Bob can SAVE a test plan into Alice''s project';
  exception when insufficient_privilege then passed := passed + 1; end;
  begin insert into storage.objects (bucket_id, name) values ('project-files', p || '/bob.txt');
        failed := failed + 1; report := report || E'\nFAIL  Bob can UPLOAD into Alice''s project';
  exception when insufficient_privilege then passed := passed + 1;
            when others then report := report || E'\nINFO  storage upload check inconclusive: ' || sqlerrm; end;
  reset role;

  -- -------------------------------------------------------------- signed-out visitor
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  perform set_config('request.jwt.claim.sub', '', true);
  set local role anon;
  foreach t in array read_tables || array['public.profiles'] loop
    begin
      execute format('select count(*) from %s', t) into n;
      if n = 0 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  Visitor can READ ' || t; end if;
    exception when insufficient_privilege then passed := passed + 1;
    end;
  end loop;
  begin
    select count(*) into n from storage.objects where name like p || '/%';
    if n = 0 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  Visitor can READ files'; end if;
  exception when insufficient_privilege then passed := passed + 1;
  end;
  reset role;

  -- -------------------------------------------------------------- report + undo everything
  if failed = 0 then
    report := 'RESULT: ALL ' || passed || ' CHECKS PASSED' || report;
  else
    report := 'RESULT: ' || failed || ' FAILED, ' || passed || ' passed' || report;
  end if;
  raise exception using
    message = report,
    hint    = 'This error is intentional: it undoes all test data. Nothing was saved.';
end;
$$;

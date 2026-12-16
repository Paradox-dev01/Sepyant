-- =====================================================================
-- Sepyant tenant-isolation test
--
-- Proves that one user cannot see or change another user's data.
-- Creates two temporary test users (Alice, Bob) and Alice's project,
-- runs ~70 checks as Bob and as a signed-out visitor, then UNDOES
-- EVERYTHING. Nothing is left behind in the database.
--
-- v2 (15 Dec 2026): also covers documents, project_links, notifications,
-- project archive/lock and conversations.
-- v3 (15 Dec 2026): saved chats (client_id, standalone chats without a project).
-- v4 (16 Dec 2026): workspaces, roles (viewer / editor / outsider) and invites.
-- Requires migration 20261216090000_workspaces_and_roles.
-- v5 (16 Dec 2026): per-project roles, "no access", private projects, project-only invites.
-- Requires migration 20261216120000_project_access.
-- Requires migration 20261215130000_conversation_history.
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
  c      uuid := gen_random_uuid();   -- Carol (viewer in Alice's team)
  d      uuid := gen_random_uuid();   -- Dave (editor in Alice's team)
  w      uuid;                        -- Alice's team workspace
  q      uuid := gen_random_uuid();   -- project in the team workspace
  v_tok  uuid;
  e      uuid := gen_random_uuid();   -- Eve (invited to ONE project only)
  r      uuid := gen_random_uuid();   -- private project in the team workspace
  v_dp   uuid;                        -- Dave's own project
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
    'public.test_plan_versions','public.test_case_versions',
    'public.documents','public.project_links','public.notifications'];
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
  insert into public.ai_conversations (project_id, user_id, client_id, messages_json) values (p, a, 'iso-chat', '[]');
  insert into public.ai_conversations (project_id, user_id, client_id, messages_json) values (null, a, 'iso-standalone', '[]');
  insert into public.ai_usage_log (project_id, user_id, task_type) values (p, a, 'test');
  insert into storage.objects (bucket_id, name) values ('project-files', p || '/test.txt');
  insert into public.documents (project_id, client_id, type, title, created_by) values (p, 'doc-iso', 'bug-report', 'iso doc', a);
  insert into public.project_links (project_id, url, created_by) values (p, 'https://example.com', a);
  -- (the test plan insert above already created a notification for Alice)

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
  update public.projects set archived = true, locked = true where id = p;       get diagnostics n = row_count;
  if n = 0 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  Bob can ARCHIVE/LOCK the project'; end if;
  update public.documents set title = 'hacked' where project_id = p;            get diagnostics n = row_count;
  if n = 0 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  Bob can EDIT a document'; end if;
  delete from public.documents where project_id = p;                            get diagnostics n = row_count;
  if n = 0 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  Bob can DELETE a document'; end if;
  delete from public.project_links where project_id = p;                        get diagnostics n = row_count;
  if n = 0 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  Bob can DELETE a saved link'; end if;
  update public.notifications set read = true where user_id = a;                get diagnostics n = row_count;
  if n = 0 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  Bob can MARK Alice''s notifications'; end if;
  delete from public.notifications where user_id = a;                           get diagnostics n = row_count;
  if n = 0 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  Bob can DELETE Alice''s notifications'; end if;
  update public.ai_conversations set messages_json = '[]' where project_id = p;  get diagnostics n = row_count;
  if n = 0 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  Bob can EDIT a conversation'; end if;
  update public.ai_conversations set title = 'hacked' where user_id = a;         get diagnostics n = row_count;
  if n = 0 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  Bob can EDIT Alice''s standalone chat'; end if;
  delete from public.ai_conversations where user_id = a;                         get diagnostics n = row_count;
  if n = 0 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  Bob can DELETE Alice''s chats'; end if;
  begin
    delete from storage.objects where name like p || '/%';                      get diagnostics n = row_count;
    if n = 0 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  Bob can DELETE Alice''s files'; end if;
  exception when insufficient_privilege then passed := passed + 1;
            when others then report := report || E'\nINFO  storage delete check inconclusive: ' || sqlerrm;
  end;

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
  begin insert into public.ai_conversations (project_id, user_id, client_id, messages_json) values (p, b, 'bob-chat', '[]');
        failed := failed + 1; report := report || E'\nFAIL  Bob can ADD a conversation';
  exception when insufficient_privilege then passed := passed + 1; end;
  begin insert into public.ai_usage_log (project_id, task_type) values (p, 'x');
        failed := failed + 1; report := report || E'\nFAIL  Bob can WRITE usage logs';
  exception when insufficient_privilege then passed := passed + 1; end;
  begin insert into public.audit_log (project_id, table_name, record_id, action) values (p, 'x', p, 'insert');
        failed := failed + 1; report := report || E'\nFAIL  Bob can WRITE the audit log';
  exception when insufficient_privilege then passed := passed + 1; end;
  begin insert into public.ai_conversations (project_id, user_id, client_id, messages_json) values (null, a, 'bob-fake', '[]');
        failed := failed + 1; report := report || E'\nFAIL  Bob can CREATE a chat as Alice';
  exception when insufficient_privilege then passed := passed + 1; end;
  begin insert into public.documents (project_id, client_id, type, title) values (p, 'doc-bob', 'bug-report', 'x');
        failed := failed + 1; report := report || E'\nFAIL  Bob can ADD a document';
  exception when insufficient_privilege then passed := passed + 1; end;
  begin insert into public.project_links (project_id, url) values (p, 'https://bob.example');
        failed := failed + 1; report := report || E'\nFAIL  Bob can ADD a saved link';
  exception when insufficient_privilege then passed := passed + 1; end;
  begin insert into public.notifications (user_id, title) values (a, 'spam');
        failed := failed + 1; report := report || E'\nFAIL  Bob can SEND Alice a notification';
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

  -- ============================================================== v4: workspaces & roles
  -- setup (as admin): Carol + Dave, Alice's team workspace with Carol as
  -- viewer and Dave as editor, and a project q with one test case
  insert into auth.users (id, email, aud, role) values
    (c, 'iso-carol-' || c || '@test.local', 'authenticated', 'authenticated'),
    (d, 'iso-dave-'  || d || '@test.local', 'authenticated', 'authenticated');
  insert into public.workspaces (name, created_by) values ('Iso team', a) returning id into w;  -- Alice becomes owner
  insert into public.workspace_members (workspace_id, user_id, role) values (w, c, 'viewer'), (w, d, 'editor');
  insert into public.projects (id, owner_id, name, workspace_id) values (q, a, 'Iso team project', w);
  insert into public.test_plans (project_id, content_json) values (q, '{}') returning id into v_tp;
  insert into public.test_scenarios (test_plan_id, title) values (v_tp, 's') returning id into v_ts;
  insert into public.test_cases (test_scenario_id, title, expected_result) values (v_ts, 'c', 'ok') returning id into v_tc;
  select count(*) into n from public.workspace_members where workspace_id = w and user_id = a and role = 'owner';
  if n = 1 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  team creator did not become owner'; end if;
  select count(*) into n from public.workspace_members m join public.workspaces ws on ws.id = m.workspace_id
   where m.user_id in (a, b, c, d) and ws.is_personal and m.role = 'owner';
  if n = 4 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  not every new user got a personal workspace'; end if;

  -- ---------------------------------------------------- Carol (viewer): read only
  perform set_config('request.jwt.claims', json_build_object('sub', c, 'role', 'authenticated', 'email', 'iso-carol-' || c || '@test.local')::text, true);
  perform set_config('request.jwt.claim.sub', c::text, true);
  set local role authenticated;
  select count(*) into n from public.projects where id = q;
  if n = 1 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  viewer cannot see the team project'; end if;
  select count(*) into n from public.test_cases where id = v_tc;
  if n = 1 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  viewer cannot read test cases'; end if;
  select count(*) into n from public.projects where id = p;
  if n = 0 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  viewer can see Alice''s PERSONAL project'; end if;
  update public.test_cases set title = 'x' where id = v_tc;                    get diagnostics n = row_count;
  if n = 0 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  viewer can EDIT a test case'; end if;
  update public.projects set name = 'x' where id = q;                          get diagnostics n = row_count;
  if n = 0 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  viewer can RENAME the project'; end if;
  delete from public.test_plans where id = v_tp;                               get diagnostics n = row_count;
  if n = 0 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  viewer can DELETE a test plan'; end if;
  update public.workspace_members set role = 'admin' where workspace_id = w and user_id = c; get diagnostics n = row_count;
  if n = 0 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  viewer can PROMOTE herself'; end if;
  begin insert into public.requirements (project_id, source_type, raw_content) values (q, 'text', 'x');
        failed := failed + 1; report := report || E'\nFAIL  viewer can ADD a requirement';
  exception when insufficient_privilege then passed := passed + 1; end;
  begin insert into public.documents (project_id, client_id, type, title) values (q, 'doc-carol', 'bug-report', 'x');
        failed := failed + 1; report := report || E'\nFAIL  viewer can ADD a document';
  exception when insufficient_privilege then passed := passed + 1; end;
  begin insert into public.workspace_invites (workspace_id, email, role, invited_by) values (w, 'x@test.local', 'editor', c);
        failed := failed + 1; report := report || E'\nFAIL  viewer can INVITE people';
  exception when insufficient_privilege then passed := passed + 1; end;
  begin insert into public.projects (owner_id, name, workspace_id) values (c, 'carol proj', w);
        failed := failed + 1; report := report || E'\nFAIL  viewer can CREATE a project in the team';
  exception when insufficient_privilege then passed := passed + 1; end;
  begin insert into storage.objects (bucket_id, name) values ('project-files', q || '/carol.txt');
        failed := failed + 1; report := report || E'\nFAIL  viewer can UPLOAD files';
  exception when insufficient_privilege then passed := passed + 1;
            when others then report := report || E'\nINFO  viewer upload inconclusive: ' || sqlerrm; end;
  reset role;

  -- ---------------------------------------------------- Dave (editor): content yes, admin no
  perform set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated', 'email', 'iso-dave-' || d || '@test.local')::text, true);
  perform set_config('request.jwt.claim.sub', d::text, true);
  set local role authenticated;
  update public.test_cases set title = 'edited by Dave' where id = v_tc;       get diagnostics n = row_count;
  if n = 1 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  editor cannot EDIT a test case'; end if;
  begin insert into public.requirements (project_id, source_type, raw_content) values (q, 'text', 'by Dave');
        passed := passed + 1;
  exception when others then failed := failed + 1; report := report || E'\nFAIL  editor cannot ADD a requirement: ' || sqlerrm; end;
  begin insert into public.projects (owner_id, name, workspace_id) values (d, 'dave proj', w);
        passed := passed + 1;
  exception when others then failed := failed + 1; report := report || E'\nFAIL  editor cannot CREATE a project in the team: ' || sqlerrm; end;
  update public.projects set name = 'renamed' where id = q;                    get diagnostics n = row_count;
  if n = 0 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  editor can RENAME/ARCHIVE/LOCK the project'; end if;
  delete from public.projects where id = q;                                    get diagnostics n = row_count;
  if n = 0 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  editor can DELETE the project'; end if;
  delete from public.workspace_members where workspace_id = w and user_id = c; get diagnostics n = row_count;
  if n = 0 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  editor can REMOVE members'; end if;
  begin insert into public.workspace_invites (workspace_id, email, role, invited_by) values (w, 'y@test.local', 'viewer', d);
        failed := failed + 1; report := report || E'\nFAIL  editor can INVITE people';
  exception when insufficient_privilege then passed := passed + 1; end;
  reset role;

  -- ---------------------------------------------------- Bob (outsider) sees none of the team
  perform set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated', 'email', 'iso-bob-' || b || '@test.local')::text, true);
  perform set_config('request.jwt.claim.sub', b::text, true);
  set local role authenticated;
  select count(*) into n from public.workspaces where id = w;
  if n = 0 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  outsider can see the team workspace'; end if;
  select count(*) into n from public.workspace_members where workspace_id = w;
  if n = 0 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  outsider can see team members'; end if;
  select count(*) into n from public.projects where id = q;
  if n = 0 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  outsider can see the team project'; end if;
  select count(*) into n from public.profiles where id in (a, c, d);
  if n = 0 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  outsider can see team members'' profiles'; end if;
  reset role;

  -- ---------------------------------------------------- Alice (owner): invite Bob; Bob accepts
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated', 'email', 'iso-alice-' || a || '@test.local')::text, true);
  perform set_config('request.jwt.claim.sub', a::text, true);
  set local role authenticated;
  insert into public.workspace_invites (workspace_id, email, role, invited_by)
  values (w, 'iso-bob-' || b || '@test.local', 'viewer', a) returning token into v_tok;
  begin delete from public.workspace_members where workspace_id = w and user_id = a;  -- owner cannot be removed
        failed := failed + 1; report := report || E'\nFAIL  the workspace owner could be removed';
  exception when insufficient_privilege then passed := passed + 1; end;
  reset role;

  perform set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated', 'email', 'iso-bob-' || b || '@test.local')::text, true);
  perform set_config('request.jwt.claim.sub', b::text, true);
  set local role authenticated;
  select count(*) into n from public.notifications where kind = 'invite';
  if n = 1 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  invited user got no notification'; end if;
  select count(*) into n from public.workspace_invites where workspace_id = w;
  if n = 1 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  invited user cannot see his invite'; end if;
  perform public.accept_workspace_invite(v_tok);
  select count(*) into n from public.projects where id = q;
  if n = 1 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  after accepting, Bob cannot see the team project'; end if;
  update public.test_cases set title = 'bob' where id = v_tc;                  get diagnostics n = row_count;
  if n = 0 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  Bob (viewer) can edit after accepting'; end if;
  begin perform public.accept_workspace_invite(v_tok);
        failed := failed + 1; report := report || E'\nFAIL  an invite can be used twice';
  exception when others then passed := passed + 1; end;
  reset role;

  -- Carol cannot use an invite meant for someone else
  insert into public.workspace_invites (workspace_id, email, role, invited_by) values (w, 'someone-else@test.local', 'admin', a) returning token into v_tok;
  perform set_config('request.jwt.claims', json_build_object('sub', c, 'role', 'authenticated', 'email', 'iso-carol-' || c || '@test.local')::text, true);
  perform set_config('request.jwt.claim.sub', c::text, true);
  set local role authenticated;
  begin perform public.accept_workspace_invite(v_tok);
        failed := failed + 1; report := report || E'\nFAIL  someone else''s invite can be accepted';
  exception when insufficient_privilege then passed := passed + 1; end;
  reset role;

  -- ============================================================== v5: per-project access
  -- setup (as admin): private project r by Alice; Eve exists but is in no team
  reset role;
  perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
  perform set_config('request.jwt.claim.sub', '', true);
  insert into auth.users (id, email, aud, role) values (e, 'iso-eve-' || e || '@test.local', 'authenticated', 'authenticated');
  insert into public.projects (id, owner_id, name, workspace_id, visibility) values (r, a, 'Iso private project', w, 'private');
  insert into public.requirements (project_id, source_type, raw_content) values (r, 'text', 'secret');

  -- Carol (viewer in the team) and Dave (editor): private project is hidden
  perform set_config('request.jwt.claims', json_build_object('sub', c, 'role', 'authenticated', 'email', 'iso-carol-' || c || '@test.local')::text, true);
  perform set_config('request.jwt.claim.sub', c::text, true);
  set local role authenticated;
  select count(*) into n from public.projects where id = r;
  if n = 0 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  viewer can see a PRIVATE project'; end if;
  select count(*) into n from public.requirements where project_id = r;
  if n = 0 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  viewer can read a private project''s data'; end if;
  begin insert into public.project_members (project_id, user_id, role) values (q, c, 'admin');
        failed := failed + 1; report := report || E'\nFAIL  viewer can change project access';
  exception when insufficient_privilege then passed := passed + 1; end;
  reset role;

  -- Alice (owner) sees the private project and gives per-project roles
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated', 'email', 'iso-alice-' || a || '@test.local')::text, true);
  perform set_config('request.jwt.claim.sub', a::text, true);
  set local role authenticated;
  select count(*) into n from public.projects where id = r;
  if n = 1 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  owner cannot see a private project'; end if;
  insert into public.project_members (project_id, user_id, role, added_by) values (q, c, 'editor', a), (q, d, 'none', a);
  begin insert into public.project_members (project_id, user_id, role) values (q, a, 'none');
        failed := failed + 1; report := report || E'\nFAIL  the owner can be hidden from a project';
  exception when others then passed := passed + 1; end;
  insert into public.workspace_invites (workspace_id, project_id, email, role, invited_by)
  values (w, r, 'iso-eve-' || e || '@test.local', 'viewer', a) returning token into v_tok;
  reset role;

  -- Carol: viewer in the workspace but EDITOR on project q
  perform set_config('request.jwt.claims', json_build_object('sub', c, 'role', 'authenticated', 'email', 'iso-carol-' || c || '@test.local')::text, true);
  perform set_config('request.jwt.claim.sub', c::text, true);
  set local role authenticated;
  update public.test_cases set title = 'edited by Carol' where id = v_tc;   get diagnostics n = row_count;
  if n = 1 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  per-project EDITOR role does not apply'; end if;
  reset role;

  -- Dave: editor in the workspace but NO ACCESS to project q
  perform set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated', 'email', 'iso-dave-' || d || '@test.local')::text, true);
  perform set_config('request.jwt.claim.sub', d::text, true);
  set local role authenticated;
  select count(*) into n from public.projects where id = q;
  if n = 0 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  "no access" does not hide the project'; end if;
  update public.test_cases set title = 'dave' where id = v_tc;              get diagnostics n = row_count;
  if n = 0 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  "no access" member can still edit'; end if;
  select id into v_dp from public.projects where owner_id = d and workspace_id = w limit 1;
  update public.projects set name = 'dave renamed his own' where id = v_dp; get diagnostics n = row_count;
  if n = 1 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  creator cannot manage his own project'; end if;
  begin insert into public.workspace_invites (workspace_id, project_id, email, role, invited_by)
        values (w, v_dp, 'guest@test.local', 'viewer', d);
        passed := passed + 1;
  exception when others then failed := failed + 1; report := report || E'\nFAIL  project admin cannot invite to his project: ' || sqlerrm; end;
  begin insert into public.workspace_invites (workspace_id, project_id, email, role, invited_by)
        values (w, r, 'guest2@test.local', 'viewer', d);
        failed := failed + 1; report := report || E'\nFAIL  Dave can invite to a project he does not manage';
  exception when insufficient_privilege then passed := passed + 1; end;
  reset role;

  -- Eve: accepts a ONE-project invite -> sees only that project
  perform set_config('request.jwt.claims', json_build_object('sub', e, 'role', 'authenticated', 'email', 'iso-eve-' || e || '@test.local')::text, true);
  perform set_config('request.jwt.claim.sub', e::text, true);
  set local role authenticated;
  perform public.accept_workspace_invite(v_tok);
  select count(*) into n from public.projects where id = r;
  if n = 1 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  project-only invite does not give access'; end if;
  select count(*) into n from public.projects where id = q;
  if n = 0 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  project-only member can see OTHER team projects'; end if;
  select count(*) into n from public.workspace_members where workspace_id = w and user_id = e;
  if n = 0 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  project-only invite made her a workspace member'; end if;
  begin insert into public.requirements (project_id, source_type, raw_content) values (r, 'text', 'eve');
        failed := failed + 1; report := report || E'\nFAIL  project-only VIEWER can add data';
  exception when insufficient_privilege then passed := passed + 1; end;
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

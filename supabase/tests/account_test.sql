-- =====================================================================
-- Sepyant account-management test
--
-- Checks migration 20261216150000_account_management:
--   column-level update rights, profile email sync, workspace ownership
--   transfer, account-deletion blockers and the deletion clean-up.
-- Creates temporary users (Alice, Bob, Dan), runs the checks, then UNDOES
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
  a      uuid := gen_random_uuid();   -- Alice: owns the team, then transfers it
  b      uuid := gen_random_uuid();   -- Bob: admin in Alice's team, becomes owner
  d      uuid := gen_random_uuid();   -- Dan: not in the team
  w      uuid;                        -- the team workspace
  pa     uuid;                        -- Alice's personal workspace
  p      uuid := gen_random_uuid();   -- Alice's personal project
  q      uuid := gen_random_uuid();   -- project Alice created in the team
  v_ids  uuid[];
  v_txt  text;
  n      bigint;
  report text := '';
  passed int  := 0;
  failed int  := 0;
begin
  -- -------------------------------------------------------------- setup (as admin)
  insert into auth.users (id, email, aud, role)
  values (a, 'acc-alice-' || a || '@test.local', 'authenticated', 'authenticated'),
         (b, 'acc-bob-'   || b || '@test.local', 'authenticated', 'authenticated'),
         (d, 'acc-dan-'   || d || '@test.local', 'authenticated', 'authenticated');
  select id into pa from public.workspaces where created_by = a and is_personal;
  insert into public.workspaces (name, created_by) values ('Acc team', a) returning id into w;   -- Alice = owner
  insert into public.workspace_members (workspace_id, user_id, role) values (w, b, 'admin');
  insert into public.projects (id, owner_id, name, workspace_id) values (p, a, 'Alice personal', pa);
  insert into public.projects (id, owner_id, name, workspace_id) values (q, a, 'Alice in team', w);

  -- -------------------------------------------------------------- Alice: column rights
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', a::text, true);
  set local role authenticated;

  begin update public.profiles set email = 'spoof@evil.test' where id = a;
        failed := failed + 1; report := report || E'\nFAIL  user can change the email shown on her profile';
  exception when insufficient_privilege then passed := passed + 1; end;

  update public.profiles set full_name = 'Alice A' where id = a;  get diagnostics n = row_count;
  if n = 1 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  user cannot change her display name'; end if;

  begin update public.projects set owner_id = d where id = q;
        failed := failed + 1; report := report || E'\nFAIL  project admin can rewrite owner_id';
  exception when insufficient_privilege then passed := passed + 1; end;

  update public.projects set name = 'Alice in team (renamed)' where id = q;  get diagnostics n = row_count;
  if n = 1 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  project admin cannot rename the project'; end if;

  begin update public.workspaces set is_personal = true where id = w;
        failed := failed + 1; report := report || E'\nFAIL  owner can flip is_personal';
  exception when insufficient_privilege then passed := passed + 1; end;

  begin perform public.prepare_account_deletion(a);
        failed := failed + 1; report := report || E'\nFAIL  a signed-in user can run prepare_account_deletion';
  exception when insufficient_privilege then passed := passed + 1; end;

  select count(*) into n from public.account_deletion_blockers();
  if n = 1 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  blockers should list the team Alice owns (got ' || n || ')'; end if;

  begin perform public.transfer_workspace_ownership(w, d);
        failed := failed + 1; report := report || E'\nFAIL  ownership can go to a non-member';
  exception when sqlstate '22023' then passed := passed + 1; end;

  begin perform public.transfer_workspace_ownership(pa, b);
        failed := failed + 1; report := report || E'\nFAIL  a personal workspace can be transferred';
  exception when sqlstate '22023' then passed := passed + 1; end;
  reset role;

  -- -------------------------------------------------------------- Bob (admin): limits
  perform set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', b::text, true);
  set local role authenticated;

  begin update public.workspaces set created_by = b where id = w;
        failed := failed + 1; report := report || E'\nFAIL  admin can rewrite created_by';
  exception when insufficient_privilege then passed := passed + 1; end;

  update public.workspaces set name = 'Acc team 2' where id = w;  get diagnostics n = row_count;
  if n = 1 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  admin cannot rename the workspace'; end if;

  begin update public.workspace_members set user_id = d where workspace_id = w and user_id = b;
        failed := failed + 1; report := report || E'\nFAIL  admin can rewrite a member row''s user_id';
  exception when insufficient_privilege then passed := passed + 1; end;

  begin perform public.transfer_workspace_ownership(w, b);
        failed := failed + 1; report := report || E'\nFAIL  an admin can take ownership';
  exception when insufficient_privilege then passed := passed + 1; end;
  reset role;

  -- -------------------------------------------------------------- Alice transfers to Bob
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', a::text, true);
  set local role authenticated;
  perform public.transfer_workspace_ownership(w, b);
  select count(*) into n from public.account_deletion_blockers();
  if n = 0 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  Alice still blocked after the transfer'; end if;
  reset role;

  select role into v_txt from public.workspace_members where workspace_id = w and user_id = b;
  if v_txt = 'owner' then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  Bob is not owner after transfer (' || coalesce(v_txt, 'none') || ')'; end if;
  select role into v_txt from public.workspace_members where workspace_id = w and user_id = a;
  if v_txt = 'admin' then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  Alice is not admin after transfer (' || coalesce(v_txt, 'none') || ')'; end if;
  select count(*) into n from public.workspace_members where workspace_id = w and role = 'owner';
  if n = 1 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  workspace has ' || n || ' owners'; end if;
  select count(*) into n from public.notifications where user_id = b and title = 'You are now a workspace owner';
  if n = 1 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  Bob got no ownership notification'; end if;

  -- Bob now owns a team with a member -> blocked
  perform set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', b::text, true);
  set local role authenticated;
  select count(*) into n from public.account_deletion_blockers();
  if n = 1 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  Bob not blocked although he owns a team'; end if;
  reset role;

  -- -------------------------------------------------------------- server side (no user)
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);

  update auth.users set email = 'acc-alice-new-' || a || '@test.local' where id = a;
  select email into v_txt from public.profiles where id = a;
  if v_txt = 'acc-alice-new-' || a || '@test.local' then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  profile email not synced after email change'; end if;

  begin perform public.prepare_account_deletion(b);
        failed := failed + 1; report := report || E'\nFAIL  Bob''s deletion was not refused';
  exception when sqlstate '22023' then passed := passed + 1; end;

  v_ids := public.prepare_account_deletion(a);
  if p = any(v_ids) then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  personal project not in the deleted list'; end if;
  if not (q = any(v_ids)) then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  team project wrongly listed as deleted'; end if;
  select count(*) into n from public.projects where id = p;
  if n = 0 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  personal project still exists'; end if;
  select count(*) into n from public.workspaces where id = pa;
  if n = 0 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  personal workspace still exists'; end if;
  select count(*) into n from public.projects where id = q and owner_id = b;
  if n = 1 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  team project was not handed to the team owner'; end if;

  delete from auth.users where id = a;
  select count(*) into n from public.projects where id = q;
  if n = 1 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  team project vanished when Alice''s account was deleted'; end if;
  select count(*) into n from public.workspace_members where user_id = a;
  if n = 0 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  Alice''s memberships remain'; end if;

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

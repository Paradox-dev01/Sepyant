-- =====================================================================
-- Sepyant two-factor sign-in + profile photo test
--
-- Checks migration 20261216170000_mfa_and_avatars:
--   - a user WITH two-factor sign-in turned on is refused everything
--     until the session passed the code step (aal2)
--   - a user WITHOUT it works exactly as before
--   - profile photos: own folder only, avatar_url must point there
-- Creates temporary users (Mia with two-factor, Ned without), runs the
-- checks, then UNDOES EVERYTHING. Nothing is left behind.
--
-- HOW TO RUN
--   Supabase Dashboard -> SQL Editor -> New query -> paste -> Run.
--   Look for the line  RESULT: ALL n CHECKS PASSED  (shown as an error
--   on purpose: the error undoes all test data).
-- =====================================================================

do $$
declare
  m      uuid := gen_random_uuid();   -- Mia: two-factor ON
  nn     uuid := gen_random_uuid();   -- Ned: two-factor OFF
  pm     uuid := gen_random_uuid();   -- Mia's project
  pn     uuid := gen_random_uuid();   -- Ned's project
  w      uuid;                        -- Ned's team (Mia is invited)
  v_tok  uuid;
  n      bigint;
  report text := '';
  passed int  := 0;
  failed int  := 0;
begin
  -- -------------------------------------------------------------- setup (as admin)
  insert into auth.users (id, email, aud, role)
  values (m,  'mfa-mia-' || m  || '@test.local', 'authenticated', 'authenticated'),
         (nn, 'mfa-ned-' || nn || '@test.local', 'authenticated', 'authenticated');
  insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at)
  values (gen_random_uuid(), m, 'test app', 'totp', 'verified', now(), now());
  insert into public.projects (id, owner_id, name) values (pm, m, 'Mia project'), (pn, nn, 'Ned project');
  insert into public.workspaces (name, created_by) values ('Ned team', nn) returning id into w;
  insert into public.workspace_invites (workspace_id, email, role, invited_by)
  values (w, 'mfa-mia-' || m || '@test.local', 'viewer', nn) returning token into v_tok;

  -- -------------------------------------------------------------- Mia, password only (aal1)
  perform set_config('request.jwt.claims', json_build_object('sub', m, 'role', 'authenticated', 'aal', 'aal1', 'email', 'mfa-mia-' || m || '@test.local')::text, true);
  perform set_config('request.jwt.claim.sub', m::text, true);
  set local role authenticated;

  select count(*) into n from public.projects where id = pm;
  if n = 0 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  2FA user sees her project before entering the code'; end if;
  select count(*) into n from public.profiles where id = m;
  if n = 0 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  2FA user reads her profile before entering the code'; end if;
  update public.projects set name = 'x' where id = pm;  get diagnostics n = row_count;
  if n = 0 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  2FA user edits before entering the code'; end if;
  begin insert into public.projects (owner_id, name) values (m, 'sneaky');
        failed := failed + 1; report := report || E'\nFAIL  2FA user creates a project before entering the code';
  exception when insufficient_privilege then passed := passed + 1; end;
  begin perform public.accept_workspace_invite(v_tok);
        failed := failed + 1; report := report || E'\nFAIL  2FA user accepts an invite before entering the code';
  exception when insufficient_privilege then passed := passed + 1; end;
  reset role;

  -- -------------------------------------------------------------- Mia after the code (aal2)
  perform set_config('request.jwt.claims', json_build_object('sub', m, 'role', 'authenticated', 'aal', 'aal2', 'email', 'mfa-mia-' || m || '@test.local')::text, true);
  set local role authenticated;
  select count(*) into n from public.projects where id = pm;
  if n = 1 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  2FA user cannot see her project after the code'; end if;
  update public.projects set name = 'Mia renamed' where id = pm;  get diagnostics n = row_count;
  if n = 1 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  2FA user cannot edit after the code'; end if;
  perform public.accept_workspace_invite(v_tok);
  select count(*) into n from public.workspace_members where workspace_id = w and user_id = m;
  if n = 1 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  2FA user cannot accept an invite after the code'; end if;

  -- photos: own folder yes, someone else's no
  insert into storage.objects (bucket_id, name) values ('avatars', m || '/me.png');
  passed := passed + 1;
  begin insert into storage.objects (bucket_id, name) values ('avatars', nn || '/fake.png');
        failed := failed + 1; report := report || E'\nFAIL  user can upload into someone else''s photo folder';
  exception when insufficient_privilege then passed := passed + 1; end;
  update public.profiles set avatar_url = 'https://abc.supabase.co/storage/v1/object/public/avatars/' || m || '/me.png?v=1' where id = m;
  get diagnostics n = row_count;
  if n = 1 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  user cannot set her own photo'; end if;
  begin update public.profiles set avatar_url = 'https://evil.example/track.png' where id = m;
        failed := failed + 1; report := report || E'\nFAIL  profile photo can point at any website';
  exception when sqlstate '22023' then passed := passed + 1; end;
  begin update public.profiles set avatar_url = 'https://abc.supabase.co/storage/v1/object/public/avatars/' || nn || '/x.png' where id = m;
        failed := failed + 1; report := report || E'\nFAIL  profile photo can point at someone else''s folder';
  exception when sqlstate '22023' then passed := passed + 1; end;
  update public.profiles set avatar_url = null where id = m;  get diagnostics n = row_count;
  if n = 1 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  user cannot remove her photo'; end if;
  reset role;

  -- -------------------------------------------------------------- Ned, no 2FA (aal1): unchanged
  perform set_config('request.jwt.claims', json_build_object('sub', nn, 'role', 'authenticated', 'aal', 'aal1')::text, true);
  perform set_config('request.jwt.claim.sub', nn::text, true);
  set local role authenticated;
  select count(*) into n from public.projects where id = pn;
  if n = 1 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  user without 2FA lost access'; end if;
  select count(*) into n from public.projects where id = pm;
  if n = 0 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  Ned can see Mia''s project'; end if;
  update public.projects set name = 'Ned renamed' where id = pn;  get diagnostics n = row_count;
  if n = 1 then passed := passed + 1; else failed := failed + 1; report := report || E'\nFAIL  user without 2FA cannot edit'; end if;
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

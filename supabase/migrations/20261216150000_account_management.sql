-- =====================================================================
-- Account management + column-level hardening
--
-- 1. Column-level update rights. Row rules (RLS) already decide WHICH
--    rows a user may update; these grants decide WHICH COLUMNS:
--      profiles          -> full_name, avatar_url   (email is synced from auth only)
--      workspaces        -> name                    (not created_by / is_personal)
--      workspace_members -> role                    (not workspace_id / user_id)
--      projects          -> name, description, archived, locked,
--                           workspace_id, visibility (not owner_id)
--    Before this, e.g. a project admin could rewrite owner_id and so give
--    admin rights to anyone, or a workspace admin could flip is_personal.
-- 2. profiles.email follows auth.users.email (after an email change).
-- 3. transfer_workspace_ownership(): the owner hands a team workspace to
--    another member; the old owner becomes admin.
-- 4. Account deletion:
--      account_deletion_blockers()   what stops the signed-in user
--      prepare_account_deletion(uid) server-only clean-up before the auth
--                                    user is deleted:
--        - refuses while the user owns a team that has other members
--        - deletes teams they own alone, and their personal workspace
--          (with those projects)
--        - hands projects they created in OTHER teams to that team's owner
--        - returns the deleted project ids (the server removes their files)
-- =====================================================================

-- ------------------------------------------------ 1. column-level grants
revoke update on public.profiles from anon, authenticated;
grant  update (full_name, avatar_url) on public.profiles to authenticated;

revoke update on public.workspaces from anon, authenticated;
grant  update (name) on public.workspaces to authenticated;

revoke update on public.workspace_members from anon, authenticated;
grant  update (role) on public.workspace_members to authenticated;

revoke update on public.projects from anon, authenticated;
grant  update (name, description, archived, locked, workspace_id, visibility) on public.projects to authenticated;

-- ------------------------------------------------ 2. keep profile email in sync
create or replace function private.sync_profile_email()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.profiles set email = new.email where id = new.id;
  return new;
end; $$;
revoke execute on function private.sync_profile_email() from public, anon, authenticated;
drop trigger if exists on_auth_user_email_changed on auth.users;
create trigger on_auth_user_email_changed
  after update of email on auth.users
  for each row when (old.email is distinct from new.email)
  execute function private.sync_profile_email();

-- ------------------------------------------------ 3. ownership transfer
-- The owner-protection trigger now lets one transfer through: the transfer
-- function sets a transaction-local flag naming the workspace.
create or replace function private.protect_workspace_owner()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_creator uuid; v_exists boolean;
begin
  if (select auth.uid()) is null then return coalesce(new, old); end if; -- system/admin jobs
  if current_setting('sepyant.owner_transfer', true) = coalesce(new.workspace_id, old.workspace_id)::text then
    return coalesce(new, old);                                           -- transfer_workspace_ownership()
  end if;
  if tg_op in ('UPDATE','DELETE') and old.role = 'owner' then
    select true into v_exists from public.workspaces where id = old.workspace_id;
    if coalesce(v_exists, false) and (tg_op = 'DELETE' or new.role <> 'owner') then
      raise exception 'The workspace owner cannot be removed or changed' using errcode = '42501';
    end if;
  end if;
  if tg_op in ('INSERT','UPDATE') and new.role = 'owner' and (tg_op = 'INSERT' or old.role <> 'owner') then
    select created_by into v_creator from public.workspaces where id = new.workspace_id;
    if v_creator is distinct from new.user_id
       or exists (select 1 from public.workspace_members where workspace_id = new.workspace_id and role = 'owner') then
      raise exception 'Only the workspace creator can be its owner' using errcode = '42501';
    end if;
  end if;
  return coalesce(new, old);
end; $$;
revoke execute on function private.protect_workspace_owner() from public, anon, authenticated;

create or replace function public.transfer_workspace_ownership(p_workspace_id uuid, p_new_owner uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_me uuid := (select auth.uid()); v_ws public.workspaces%rowtype;
begin
  if v_me is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  select * into v_ws from public.workspaces where id = p_workspace_id;
  if not found then raise exception 'Workspace not found' using errcode = 'P0002'; end if;
  if v_ws.is_personal then raise exception 'A personal workspace cannot be transferred' using errcode = '22023'; end if;
  if not exists (select 1 from public.workspace_members where workspace_id = p_workspace_id and user_id = v_me and role = 'owner') then
    raise exception 'Only the workspace owner can transfer it' using errcode = '42501';
  end if;
  if p_new_owner = v_me then raise exception 'You already own this workspace' using errcode = '22023'; end if;
  if not exists (select 1 from public.workspace_members where workspace_id = p_workspace_id and user_id = p_new_owner) then
    raise exception 'The new owner must already be a member of this workspace' using errcode = '22023';
  end if;

  perform set_config('sepyant.owner_transfer', p_workspace_id::text, true);
  -- owners have every project; drop the new owner's per-project entries
  delete from public.project_members pm using public.projects p
   where pm.project_id = p.id and p.workspace_id = p_workspace_id and pm.user_id = p_new_owner;
  update public.workspace_members set role = 'admin' where workspace_id = p_workspace_id and user_id = v_me;
  update public.workspaces set created_by = p_new_owner where id = p_workspace_id;
  update public.workspace_members set role = 'owner' where workspace_id = p_workspace_id and user_id = p_new_owner;
  perform set_config('sepyant.owner_transfer', '', true);

  insert into public.notifications (user_id, kind, title, body, href)
  values (p_new_owner, 'invite', 'You are now a workspace owner',
          'You are now the owner of "' || v_ws.name || '".', '/team');
end; $$;
revoke execute on function public.transfer_workspace_ownership(uuid, uuid) from public, anon;
grant  execute on function public.transfer_workspace_ownership(uuid, uuid) to authenticated;

-- ------------------------------------------------ 4. account deletion
-- team workspaces the signed-in user owns that still have other members
create or replace function public.account_deletion_blockers()
returns table (workspace_id uuid, workspace_name text, other_members bigint)
language sql stable security definer set search_path = '' as $$
  select w.id, w.name, count(o.user_id)
  from public.workspaces w
  join public.workspace_members me on me.workspace_id = w.id and me.user_id = (select auth.uid()) and me.role = 'owner'
  join public.workspace_members o  on o.workspace_id  = w.id and o.user_id <> (select auth.uid())
  where not w.is_personal
  group by w.id, w.name;
$$;
revoke execute on function public.account_deletion_blockers() from public, anon;
grant  execute on function public.account_deletion_blockers() to authenticated;

-- server-only (service role): run just before deleting the auth user
create or replace function public.prepare_account_deletion(p_user_id uuid)
returns uuid[] language plpgsql security definer set search_path = '' as $$
declare v_blockers text; v_deleted uuid[];
begin
  select string_agg(w.name, ', ') into v_blockers
  from public.workspaces w
  join public.workspace_members me on me.workspace_id = w.id and me.user_id = p_user_id and me.role = 'owner'
  where not w.is_personal
    and exists (select 1 from public.workspace_members o where o.workspace_id = w.id and o.user_id <> p_user_id);
  if v_blockers is not null then
    raise exception 'Transfer or delete these team workspaces first: %', v_blockers using errcode = '22023';
  end if;

  -- projects that disappear: in the personal workspace, in teams owned alone,
  -- and any of the user's projects without a workspace
  select coalesce(array_agg(p.id), '{}') into v_deleted
  from public.projects p
  left join public.workspaces w on w.id = p.workspace_id
  where (w.id is null and p.owner_id = p_user_id)
     or (w.id is not null and exists (select 1 from public.workspace_members m
                                       where m.workspace_id = w.id and m.user_id = p_user_id and m.role = 'owner'));

  -- hand projects they created in other teams to that team's owner
  update public.projects p
     set owner_id = m.user_id
    from public.workspace_members m
   where p.owner_id = p_user_id
     and m.workspace_id = p.workspace_id and m.role = 'owner' and m.user_id <> p_user_id;

  -- remove their workspaces (projects inside go with them) and stray projects
  delete from public.workspaces w
   where exists (select 1 from public.workspace_members m
                  where m.workspace_id = w.id and m.user_id = p_user_id and m.role = 'owner');
  delete from public.projects where owner_id = p_user_id;

  return v_deleted;
end; $$;
revoke execute on function public.prepare_account_deletion(uuid) from public, anon, authenticated;
grant  execute on function public.prepare_account_deletion(uuid) to service_role;

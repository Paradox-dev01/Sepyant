-- =====================================================================
-- Two-factor sign-in (optional) + profile photos
--
-- 1. Two-factor sign-in (authenticator app, Supabase MFA / TOTP).
--    Optional: users without a verified factor sign in as before.
--    Users WITH a verified factor must have completed the second step
--    (session level "aal2") — otherwise every table, every project file
--    and the invite / ownership functions refuse them. The app shows the
--    code screen (/mfa); these database rules make sure nobody can skip
--    it by calling the API directly with only a password.
-- 2. Profile photos: public bucket "avatars", each user may only write
--    inside their own folder <user_id>/. profiles.avatar_url may only
--    point at the user's own folder in this project's avatars bucket
--    (or stay as the Google photo it got at sign-up).
-- =====================================================================

-- ------------------------------------------------ 1. two-factor sign-in
-- true when the user has no verified factor, or the session passed it
create or replace function private.mfa_ok()
returns boolean language sql stable security definer set search_path = '' as $$
  select not exists (select 1 from auth.mfa_factors f
                     where f.user_id = (select auth.uid()) and f.status::text = 'verified')
      or coalesce((select auth.jwt()) ->> 'aal', '') = 'aal2';
$$;
revoke execute on function private.mfa_ok() from public, anon;
grant  execute on function private.mfa_ok() to authenticated, service_role;

create or replace function private.require_mfa()
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.mfa_ok() then
    raise exception 'Two-factor sign-in required: enter the code from your authenticator app first' using errcode = '42501';
  end if;
end; $$;
revoke execute on function private.require_mfa() from public, anon;
grant  execute on function private.require_mfa() to authenticated, service_role;

-- a RESTRICTIVE rule on every protected table: it is added on top of the
-- existing rules (all of which still apply), it never grants anything
do $do$
declare t record;
begin
  for t in select tablename from pg_tables where schemaname = 'public' and rowsecurity loop
    execute format('drop policy if exists "Two-factor sign-in" on public.%I', t.tablename);
    execute format('create policy "Two-factor sign-in" on public.%I as restrictive for all to authenticated '
                   'using ((select private.mfa_ok())) with check ((select private.mfa_ok()))', t.tablename);
  end loop;
end;
$do$;

drop policy if exists "Two-factor sign-in" on storage.objects;
create policy "Two-factor sign-in" on storage.objects as restrictive for all to authenticated
  using ((select private.mfa_ok())) with check ((select private.mfa_ok()));

-- functions that change data with owner rights check it too
create or replace function public.accept_workspace_invite(p_token uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_inv public.workspace_invites%rowtype; v_email text;
begin
  perform private.require_mfa();
  select lower(email) into v_email from auth.users where id = (select auth.uid());
  if v_email is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  select * into v_inv from public.workspace_invites where token = p_token;
  if not found then raise exception 'Invite not found' using errcode = 'P0002'; end if;
  if v_inv.accepted_at is not null then raise exception 'This invite was already used' using errcode = '22023'; end if;
  if v_inv.expires_at < now() then raise exception 'This invite has expired' using errcode = '22023'; end if;
  if v_inv.email <> v_email then
    raise exception 'This invite was sent to a different email address' using errcode = '42501';
  end if;

  if v_inv.project_id is null then
    insert into public.workspace_members (workspace_id, user_id, role)
    values (v_inv.workspace_id, (select auth.uid()), v_inv.role)
    on conflict (workspace_id, user_id) do nothing;
  elsif not exists (select 1 from public.workspace_members
                    where workspace_id = v_inv.workspace_id and user_id = (select auth.uid()) and role in ('owner','admin')) then
    insert into public.project_members (project_id, user_id, role, added_by)
    values (v_inv.project_id, (select auth.uid()), v_inv.role, v_inv.invited_by)
    on conflict (project_id, user_id) do update set role = excluded.role;
  end if;

  update public.workspace_invites set accepted_at = now() where id = v_inv.id;
  update public.notifications set read = true
    where user_id = (select auth.uid()) and kind = 'invite' and href = '/invite/' || p_token;
  return coalesce(v_inv.project_id, v_inv.workspace_id);
end; $$;

create or replace function public.transfer_workspace_ownership(p_workspace_id uuid, p_new_owner uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_me uuid := (select auth.uid()); v_ws public.workspaces%rowtype;
begin
  perform private.require_mfa();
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

-- ------------------------------------------------ 2. profile photos
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', true, 2097152, array['image/png','image/jpeg','image/webp','image/gif'])
on conflict (id) do update
  set public = excluded.public, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "avatars: own folder read" on storage.objects;
drop policy if exists "avatars: own folder upload" on storage.objects;
drop policy if exists "avatars: own folder replace" on storage.objects;
drop policy if exists "avatars: own folder delete" on storage.objects;
create policy "avatars: own folder read" on storage.objects for select to authenticated
  using (bucket_id = 'avatars' and split_part(name, '/', 1) = (select auth.uid())::text);
create policy "avatars: own folder upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and split_part(name, '/', 1) = (select auth.uid())::text);
create policy "avatars: own folder replace" on storage.objects for update to authenticated
  using      (bucket_id = 'avatars' and split_part(name, '/', 1) = (select auth.uid())::text)
  with check (bucket_id = 'avatars' and split_part(name, '/', 1) = (select auth.uid())::text);
create policy "avatars: own folder delete" on storage.objects for delete to authenticated
  using (bucket_id = 'avatars' and split_part(name, '/', 1) = (select auth.uid())::text);

-- avatar_url set by a user must point at their own avatars folder
create or replace function private.check_avatar_url()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null then return new; end if;          -- server / sign-up trigger
  if new.avatar_url is distinct from old.avatar_url and new.avatar_url is not null
     and new.avatar_url !~ ('^https://[a-z0-9.-]+/storage/v1/object/public/avatars/' || (select auth.uid())::text || '/[^/?#]+(\?[^#]*)?$') then
    raise exception 'The profile photo must be uploaded through Sepyant' using errcode = '22023';
  end if;
  return new;
end; $$;
revoke execute on function private.check_avatar_url() from public, anon, authenticated;
drop trigger if exists profiles_check_avatar on public.profiles;
create trigger profiles_check_avatar before update on public.profiles
  for each row execute function private.check_avatar_url();

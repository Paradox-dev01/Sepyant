-- =====================================================================
-- Per-project access on top of workspaces.
--
-- Rules (agreed 16 Dec 2026):
--   1. Workspace owner and admins always see every project in the workspace
--      with their workspace role. They can't be hidden from a project.
--   2. A per-project entry (project_members) overrides the workspace role
--      for that project: admin / editor / viewer, or 'none' = no access.
--      It also gives access to people who are NOT in the workspace
--      ("invited to this project only").
--   3. The person who created a project is admin of that project.
--   4. Private projects: only rules 1-3 apply (no access through the
--      workspace role). Shared projects (default): every workspace member
--      gets their workspace role unless rule 2 says otherwise.
--   5. Invites can be for the whole workspace or for one project.
-- =====================================================================

alter table public.projects
  add column visibility text not null default 'workspace' check (visibility in ('workspace','private'));

create table public.project_members (
  project_id uuid not null references public.projects (id) on delete cascade,
  user_id    uuid not null references auth.users (id) on delete cascade,
  role       text not null check (role in ('admin','editor','viewer','none')),
  added_by   uuid references auth.users (id) on delete set null,
  added_at   timestamptz not null default now(),
  primary key (project_id, user_id)
);
create index project_members_user_idx on public.project_members (user_id);
alter table public.project_members enable row level security;

alter table public.workspace_invites
  add column project_id uuid references public.projects (id) on delete cascade;
create index workspace_invites_project_idx on public.workspace_invites (project_id);
drop index if exists public.workspace_invites_one_open_per_email;
create unique index workspace_invites_one_open_per_email
  on public.workspace_invites (workspace_id, coalesce(project_id, '00000000-0000-0000-0000-000000000000'::uuid), email)
  where accepted_at is null;

-- ------------------------------------------------ effective project role
create or replace function private.project_role(p_project_id uuid)
returns text language sql stable security definer set search_path = '' as $$
  select case
           when wm.role in ('owner','admin') then wm.role
           when pm.role is not null then nullif(pm.role, 'none')
           when p.owner_id = (select auth.uid()) then 'admin'
           when p.visibility = 'private' then null
           else wm.role
         end
  from public.projects p
  left join public.workspace_members wm on wm.workspace_id = p.workspace_id and wm.user_id = (select auth.uid())
  left join public.project_members  pm on pm.project_id   = p.id           and pm.user_id = (select auth.uid())
  where p.id = p_project_id;
$$;

-- teammates (same workspace or same project) can see each other's profile
create or replace function private.shares_workspace(p_user_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
           select 1 from public.workspace_members a
           join public.workspace_members b on b.workspace_id = a.workspace_id
           where a.user_id = (select auth.uid()) and b.user_id = p_user_id)
      or exists (
           select 1 from public.project_members pm
           where pm.user_id = p_user_id and pm.role <> 'none'
             and private.project_role(pm.project_id) is not null)
      or exists (
           select 1 from public.project_members pm
           where pm.user_id = (select auth.uid()) and pm.role <> 'none'
             and exists (select 1 from public.projects p
                         join public.workspace_members wm on wm.workspace_id = p.workspace_id
                         where p.id = pm.project_id and wm.user_id = p_user_id));
$$;

-- -------------------------------------------------- project_members RLS
create policy "Project members read the access list" on public.project_members for select to authenticated
  using ((select private.can_access_project(project_id)) or user_id = (select auth.uid()));
create policy "Project admins add access" on public.project_members for insert to authenticated
  with check ((select private.can_manage_project(project_id)));
create policy "Project admins change access" on public.project_members for update to authenticated
  using ((select private.can_manage_project(project_id)))
  with check ((select private.can_manage_project(project_id)));
create policy "Project admins remove access, people leave" on public.project_members for delete to authenticated
  using ((select private.can_manage_project(project_id)) or user_id = (select auth.uid()));

-- workspace owner/admins cannot get a per-project entry (rule 1)
create or replace function private.check_project_member()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.projects p
             join public.workspace_members wm on wm.workspace_id = p.workspace_id
             where p.id = new.project_id and wm.user_id = new.user_id and wm.role in ('owner','admin')) then
    raise exception 'Workspace owners and admins always have access to every project' using errcode = '22023';
  end if;
  return new;
end; $$;
revoke execute on function private.check_project_member() from public, anon, authenticated;
create trigger project_members_check before insert or update on public.project_members
  for each row execute function private.check_project_member();

-- ------------------------------------------------- project-level invites
-- project admins may invite to their project; workspace invites still
-- need a workspace owner/admin
drop policy if exists "Admins and invitee read invites" on public.workspace_invites;
drop policy if exists "Admins create invites" on public.workspace_invites;
drop policy if exists "Admins revoke invites" on public.workspace_invites;
create policy "Admins and invitee read invites" on public.workspace_invites for select to authenticated
  using ((select private.workspace_role(workspace_id)) in ('owner','admin')
         or (project_id is not null and (select private.can_manage_project(project_id)))
         or email = lower((select auth.jwt()) ->> 'email'));
create policy "Admins create invites" on public.workspace_invites for insert to authenticated
  with check (invited_by = (select auth.uid()) and (
                (project_id is null and (select private.workspace_role(workspace_id)) in ('owner','admin'))
             or (project_id is not null and (select private.can_manage_project(project_id))
                 and exists (select 1 from public.projects p where p.id = project_id and p.workspace_id = workspace_invites.workspace_id))));
create policy "Admins revoke invites" on public.workspace_invites for delete to authenticated
  using ((select private.workspace_role(workspace_id)) in ('owner','admin')
         or (project_id is not null and (select private.can_manage_project(project_id))));

create or replace function public.accept_workspace_invite(p_token uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_inv public.workspace_invites%rowtype; v_email text;
begin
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
revoke execute on function public.accept_workspace_invite(uuid) from public, anon;
grant execute on function public.accept_workspace_invite(uuid) to authenticated;

drop function if exists public.get_workspace_invite(uuid);
create function public.get_workspace_invite(p_token uuid)
returns table (workspace_name text, project_name text, project_id uuid, role text, invited_by_email text,
               expires_at timestamptz, accepted boolean, email_matches boolean)
language sql stable security definer set search_path = '' as $$
  select w.name, pr.name, i.project_id, i.role, p.email, i.expires_at, i.accepted_at is not null,
         i.email = (select lower(email) from auth.users where id = (select auth.uid()))
  from public.workspace_invites i
  join public.workspaces w on w.id = i.workspace_id
  left join public.projects pr on pr.id = i.project_id
  left join public.profiles p on p.id = i.invited_by
  where i.token = p_token;
$$;
revoke execute on function public.get_workspace_invite(uuid) from public, anon;
grant execute on function public.get_workspace_invite(uuid) to authenticated;

-- invite notifications name the project when there is one
create or replace function private.notify_invite()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.notifications (user_id, kind, title, body, href)
  select u.id, 'invite',
         case when new.project_id is null then 'Workspace invitation' else 'Project invitation' end,
         case when new.project_id is null
              then 'You were invited to join "' || w.name || '" as ' || new.role || '.'
              else 'You were invited to the project "' || pr.name || '" as ' || new.role || '.' end,
         '/invite/' || new.token
  from auth.users u
  join public.workspaces w on w.id = new.workspace_id
  left join public.projects pr on pr.id = new.project_id
  where lower(u.email) = new.email;
  return null;
end; $$;

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_name text := coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name');
begin
  insert into public.profiles (id, email, full_name, avatar_url)
  values (new.id, new.email, v_name, new.raw_user_meta_data ->> 'avatar_url')
  on conflict (id) do nothing;
  perform private.ensure_personal_workspace(new.id, 'My workspace');
  insert into public.notifications (user_id, kind, title, body, href)
  select new.id, 'invite',
         case when i.project_id is null then 'Workspace invitation' else 'Project invitation' end,
         case when i.project_id is null
              then 'You were invited to join "' || w.name || '" as ' || i.role || '.'
              else 'You were invited to the project "' || pr.name || '" as ' || i.role || '.' end,
         '/invite/' || i.token
  from public.workspace_invites i
  join public.workspaces w on w.id = i.workspace_id
  left join public.projects pr on pr.id = i.project_id
  where i.email = lower(new.email) and i.accepted_at is null and i.expires_at > now();
  return new;
end; $$;
revoke execute on function public.handle_new_user() from public, anon, authenticated;

-- project admins (not only workspace admins) may now change visibility,
-- rename, archive, lock and delete their project; moving it to another
-- workspace still requires admin there
drop policy if exists "Admins update projects" on public.projects;
create policy "Admins update projects" on public.projects for update to authenticated
  using ((select private.can_manage_project(id)))
  with check ((select private.can_manage_project(id)));

-- moving a project to another workspace needs owner/admin rights there
create or replace function private.check_project_move()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.workspace_id is distinct from old.workspace_id and (select auth.uid()) is not null
     and coalesce(private.workspace_role(new.workspace_id), '') not in ('owner','admin') then
    raise exception 'You need to be an owner or admin of the target workspace to move a project there' using errcode = '42501';
  end if;
  return new;
end; $$;
revoke execute on function private.check_project_move() from public, anon, authenticated;
create trigger projects_check_move before update on public.projects
  for each row execute function private.check_project_move();

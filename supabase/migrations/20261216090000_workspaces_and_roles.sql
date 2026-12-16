-- =====================================================================
-- Shared work: workspaces, members, roles and invites.
--
-- Model (agreed 16 Dec 2026):
--   - Every user gets a personal workspace (owner = that user).
--   - Anyone can create more (team) workspaces and invite people.
--   - Every project belongs to one workspace; all members of a workspace
--     can see its projects, with these roles:
--       owner   everything, incl. deleting the workspace; cannot be removed
--       admin   manage members, roles and invites; delete/archive/lock
--               projects; plus everything an editor can do
--       editor  create and edit projects' content (plans, cases, documents,
--               files, links) and create projects
--       viewer  read only
--   - Invites are saved in the app (no email service yet): the invited
--     person sees a notification when signed in with that email, or opens
--     the invite link. Invites expire after 7 days.
--
-- All access rules still go through the functions in schema "private";
-- private.can_access_project() keeps its name, so every existing read
-- rule (audit log, versions, usage log, evidence files...) now follows
-- workspace membership automatically. Write rules are split so viewers
-- can read but not change anything.
-- =====================================================================

-- ------------------------------------------------------------ tables
create table public.workspaces (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(name) between 1 and 100),
  is_personal boolean not null default false,
  created_by  uuid references auth.users (id) on delete set null,
  created_at  timestamptz not null default now()
);
create unique index workspaces_one_personal_per_user on public.workspaces (created_by) where is_personal;

create table public.workspace_members (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id      uuid not null references auth.users (id) on delete cascade,
  role         text not null check (role in ('owner','admin','editor','viewer')),
  joined_at    timestamptz not null default now(),
  primary key (workspace_id, user_id)
);
create index workspace_members_user_idx on public.workspace_members (user_id);

create table public.workspace_invites (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  email        text not null check (email = lower(email) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  role         text not null check (role in ('admin','editor','viewer')),
  token        uuid not null unique default gen_random_uuid(),
  invited_by   uuid references auth.users (id) on delete set null,
  created_at   timestamptz not null default now(),
  expires_at   timestamptz not null default now() + interval '7 days',
  accepted_at  timestamptz
);
create index workspace_invites_workspace_idx on public.workspace_invites (workspace_id);
create index workspace_invites_email_idx on public.workspace_invites (email);
create unique index workspace_invites_one_open_per_email
  on public.workspace_invites (workspace_id, email) where accepted_at is null;

alter table public.projects add column workspace_id uuid references public.workspaces (id) on delete cascade;
create index projects_workspace_idx on public.projects (workspace_id);


-- ------------------------------------------------- role helper functions
-- security definer: they read membership without re-triggering RLS.
create or replace function private.workspace_role(p_workspace_id uuid)
returns text language sql stable security definer set search_path = '' as $$
  select m.role from public.workspace_members m
  where m.workspace_id = p_workspace_id and m.user_id = (select auth.uid());
$$;

create or replace function private.project_role(p_project_id uuid)
returns text language sql stable security definer set search_path = '' as $$
  select m.role
  from public.projects p
  join public.workspace_members m on m.workspace_id = p.workspace_id and m.user_id = (select auth.uid())
  where p.id = p_project_id;
$$;

-- same name and signature as before: every existing read rule keeps working
create or replace function private.can_access_project(p_project_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.project_role(p_project_id) is not null;
$$;

create or replace function private.can_edit_project(p_project_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(private.project_role(p_project_id) in ('owner','admin','editor'), false);
$$;

create or replace function private.can_manage_project(p_project_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(private.project_role(p_project_id) in ('owner','admin'), false);
$$;

create or replace function private.plan_project(p_test_plan_id uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select project_id from public.test_plans where id = p_test_plan_id;
$$;

create or replace function private.scenario_project(p_scenario_id uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select tp.project_id from public.test_scenarios ts join public.test_plans tp on tp.id = ts.test_plan_id
  where ts.id = p_scenario_id;
$$;

-- true when the signed-in user shares at least one workspace with p_user_id
create or replace function private.shares_workspace(p_user_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.workspace_members a
    join public.workspace_members b on b.workspace_id = a.workspace_id
    where a.user_id = (select auth.uid()) and b.user_id = p_user_id);
$$;

revoke execute on function private.workspace_role(uuid), private.project_role(uuid), private.can_edit_project(uuid),
  private.can_manage_project(uuid), private.plan_project(uuid), private.scenario_project(uuid),
  private.shares_workspace(uuid) from public, anon;
grant execute on function private.workspace_role(uuid), private.project_role(uuid), private.can_edit_project(uuid),
  private.can_manage_project(uuid), private.plan_project(uuid), private.scenario_project(uuid),
  private.shares_workspace(uuid) to authenticated, service_role;

-- ------------------------------------------ personal workspace per user
create or replace function private.ensure_personal_workspace(p_user_id uuid, p_name text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  select id into v_id from public.workspaces where created_by = p_user_id and is_personal;
  if v_id is null then
    insert into public.workspaces (name, is_personal, created_by)
    values (coalesce(nullif(btrim(p_name), ''), 'My workspace'), true, p_user_id)
    returning id into v_id;
    insert into public.workspace_members (workspace_id, user_id, role) values (v_id, p_user_id, 'owner');
  end if;
  return v_id;
end; $$;
revoke execute on function private.ensure_personal_workspace(uuid, text) from public, anon, authenticated;

-- new sign-ups: profile (as before) + personal workspace + notify open invites
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_name text := coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name');
begin
  insert into public.profiles (id, email, full_name, avatar_url)
  values (new.id, new.email, v_name, new.raw_user_meta_data ->> 'avatar_url')
  on conflict (id) do nothing;

  perform private.ensure_personal_workspace(new.id, 'My workspace');

  insert into public.notifications (user_id, kind, title, body, href)
  select new.id, 'invite', 'Workspace invitation',
         'You were invited to join "' || w.name || '" as ' || i.role || '.', '/invite/' || i.token
  from public.workspace_invites i join public.workspaces w on w.id = i.workspace_id
  where i.email = lower(new.email) and i.accepted_at is null and i.expires_at > now();
  return new;
end; $$;
revoke execute on function public.handle_new_user() from public, anon, authenticated;

-- back-fill: every existing user gets a personal workspace; projects move into
-- their owner's personal workspace
do $$
declare u record;
begin
  for u in select id from auth.users loop
    perform private.ensure_personal_workspace(u.id, 'My workspace');
  end loop;
  update public.projects p set workspace_id = w.id
  from public.workspaces w
  where p.workspace_id is null and w.created_by = p.owner_id and w.is_personal;
end $$;

-- new projects without a workspace go to the creator's personal workspace
create or replace function private.default_project_workspace()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.workspace_id is null then
    new.workspace_id := private.ensure_personal_workspace(new.owner_id, 'My workspace');
  end if;
  return new;
end; $$;
revoke execute on function private.default_project_workspace() from public, anon, authenticated;
create trigger projects_default_workspace before insert on public.projects
  for each row execute function private.default_project_workspace();

alter table public.projects alter column workspace_id set not null;

-- the creator of a team workspace becomes its owner
create or replace function private.add_workspace_owner()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.created_by is not null and not new.is_personal then
    insert into public.workspace_members (workspace_id, user_id, role) values (new.id, new.created_by, 'owner')
    on conflict do nothing;
  end if;
  return new;
end; $$;
revoke execute on function private.add_workspace_owner() from public, anon, authenticated;
create trigger workspaces_add_owner after insert on public.workspaces
  for each row execute function private.add_workspace_owner();

-- the owner can't be removed or demoted, and only the workspace's creator
-- can be its owner. (Deleting the whole workspace still removes its owner.)
create or replace function private.protect_workspace_owner()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_creator uuid; v_exists boolean;
begin
  if (select auth.uid()) is null then return coalesce(new, old); end if; -- system/admin jobs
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
create trigger workspace_members_protect_owner before insert or update or delete on public.workspace_members
  for each row execute function private.protect_workspace_owner();

-- ------------------------------------------------------ invite functions
-- accept: the signed-in user's email must match the invite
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
  insert into public.workspace_members (workspace_id, user_id, role)
  values (v_inv.workspace_id, (select auth.uid()), v_inv.role)
  on conflict (workspace_id, user_id) do nothing;
  update public.workspace_invites set accepted_at = now() where id = v_inv.id;
  update public.notifications set read = true
    where user_id = (select auth.uid()) and kind = 'invite' and href = '/invite/' || p_token;
  return v_inv.workspace_id;
end; $$;
revoke execute on function public.accept_workspace_invite(uuid) from public, anon;
grant execute on function public.accept_workspace_invite(uuid) to authenticated;

-- invite details for the invite page (only for the invited email)
create or replace function public.get_workspace_invite(p_token uuid)
returns table (workspace_name text, role text, invited_by_email text, expires_at timestamptz, accepted boolean, email_matches boolean)
language sql stable security definer set search_path = '' as $$
  select w.name, i.role, p.email, i.expires_at, i.accepted_at is not null,
         i.email = (select lower(email) from auth.users where id = (select auth.uid()))
  from public.workspace_invites i
  join public.workspaces w on w.id = i.workspace_id
  left join public.profiles p on p.id = i.invited_by
  where i.token = p_token;
$$;
revoke execute on function public.get_workspace_invite(uuid) from public, anon;
grant execute on function public.get_workspace_invite(uuid) to authenticated;

-- notify an existing user when they are invited
create or replace function private.notify_invite()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.notifications (user_id, kind, title, body, href)
  select u.id, 'invite', 'Workspace invitation',
         'You were invited to join "' || w.name || '" as ' || new.role || '.', '/invite/' || new.token
  from auth.users u, public.workspaces w
  where lower(u.email) = new.email and w.id = new.workspace_id;
  return null;
end; $$;
revoke execute on function private.notify_invite() from public, anon, authenticated;
create trigger workspace_invites_notify after insert on public.workspace_invites
  for each row execute function private.notify_invite();

-- ------------------------------------------------------- RLS: new tables
alter table public.workspaces        enable row level security;
alter table public.workspace_members enable row level security;
alter table public.workspace_invites enable row level security;

create policy "Members read their workspaces" on public.workspaces for select to authenticated
  using ((select private.workspace_role(id)) is not null);
create policy "Users create team workspaces" on public.workspaces for insert to authenticated
  with check (created_by = (select auth.uid()) and not is_personal);
create policy "Admins rename workspaces" on public.workspaces for update to authenticated
  using ((select private.workspace_role(id)) in ('owner','admin'))
  with check ((select private.workspace_role(id)) in ('owner','admin'));
create policy "Owner deletes team workspace" on public.workspaces for delete to authenticated
  using ((select private.workspace_role(id)) = 'owner' and not is_personal);

create policy "Members see co-members" on public.workspace_members for select to authenticated
  using ((select private.workspace_role(workspace_id)) is not null);
create policy "Admins change roles" on public.workspace_members for update to authenticated
  using ((select private.workspace_role(workspace_id)) in ('owner','admin'))
  with check ((select private.workspace_role(workspace_id)) in ('owner','admin'));
create policy "Admins remove members, members leave" on public.workspace_members for delete to authenticated
  using ((select private.workspace_role(workspace_id)) in ('owner','admin') or user_id = (select auth.uid()));
-- no insert policy: members are added only by accept_workspace_invite() and triggers

create policy "Admins and invitee read invites" on public.workspace_invites for select to authenticated
  using ((select private.workspace_role(workspace_id)) in ('owner','admin')
         or email = lower((select auth.jwt()) ->> 'email'));
create policy "Admins create invites" on public.workspace_invites for insert to authenticated
  with check ((select private.workspace_role(workspace_id)) in ('owner','admin') and invited_by = (select auth.uid()));
create policy "Admins revoke invites" on public.workspace_invites for delete to authenticated
  using ((select private.workspace_role(workspace_id)) in ('owner','admin'));

-- teammates can see each other's name and email
create policy "Co-members read profiles" on public.profiles for select to authenticated
  using ((select private.shares_workspace(id)));

-- --------------------------------------- RLS: projects (role-aware now)
drop policy if exists "Owners manage their projects" on public.projects;
create policy "Members read projects" on public.projects for select to authenticated
  using ((select private.can_access_project(id)));
create policy "Editors create projects" on public.projects for insert to authenticated
  with check (owner_id = (select auth.uid())
              and (workspace_id is null or (select private.workspace_role(workspace_id)) in ('owner','admin','editor')));
create policy "Admins update projects" on public.projects for update to authenticated
  using ((select private.can_manage_project(id)))
  with check ((select private.workspace_role(workspace_id)) in ('owner','admin'));
create policy "Admins delete projects" on public.projects for delete to authenticated
  using ((select private.can_manage_project(id)));

-- ------------------ RLS: project content (members read, editors write)
drop policy if exists "Project access: requirements" on public.requirements;
create policy "Members read requirements" on public.requirements for select to authenticated using ((select private.can_access_project(project_id)));
create policy "Editors add requirements" on public.requirements for insert to authenticated with check ((select private.can_edit_project(project_id)));
create policy "Editors change requirements" on public.requirements for update to authenticated using ((select private.can_edit_project(project_id))) with check ((select private.can_edit_project(project_id)));
create policy "Editors delete requirements" on public.requirements for delete to authenticated using ((select private.can_edit_project(project_id)));

drop policy if exists "Project access: test plans" on public.test_plans;
create policy "Members read test plans" on public.test_plans for select to authenticated using ((select private.can_access_project(project_id)));
create policy "Editors add test plans" on public.test_plans for insert to authenticated with check ((select private.can_edit_project(project_id)));
create policy "Editors change test plans" on public.test_plans for update to authenticated using ((select private.can_edit_project(project_id))) with check ((select private.can_edit_project(project_id)));
create policy "Editors delete test plans" on public.test_plans for delete to authenticated using ((select private.can_edit_project(project_id)));

drop policy if exists "Project access: test scenarios" on public.test_scenarios;
create policy "Members read scenarios" on public.test_scenarios for select to authenticated using ((select private.can_access_project(private.plan_project(test_plan_id))));
create policy "Editors add scenarios" on public.test_scenarios for insert to authenticated with check ((select private.can_edit_project(private.plan_project(test_plan_id))));
create policy "Editors change scenarios" on public.test_scenarios for update to authenticated using ((select private.can_edit_project(private.plan_project(test_plan_id)))) with check ((select private.can_edit_project(private.plan_project(test_plan_id))));
create policy "Editors delete scenarios" on public.test_scenarios for delete to authenticated using ((select private.can_edit_project(private.plan_project(test_plan_id))));

drop policy if exists "Project access: test cases" on public.test_cases;
create policy "Members read test cases" on public.test_cases for select to authenticated using ((select private.can_access_project(private.scenario_project(test_scenario_id))));
create policy "Editors add test cases" on public.test_cases for insert to authenticated with check ((select private.can_edit_project(private.scenario_project(test_scenario_id))));
create policy "Editors change test cases" on public.test_cases for update to authenticated using ((select private.can_edit_project(private.scenario_project(test_scenario_id)))) with check ((select private.can_edit_project(private.scenario_project(test_scenario_id))));
create policy "Editors delete test cases" on public.test_cases for delete to authenticated using ((select private.can_edit_project(private.scenario_project(test_scenario_id))));

drop policy if exists "Project access: documents" on public.documents;
create policy "Members read documents" on public.documents for select to authenticated using ((select private.can_access_project(project_id)));
create policy "Editors add documents" on public.documents for insert to authenticated with check ((select private.can_edit_project(project_id)));
create policy "Editors change documents" on public.documents for update to authenticated using ((select private.can_edit_project(project_id))) with check ((select private.can_edit_project(project_id)));
create policy "Editors delete documents" on public.documents for delete to authenticated using ((select private.can_edit_project(project_id)));

drop policy if exists "Project access: links" on public.project_links;
create policy "Members read links" on public.project_links for select to authenticated using ((select private.can_access_project(project_id)));
create policy "Editors add links" on public.project_links for insert to authenticated with check ((select private.can_edit_project(project_id)));
create policy "Editors delete links" on public.project_links for delete to authenticated using ((select private.can_edit_project(project_id)));

-- files: members read, editors upload/replace/delete
drop policy if exists "project-files: upload" on storage.objects;
drop policy if exists "project-files: replace" on storage.objects;
drop policy if exists "project-files: delete" on storage.objects;
create policy "project-files: upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'project-files' and private.can_edit_project(private.path_project_id(name)));
create policy "project-files: replace" on storage.objects for update to authenticated
  using (bucket_id = 'project-files' and private.can_edit_project(private.path_project_id(name)))
  with check (bucket_id = 'project-files' and private.can_edit_project(private.path_project_id(name)));
create policy "project-files: delete" on storage.objects for delete to authenticated
  using (bucket_id = 'project-files' and private.can_edit_project(private.path_project_id(name)));

-- notifications for test plans / documents go to the project's workspace
-- owner and admins (not only the project creator)
create or replace function private.notify_project_owner()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_name text; v_ws uuid;
begin
  select name, workspace_id into v_name, v_ws from public.projects where id = new.project_id;
  if v_ws is null then return null; end if;
  if tg_table_name = 'test_plans' then
    insert into public.notifications (user_id, project_id, kind, title, body, href)
    select m.user_id, new.project_id, 'system', 'Test plan generated',
           'A new test plan was saved in ' || v_name || '.', '/projects/' || new.project_id
    from public.workspace_members m where m.workspace_id = v_ws and m.role in ('owner','admin');
  elsif tg_table_name = 'documents' then
    insert into public.notifications (user_id, project_id, kind, title, body, href)
    select m.user_id, new.project_id, 'system', 'Document created',
           '"' || new.title || '" was added to ' || v_name || '.', '/documents/' || new.client_id
    from public.workspace_members m where m.workspace_id = v_ws and m.role in ('owner','admin');
  end if;
  return null;
end; $$;

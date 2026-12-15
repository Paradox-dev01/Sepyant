-- =====================================================================
-- Real storage for the last demo screens:
--   documents      QA documents (bug reports, execution summaries,
--                  tech docs, regression reports, other generated docs)
--   project_links  URLs saved as project resources
--   notifications  per-user notifications (sidebar bell)
-- Access: documents and links follow the project (private.can_access_project);
-- notifications belong to one user. Documents and links are audited.
-- =====================================================================

-- ---------------------------------------------------------- documents
create table public.documents (
  id          uuid primary key default gen_random_uuid(),
  project_id  uuid not null references public.projects (id) on delete cascade,
  client_id   text not null,                       -- id used by the frontend
  type        text not null check (type in ('bug-report','test-plan','test-case-set','execution-summary','tech-doc','regression-report')),
  title       text not null check (char_length(title) between 1 and 300),
  status      text not null default 'draft' check (status in ('draft','in-review','final')),
  data        jsonb not null default '{}'::jsonb,  -- owner, content, comments, resourcesUsed
  created_by  uuid default auth.uid() references auth.users (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (project_id, client_id),
  check (pg_column_size(data) <= 1048576)
);
create index documents_project_id_idx on public.documents (project_id);
create index documents_created_by_idx on public.documents (created_by);

alter table public.documents enable row level security;
create policy "Project access: documents"
  on public.documents for all to authenticated
  using      ((select private.can_access_project(project_id)))
  with check ((select private.can_access_project(project_id)));

create trigger documents_set_updated_at
  before update on public.documents
  for each row execute function public.set_updated_at();

-- ------------------------------------------------------ project_links
create table public.project_links (
  id          uuid primary key default gen_random_uuid(),
  project_id  uuid not null references public.projects (id) on delete cascade,
  url         text not null check (url ~* '^https?://' and char_length(url) <= 2048),
  category    text not null default 'other',
  note        text check (note is null or char_length(note) <= 500),
  created_by  uuid default auth.uid() references auth.users (id) on delete set null,
  created_at  timestamptz not null default now()
);
create index project_links_project_id_idx on public.project_links (project_id);
create index project_links_created_by_idx on public.project_links (created_by);

alter table public.project_links enable row level security;
create policy "Project access: links"
  on public.project_links for all to authenticated
  using      ((select private.can_access_project(project_id)))
  with check ((select private.can_access_project(project_id)));

-- ------------------------------------------------------ notifications
create table public.notifications (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users (id) on delete cascade,
  project_id  uuid references public.projects (id) on delete cascade,
  kind        text not null default 'system' check (kind in ('comment','mention','invite','approval','system')),
  title       text not null,
  body        text not null default '',
  href        text,
  read        boolean not null default false,
  created_at  timestamptz not null default now()
);
create index notifications_user_id_idx on public.notifications (user_id, created_at desc);
create index notifications_project_id_idx on public.notifications (project_id);

alter table public.notifications enable row level security;
-- users see, mark read and delete only their own; rows are created by triggers
create policy "Own notifications: read"
  on public.notifications for select to authenticated
  using (user_id = (select auth.uid()));
create policy "Own notifications: update"
  on public.notifications for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "Own notifications: delete"
  on public.notifications for delete to authenticated
  using (user_id = (select auth.uid()));

-- Notify the project owner when a test plan is generated or a document is added.
create or replace function private.notify_project_owner()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid;
  v_name  text;
begin
  select owner_id, name into v_owner, v_name from public.projects where id = new.project_id;
  if v_owner is null then return null; end if;

  if tg_table_name = 'test_plans' then
    insert into public.notifications (user_id, project_id, kind, title, body, href)
    values (v_owner, new.project_id, 'system', 'Test plan generated',
            'A new test plan was saved in ' || v_name || '.', '/projects/' || new.project_id);
  elsif tg_table_name = 'documents' then
    insert into public.notifications (user_id, project_id, kind, title, body, href)
    values (v_owner, new.project_id, 'system', 'Document created',
            '"' || new.title || '" was added to ' || v_name || '.', '/documents/' || new.client_id);
  end if;
  return null;
end;
$$;
revoke execute on function private.notify_project_owner() from public, anon, authenticated;

create trigger notify_test_plans after insert on public.test_plans
  for each row execute function private.notify_project_owner();
create trigger notify_documents after insert on public.documents
  for each row execute function private.notify_project_owner();

-- ---------------------------------------------- audit for the new tables
create or replace function private.write_audit_log()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row        jsonb := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
  v_project_id uuid;
begin
  if tg_op = 'UPDATE' and to_jsonb(old) = to_jsonb(new) then
    return null;
  end if;

  if tg_table_name = 'projects' then
    v_project_id := (v_row ->> 'id')::uuid;
  elsif tg_table_name in ('requirements', 'test_plans', 'documents', 'project_links') then
    v_project_id := (v_row ->> 'project_id')::uuid;
    if tg_op = 'DELETE' and not exists (select 1 from public.projects where id = v_project_id) then
      return null;
    end if;
  elsif tg_table_name = 'test_scenarios' then
    select tp.project_id into v_project_id
    from public.test_plans tp where tp.id = (v_row ->> 'test_plan_id')::uuid;
    if tg_op = 'DELETE' and v_project_id is null then return null; end if;
  elsif tg_table_name = 'test_cases' then
    select tp.project_id into v_project_id
    from public.test_scenarios ts join public.test_plans tp on tp.id = ts.test_plan_id
    where ts.id = (v_row ->> 'test_scenario_id')::uuid;
    if tg_op = 'DELETE' and v_project_id is null then return null; end if;
  end if;

  insert into public.audit_log (project_id, actor_id, table_name, record_id, action, old_data, new_data)
  values (
    v_project_id,
    (select auth.uid()),
    tg_table_name,
    (v_row ->> 'id')::uuid,
    lower(tg_op),
    case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end,
    case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end
  );
  return null;
end;
$$;
revoke execute on function private.write_audit_log() from public, anon, authenticated;

create trigger audit_documents     after insert or update or delete on public.documents
  for each row execute function private.write_audit_log();
create trigger audit_project_links after insert or update or delete on public.project_links
  for each row execute function private.write_audit_log();

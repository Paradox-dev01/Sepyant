-- =====================================================================
-- Audit log + version history
--
-- 1. audit_log: every create / edit / delete on projects, requirements,
--    test plans, scenarios and test cases is recorded automatically by
--    the database (who, what, when, old and new values). No API code
--    needed. Users can READ the log for projects they can access;
--    nobody can edit or delete entries. Entries are kept after a
--    project is deleted (visible only from the dashboard).
--    When a parent is deleted, the rows deleted along with it are not
--    logged one by one; the parent's delete entry covers them.
--
-- 2. Version history for test plans and test cases: when their CONTENT
--    changes, the previous version is saved and `version` goes up by 1.
--    Approval and run-status changes do not create versions (they are
--    in the audit log). The `version` number cannot be changed by hand.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. AUDIT LOG
-- ---------------------------------------------------------------------
create table if not exists public.audit_log (
  id          bigint generated always as identity primary key,
  project_id  uuid,                 -- no foreign key: entries outlive the project
  actor_id    uuid,                 -- null when changed by the server or dashboard
  table_name  text not null,
  record_id   uuid not null,
  action      text not null check (action in ('insert', 'update', 'delete')),
  old_data    jsonb,
  new_data    jsonb,
  created_at  timestamptz not null default now()
);

create index if not exists idx_audit_log_project_time on public.audit_log (project_id, created_at desc);
create index if not exists idx_audit_log_record       on public.audit_log (record_id);
create index if not exists idx_audit_log_actor        on public.audit_log (actor_id);

alter table public.audit_log enable row level security;

create policy "Project access: read audit log"
  on public.audit_log for select to authenticated
  using (private.can_access_project(project_id));

-- read-only for app users, even if a policy is added by mistake later
revoke insert, update, delete, truncate on public.audit_log from anon, authenticated;

-- trigger function: works out the project, then writes one entry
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
  -- skip updates that changed nothing
  if tg_op = 'UPDATE' and to_jsonb(old) = to_jsonb(new) then
    return null;
  end if;

  -- find the project this row belongs to
  if tg_table_name = 'projects' then
    v_project_id := (v_row ->> 'id')::uuid;
  elsif tg_table_name in ('requirements', 'test_plans') then
    v_project_id := (v_row ->> 'project_id')::uuid;
    -- deleted together with its project: the project's entry covers it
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

create trigger audit_projects       after insert or update or delete on public.projects
  for each row execute function private.write_audit_log();
create trigger audit_requirements   after insert or update or delete on public.requirements
  for each row execute function private.write_audit_log();
create trigger audit_test_plans     after insert or update or delete on public.test_plans
  for each row execute function private.write_audit_log();
create trigger audit_test_scenarios after insert or update or delete on public.test_scenarios
  for each row execute function private.write_audit_log();
create trigger audit_test_cases     after insert or update or delete on public.test_cases
  for each row execute function private.write_audit_log();

-- ---------------------------------------------------------------------
-- 2. VERSION HISTORY
-- ---------------------------------------------------------------------
create table if not exists public.test_plan_versions (
  id            bigint generated always as identity primary key,
  test_plan_id  uuid not null references public.test_plans(id) on delete cascade,
  version       int  not null,
  snapshot      jsonb not null,       -- the full test plan as it was
  changed_by    uuid,                 -- who replaced this version
  created_at    timestamptz not null default now(),
  unique (test_plan_id, version)
);

create table if not exists public.test_case_versions (
  id            bigint generated always as identity primary key,
  test_case_id  uuid not null references public.test_cases(id) on delete cascade,
  version       int  not null,
  snapshot      jsonb not null,       -- the full test case as it was
  changed_by    uuid,
  created_at    timestamptz not null default now(),
  unique (test_case_id, version)
);

create index if not exists idx_test_case_versions_changed_by on public.test_case_versions (changed_by);
create index if not exists idx_test_plan_versions_changed_by on public.test_plan_versions (changed_by);

alter table public.test_plan_versions enable row level security;
alter table public.test_case_versions enable row level security;

create policy "Project access: read test plan versions"
  on public.test_plan_versions for select to authenticated
  using (exists (select 1 from public.test_plans tp
                 where tp.id = test_plan_versions.test_plan_id
                   and private.can_access_project(tp.project_id)));

create policy "Project access: read test case versions"
  on public.test_case_versions for select to authenticated
  using (exists (select 1 from public.test_cases tc
                 join public.test_scenarios ts on ts.id = tc.test_scenario_id
                 join public.test_plans tp on tp.id = ts.test_plan_id
                 where tc.id = test_case_versions.test_case_id
                   and private.can_access_project(tp.project_id)));

revoke insert, update, delete, truncate on public.test_plan_versions, public.test_case_versions from anon, authenticated;

-- test plans: content = content_json
create or replace function private.version_test_plan()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.content_json is distinct from old.content_json then
    insert into public.test_plan_versions (test_plan_id, version, snapshot, changed_by)
    values (old.id, old.version, to_jsonb(old), (select auth.uid()));
    new.version := old.version + 1;
  else
    new.version := old.version;   -- version can't be changed by hand
  end if;
  return new;
end;
$$;

-- test cases: content = title, preconditions, steps, test data, expected
-- result, priority, severity, type
create or replace function private.version_test_case()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (new.title, new.preconditions, new.steps_json, new.test_data, new.expected_result,
      new.priority, new.severity, new.test_type)
     is distinct from
     (old.title, old.preconditions, old.steps_json, old.test_data, old.expected_result,
      old.priority, old.severity, old.test_type) then
    insert into public.test_case_versions (test_case_id, version, snapshot, changed_by)
    values (old.id, coalesce(old.version, 1), to_jsonb(old), (select auth.uid()));
    new.version := coalesce(old.version, 1) + 1;
  else
    new.version := old.version;
  end if;
  return new;
end;
$$;

revoke execute on function private.version_test_plan() from public, anon, authenticated;
revoke execute on function private.version_test_case() from public, anon, authenticated;

create trigger version_test_plans before update on public.test_plans
  for each row execute function private.version_test_plan();
create trigger version_test_cases before update on public.test_cases
  for each row execute function private.version_test_case();

-- =====================================================================
-- RLS hardening + missing indexes
-- Does NOT change who can see what: access is still "project owner only".
-- All project-access checks now go through ONE function,
-- public.can_access_project(), so if projects become shared later,
-- only that function has to change.
-- =====================================================================

-- ---------- 1. Indexes for foreign keys flagged by the Supabase advisor
create index if not exists idx_projects_owner          on public.projects(owner_id);
create index if not exists idx_test_plans_requirement  on public.test_plans(requirement_id);
create index if not exists idx_ai_conversations_project on public.ai_conversations(project_id);
create index if not exists idx_ai_conversations_user    on public.ai_conversations(user_id);
create index if not exists idx_ai_usage_log_project     on public.ai_usage_log(project_id);

-- ---------- 2. Single access-check function
-- security definer: reads projects without re-triggering RLS on projects.
-- search_path = '': prevents search-path hijacking.
create or replace function public.can_access_project(p_project_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.projects p
    where p.id = p_project_id
      and p.owner_id = (select auth.uid())
  );
$$;

revoke execute on function public.can_access_project(uuid) from public, anon;
grant  execute on function public.can_access_project(uuid) to authenticated;

-- ---------- 3. Recreate policies (same behaviour, faster, one access rule)

-- projects
drop policy if exists "Users manage their own projects" on public.projects;
create policy "Owners manage their projects"
  on public.projects for all to authenticated
  using      (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

-- requirements
drop policy if exists "Users manage requirements in their own projects" on public.requirements;
create policy "Project access: requirements"
  on public.requirements for all to authenticated
  using      (public.can_access_project(project_id))
  with check (public.can_access_project(project_id));

-- test_plans
drop policy if exists "Users manage test plans in their own projects" on public.test_plans;
create policy "Project access: test plans"
  on public.test_plans for all to authenticated
  using      (public.can_access_project(project_id))
  with check (public.can_access_project(project_id));

-- test_scenarios (project found through the parent test plan)
drop policy if exists "Users manage scenarios via parent test plan" on public.test_scenarios;
create policy "Project access: test scenarios"
  on public.test_scenarios for all to authenticated
  using (exists (
    select 1 from public.test_plans tp
    where tp.id = test_scenarios.test_plan_id
      and public.can_access_project(tp.project_id)))
  with check (exists (
    select 1 from public.test_plans tp
    where tp.id = test_scenarios.test_plan_id
      and public.can_access_project(tp.project_id)));

-- test_cases (project found through scenario -> test plan)
drop policy if exists "Users manage test cases via parent scenario" on public.test_cases;
create policy "Project access: test cases"
  on public.test_cases for all to authenticated
  using (exists (
    select 1 from public.test_scenarios ts
    join public.test_plans tp on tp.id = ts.test_plan_id
    where ts.id = test_cases.test_scenario_id
      and public.can_access_project(tp.project_id)))
  with check (exists (
    select 1 from public.test_scenarios ts
    join public.test_plans tp on tp.id = ts.test_plan_id
    where ts.id = test_cases.test_scenario_id
      and public.can_access_project(tp.project_id)));

-- ai_conversations: own conversations, and only inside projects you can access
drop policy if exists "Users manage their own AI conversations" on public.ai_conversations;
create policy "Own conversations in accessible projects"
  on public.ai_conversations for all to authenticated
  using      (user_id = (select auth.uid()) and public.can_access_project(project_id))
  with check (user_id = (select auth.uid()) and public.can_access_project(project_id));

-- ai_usage_log: read-only for users; inserts come only from the server's
-- admin (service-role) client, which bypasses RLS, so the old
-- "with check (true)" insert policy is removed.
drop policy if exists "Users view usage logs for their own projects" on public.ai_usage_log;
drop policy if exists "Service role inserts usage logs" on public.ai_usage_log;
create policy "Project access: read usage logs"
  on public.ai_usage_log for select to authenticated
  using (public.can_access_project(project_id));

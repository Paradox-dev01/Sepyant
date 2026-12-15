-- =====================================================================
-- save_generated_test_plan(): save one AI generation in a single step.
--
-- Saves the requirement, the test plan, every scenario and every test
-- case together. If any part fails, NOTHING is saved (one transaction),
-- so there are no half-saved plans and no manual clean-up in the API.
--
-- Runs with the caller's permissions (security invoker), so the normal
-- security rules apply: a user can only save into a project they can
-- access.
--
-- Called from the API with:
--   supabase.rpc('save_generated_test_plan', {
--     p_project_id, p_requirement_text, p_plan  // p_plan = AI output object
--   })
--
-- p_plan is the object produced by TestPlanGenerationSchema:
--   { overview, scope, out_of_scope, testing_approach,
--     recommended_case_count, recommendation_reason,
--     scenarios: [ { title, description, priority,
--       test_cases: [ { title, preconditions, steps[], test_data,
--         expected_result, priority, severity, test_type,
--         needs_verification } ] } ] }
--
-- Returns: { test_plan: {...}, scenarios: [ {..., test_cases: [...]} ] }
-- =====================================================================

create or replace function public.save_generated_test_plan(
  p_project_id       uuid,
  p_requirement_text text,
  p_plan             jsonb,
  p_source_type      text default 'text'
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_requirement_id uuid;
  v_plan           public.test_plans%rowtype;
  v_scenario       jsonb;
  v_scenario_id    uuid;
  v_case           jsonb;
  v_result         jsonb;
begin
  -- ---------- basic input checks (clear errors instead of DB errors)
  if p_project_id is null then
    raise exception 'p_project_id is required' using errcode = '22023';
  end if;
  if coalesce(btrim(p_requirement_text), '') = '' then
    raise exception 'p_requirement_text is required' using errcode = '22023';
  end if;
  if p_plan is null or jsonb_typeof(p_plan -> 'scenarios') <> 'array'
     or jsonb_array_length(p_plan -> 'scenarios') = 0 then
    raise exception 'p_plan.scenarios must be a non-empty array' using errcode = '22023';
  end if;

  -- ---------- access check (security rules also enforce this)
  if not exists (select 1 from public.projects where id = p_project_id) then
    raise exception 'Project not found or access denied' using errcode = '42501';
  end if;

  -- ---------- 1. requirement
  insert into public.requirements (project_id, source_type, raw_content)
  values (p_project_id, p_source_type, p_requirement_text)
  returning id into v_requirement_id;

  -- ---------- 2. test plan (summary fields only; scenarios go in their own table)
  insert into public.test_plans (project_id, requirement_id, content_json)
  values (
    p_project_id,
    v_requirement_id,
    jsonb_build_object(
      'overview',               p_plan -> 'overview',
      'scope',                  p_plan -> 'scope',
      'out_of_scope',           coalesce(p_plan -> 'out_of_scope', '""'::jsonb),
      'testing_approach',       p_plan -> 'testing_approach',
      'recommended_case_count', p_plan -> 'recommended_case_count',
      'recommendation_reason',  p_plan -> 'recommendation_reason'
    )
  )
  returning * into v_plan;

  -- ---------- 3. scenarios and their test cases
  for v_scenario in select * from jsonb_array_elements(p_plan -> 'scenarios')
  loop
    insert into public.test_scenarios (test_plan_id, title, description, priority)
    values (
      v_plan.id,
      v_scenario ->> 'title',
      coalesce(v_scenario ->> 'description', ''),
      coalesce(v_scenario ->> 'priority', 'medium')
    )
    returning id into v_scenario_id;

    for v_case in select * from jsonb_array_elements(coalesce(v_scenario -> 'test_cases', '[]'::jsonb))
    loop
      insert into public.test_cases (
        test_scenario_id, title, preconditions, steps_json, test_data,
        expected_result, priority, severity, test_type,
        ai_generated, approved, needs_verification
      )
      values (
        v_scenario_id,
        v_case ->> 'title',
        coalesce(v_case ->> 'preconditions', ''),
        coalesce(v_case -> 'steps', '[]'::jsonb),
        coalesce(v_case ->> 'test_data', ''),
        v_case ->> 'expected_result',
        coalesce(v_case ->> 'priority', 'medium'),
        coalesce(v_case ->> 'severity', 'medium'),
        coalesce(v_case ->> 'test_type', 'functional'),
        true,
        false,
        coalesce((v_case ->> 'needs_verification')::boolean, false)
      );
    end loop;
  end loop;

  -- ---------- 4. return everything that was saved, in the shape the UI uses
  select jsonb_build_object(
    'test_plan', to_jsonb(v_plan),
    'scenarios', coalesce(jsonb_agg(s.obj order by s.created_at, s.id), '[]'::jsonb)
  )
  into v_result
  from (
    select ts.id, ts.created_at,
           to_jsonb(ts) || jsonb_build_object(
             'test_cases',
             coalesce((select jsonb_agg(to_jsonb(tc) order by tc.created_at, tc.id)
                       from public.test_cases tc
                       where tc.test_scenario_id = ts.id), '[]'::jsonb)
           ) as obj
    from public.test_scenarios ts
    where ts.test_plan_id = v_plan.id
  ) s;

  return v_result;
end;
$$;

revoke execute on function public.save_generated_test_plan(uuid, text, jsonb, text) from public, anon;
grant  execute on function public.save_generated_test_plan(uuid, text, jsonb, text) to authenticated;

-- =====================================================================
-- Sepyant demo data cleanup
--
-- Deletes demo projects (name starting with "[DEMO] ") and everything in
-- them: requirements, test plans, scenarios, test cases, conversations
-- and AI usage records. Real projects are never touched.
--
-- HOW TO RUN
--   Supabase Dashboard -> SQL Editor -> New query -> paste -> Run.
--   By default it removes demo projects for ONE account (set the email).
--   To remove demo projects for ALL accounts, set v_email to null.
-- =====================================================================

do $$
declare
  v_email   text := 'your.email@example.com';   -- <-- CHANGE THIS (or null for all accounts)
  v_deleted int;
begin
  delete from public.projects p
  where p.name like '[DEMO] %'
    and (v_email is null
         or p.owner_id = (select id from auth.users where lower(email) = lower(v_email)));
  get diagnostics v_deleted = row_count;
  raise notice 'Deleted % demo project(s)', v_deleted;
end;
$$;

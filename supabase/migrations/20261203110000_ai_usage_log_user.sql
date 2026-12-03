-- =====================================================================
-- Record which user triggered each AI call.
--
-- Usage logs are written by the server's admin (service-role) client,
-- which has no signed-in user of its own, so the API must pass the
-- user's id explicitly:
--   admin.from('ai_usage_log').insert({ ..., user_id: user.id })
--
-- The column is optional so existing rows and older code keep working.
-- If a user account is deleted, their usage rows are kept (user_id
-- becomes empty) so project usage totals stay correct.
-- Who can read usage logs does not change.
-- =====================================================================

alter table public.ai_usage_log
  add column if not exists user_id uuid references auth.users(id) on delete set null;

create index if not exists idx_ai_usage_log_user on public.ai_usage_log(user_id);

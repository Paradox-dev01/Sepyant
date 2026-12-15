-- =====================================================================
-- Project lifecycle: archive and lock
--   archived = hidden from the active project lists (can be restored)
--   locked   = read-only; rename and delete are refused until unlocked
-- Both default to false, so existing projects are unchanged.
-- Updates are recorded by the existing audit trigger on projects.
-- =====================================================================
alter table public.projects
  add column if not exists archived boolean not null default false,
  add column if not exists locked   boolean not null default false;

-- =====================================================================
-- Saved chat history (conversations) in public.ai_conversations.
--
-- The table existed since 0001_init but was never used by the app.
-- Changes:
--   - project_id becomes optional: "New chat" conversations that are not
--     inside a project (standalone chats) have no project.
--   - client_id: the id the frontend uses (unique per user).
--   - title + data (category, pinned, archived, locked, project name) +
--     updated_at, so the whole conversation list can be shown and managed.
--   - messages stay in messages_json (size-limited to 2 MB per chat).
-- Access: only the user who owns a chat can see or change it; chats inside
-- a project also require access to that project.
-- =====================================================================

alter table public.ai_conversations
  alter column project_id drop not null,
  add column if not exists client_id  text,
  add column if not exists title      text not null default 'New conversation',
  add column if not exists data       jsonb not null default '{}'::jsonb,
  add column if not exists updated_at timestamptz not null default now();

-- existing rows (if any) get a client id so the column can be required
update public.ai_conversations set client_id = id::text where client_id is null;
alter table public.ai_conversations alter column client_id set not null;

alter table public.ai_conversations
  add constraint ai_conversations_user_client_unique unique (user_id, client_id),
  add constraint ai_conversations_title_length check (char_length(title) between 1 and 300),
  add constraint ai_conversations_messages_size check (pg_column_size(messages_json) <= 2097152);

create index if not exists idx_ai_conversations_user_updated on public.ai_conversations (user_id, updated_at desc);

drop policy if exists "Own conversations in accessible projects" on public.ai_conversations;
create policy "Own conversations"
  on public.ai_conversations for all to authenticated
  using      (user_id = (select auth.uid()) and (project_id is null or (select private.can_access_project(project_id))))
  with check (user_id = (select auth.uid()) and (project_id is null or (select private.can_access_project(project_id))));

create trigger ai_conversations_set_updated_at
  before update on public.ai_conversations
  for each row execute function public.set_updated_at();

-- When a project is deleted, its chats are kept and become standalone chats
-- (the app already moves them to "Chats"), instead of being deleted with it.
alter table public.ai_conversations drop constraint if exists ai_conversations_project_id_fkey;
alter table public.ai_conversations
  add constraint ai_conversations_project_id_fkey
  foreign key (project_id) references public.projects (id) on delete set null;

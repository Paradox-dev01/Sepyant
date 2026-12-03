-- =====================================================================
-- File storage
--
-- Two private buckets. Every file path must start with the project id:
--     <project_id>/<anything>      e.g.  3f2a.../requirements/spec.pdf
-- Access follows the same rule as the rest of the database:
-- you can use a project's files only if you can access that project
-- (private.can_access_project). When projects become shared, files
-- become shared automatically, with no change needed here.
--
--  project-files        requirement documents and project resources
--                       uploaded by users. Max 10 MB per file.
--                       Signed-in users with project access can
--                       upload, read, replace and delete.
--
--  automation-evidence  screenshots, videos, logs and traces from
--                       automated test runs. Max 50 MB per file.
--                       Users with project access can READ only;
--                       files are written by the server/automation
--                       worker (service-role key bypasses these rules).
-- =====================================================================

-- ---------- buckets
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('project-files', 'project-files', false, 10485760, null),
  ('automation-evidence', 'automation-evidence', false, 52428800,
   array['image/png','image/jpeg','image/webp','video/webm','video/mp4',
         'text/plain','application/json','application/zip'])
on conflict (id) do update
  set public             = excluded.public,
      file_size_limit    = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- ---------- helper: read the project id from the first folder of a path
-- Returns null (=> access denied) if the first folder is not a valid id.
create or replace function private.path_project_id(p_name text)
returns uuid
language sql
immutable
set search_path = ''
as $$
  select case
    when split_part(p_name, '/', 1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    then split_part(p_name, '/', 1)::uuid
  end;
$$;

revoke execute on function private.path_project_id(text) from public, anon;
grant  execute on function private.path_project_id(text) to authenticated, service_role;

-- ---------- project-files: full access for users who can access the project
create policy "project-files: read"
  on storage.objects for select to authenticated
  using (bucket_id = 'project-files'
         and private.can_access_project(private.path_project_id(name)));

create policy "project-files: upload"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'project-files'
              and private.can_access_project(private.path_project_id(name)));

create policy "project-files: replace"
  on storage.objects for update to authenticated
  using      (bucket_id = 'project-files'
              and private.can_access_project(private.path_project_id(name)))
  with check (bucket_id = 'project-files'
              and private.can_access_project(private.path_project_id(name)));

create policy "project-files: delete"
  on storage.objects for delete to authenticated
  using (bucket_id = 'project-files'
         and private.can_access_project(private.path_project_id(name)));

-- ---------- automation-evidence: read-only for users with project access
create policy "automation-evidence: read"
  on storage.objects for select to authenticated
  using (bucket_id = 'automation-evidence'
         and private.can_access_project(private.path_project_id(name)));

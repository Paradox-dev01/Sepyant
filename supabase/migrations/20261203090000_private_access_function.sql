-- =====================================================================
-- Move the project access-check function out of the public API.
--
-- Functions in the "public" schema can be called by any signed-in user
-- through the REST API (/rest/v1/rpc/...). can_access_project() is only
-- meant to be used inside security rules, so it moves to a "private"
-- schema that the API does not expose.
--
-- Security rules refer to the function internally by its ID, not its
-- name, so every existing rule keeps working without being rewritten.
-- Nobody's access changes.
-- =====================================================================

create schema if not exists private;

-- signed-in users need to "see" the schema and run the function so the
-- security rules can use it; the schema itself is not exposed by the API
revoke all on schema private from public, anon;
grant usage on schema private to authenticated, service_role;

alter function public.can_access_project(uuid) set schema private;

revoke execute on function private.can_access_project(uuid) from public, anon;
grant  execute on function private.can_access_project(uuid) to authenticated, service_role;

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { canManageRole, getProjectRole } from '@/lib/server/project-role';
import { createClient, createAdminClient } from '@/lib/supabase/server';

// ============================================================================
// Real project endpoints (Supabase mode). The dev-only /api/dev/projects route
// is still used when NEXT_PUBLIC_DEV_BYPASS_AUTH=1.
//
//   PATCH  /api/projects/:id   rename, description, archive/restore, lock/unlock
//   DELETE /api/projects/:id   deletes the project's files from both storage
//                              buckets, then the project (its plans, scenarios,
//                              cases, requirements etc. are removed by cascade)
//
// Access: the signed-in user's client is used for every database read/write,
// so the security rules (RLS) decide who may change a project. The admin
// client is only used to remove storage files, and only after the user's
// access to the project has been confirmed.
// ============================================================================

const STORAGE_BUCKETS = ['project-files', 'automation-evidence'] as const;
const PROJECT_COLUMNS = 'id, name, description, archived, locked, created_at';

const PatchSchema = z
  .object({
    name: z.string().trim().min(1, 'name cannot be empty').max(200, 'name must be at most 200 characters').optional(),
    description: z.string().max(5000, 'description must be at most 5000 characters').nullable().optional(),
    archived: z.boolean().optional(),
    locked: z.boolean().optional(),
    workspace_id: z.guid().optional(), // move to another workspace (admin there)
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');

type RouteContext = { params: Promise<{ id: string }> };

/** Validates the id, checks sign-in and loads the project the user can access. */
async function loadProject(ctx: RouteContext) {
  const { id } = await ctx.params;
  if (!z.guid().safeParse(id).success) {
    return { error: NextResponse.json({ error: 'Invalid project id' }, { status: 400 }) };
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { error: NextResponse.json({ error: 'Not authenticated' }, { status: 401 }) };
  }

  const { data: project } = await supabase.from('projects').select(PROJECT_COLUMNS).eq('id', id).maybeSingle();
  if (!project) {
    return { error: NextResponse.json({ error: 'Project not found' }, { status: 404 }) };
  }

  return { supabase, project, user };
}

export async function PATCH(req: NextRequest, ctx: RouteContext) {
  const loaded = await loadProject(ctx);
  if ('error' in loaded) return loaded.error;
  const { supabase, project, user } = loaded;

  // [ROLES] renaming, archiving, locking and moving need project admin rights
  const access = await getProjectRole(supabase, user.id, project.id);
  if (!canManageRole(access?.role || null)) {
    return NextResponse.json({ error: 'Only the project admin, the workspace owner or a workspace admin can change this project.' }, { status: 403 });
  }

  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }
  const parsed = PatchSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues.map((i) => i.message).join('; ') }, { status: 400 });
  }
  const patch = parsed.data;

  // A locked project can't be renamed or edited unless the same request unlocks it.
  const editsContent = patch.name !== undefined || patch.description !== undefined;
  if (project.locked && editsContent && patch.locked !== false) {
    return NextResponse.json({ error: 'Project is locked. Unlock it first.' }, { status: 409 });
  }

  const { data: updated, error } = await supabase
    .from('projects')
    .update(patch)
    .eq('id', project.id)
    .select(PROJECT_COLUMNS)
    .maybeSingle();

  if (error || !updated) {
    return NextResponse.json({ error: `Could not update the project: ${error?.message || 'access denied'}` }, { status: 403 });
  }

  return NextResponse.json({ project: updated });
}

type StorageApi = ReturnType<typeof createAdminClient>['storage'];

/** Lists every file path under `prefix` in a bucket (including sub-folders). */
async function listAllPaths(storage: StorageApi, bucket: string, prefix: string): Promise<string[]> {
  const paths: string[] = [];
  const PAGE = 1000;
  for (let offset = 0; ; offset += PAGE) {
    const { data, error } = await storage.from(bucket).list(prefix, { limit: PAGE, offset });
    if (error) throw new Error(`listing ${bucket}/${prefix} failed: ${error.message}`);
    if (!data || data.length === 0) break;
    for (const item of data) {
      const path = `${prefix}/${item.name}`;
      // Folders come back without an id.
      if (item.id === null) paths.push(...(await listAllPaths(storage, bucket, path)));
      else paths.push(path);
    }
    if (data.length < PAGE) break;
  }
  return paths;
}

export async function DELETE(_req: NextRequest, ctx: RouteContext) {
  const loaded = await loadProject(ctx);
  if ('error' in loaded) return loaded.error;
  const { supabase, project, user } = loaded;

  // [ROLES] check delete rights BEFORE removing any files: the file cleanup
  // below uses admin rights, so a viewer or editor must be stopped here.
  const access = await getProjectRole(supabase, user.id, project.id);
  if (!canManageRole(access?.role || null)) {
    return NextResponse.json({ error: 'Only the project admin, the workspace owner or a workspace admin can delete this project.' }, { status: 403 });
  }

  if (project.locked) {
    return NextResponse.json({ error: 'Project is locked. Unlock it before deleting.' }, { status: 409 });
  }

  // 1. Remove the project's files from both buckets (paths start with <project_id>/).
  //    If this fails, stop: the project is kept so nothing is left half-deleted.
  const storage = createAdminClient().storage;
  let filesRemoved = 0;
  try {
    for (const bucket of STORAGE_BUCKETS) {
      const paths = await listAllPaths(storage, bucket, project.id);
      for (let i = 0; i < paths.length; i += 100) {
        const batch = paths.slice(i, i + 100);
        const { error } = await storage.from(bucket).remove(batch);
        if (error) throw new Error(`removing files from ${bucket} failed: ${error.message}`);
        filesRemoved += batch.length;
      }
    }
  } catch (err: any) {
    console.error('[sepyant] project file cleanup failed:', err?.message);
    return NextResponse.json(
      { error: `Could not delete the project's files (${err?.message || 'unknown error'}). The project was not deleted.` },
      { status: 500 }
    );
  }

  // 2. Delete the project row (RLS: owner only). Related rows are removed by cascade.
  const { data: deleted, error } = await supabase.from('projects').delete().eq('id', project.id).select('id');
  if (error || !deleted || deleted.length === 0) {
    return NextResponse.json({ error: `Could not delete the project: ${error?.message || 'access denied'}` }, { status: 403 });
  }

  return NextResponse.json({ ok: true, filesRemoved });
}

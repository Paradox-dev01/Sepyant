import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';

// ============================================================================
// Project files (Supabase Storage, bucket "project-files").
//
//   GET    /api/projects/:id/files               list the project's files
//   POST   /api/projects/:id/files               upload (multipart, field "file")
//   DELETE /api/projects/:id/files?path=<path>   delete one file
//
// Files are stored at <project_id>/<timestamp>-<safe file name>.
// Everything runs as the signed-in user, so the storage security rules
// (private.can_access_project) decide access. Locked projects refuse
// uploads and deletes. The bucket itself also enforces the 10 MB limit.
// ============================================================================

const BUCKET = 'project-files';
const MAX_FILE_BYTES = 10 * 1024 * 1024; // matches the bucket limit
const MAX_FILES_PER_UPLOAD = 10;

type RouteContext = { params: Promise<{ id: string }> };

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
  const { data: project } = await supabase.from('projects').select('id, locked').eq('id', id).maybeSingle();
  if (!project) {
    return { error: NextResponse.json({ error: 'Project not found' }, { status: 404 }) };
  }
  return { supabase, project };
}

/** "1734259200000-login_spec.pdf" -> "login_spec.pdf" */
function displayName(objectName: string) {
  return objectName.replace(/^\d{10,}-/, '');
}

function safeFileName(name: string) {
  const cleaned = name
    .normalize('NFKD')
    .replace(/[^\w.\- ]+/g, '')
    .replace(/\s+/g, '_')
    .slice(-120);
  return cleaned || 'file';
}

export async function GET(_req: NextRequest, ctx: RouteContext) {
  const loaded = await loadProject(ctx);
  if ('error' in loaded) return loaded.error;
  const { supabase, project } = loaded;

  const { data, error } = await supabase.storage
    .from(BUCKET)
    .list(project.id, { limit: 1000, sortBy: { column: 'created_at', order: 'desc' } });
  if (error) {
    return NextResponse.json({ error: `Could not list files: ${error.message}` }, { status: 500 });
  }

  const files = (data || [])
    .filter((o) => o.id !== null) // skip sub-folders
    .map((o) => ({
      path: `${project.id}/${o.name}`,
      name: displayName(o.name),
      size: (o.metadata as any)?.size ?? null,
      mime: (o.metadata as any)?.mimetype ?? null,
      createdAt: o.created_at,
    }));

  return NextResponse.json({ files });
}

export async function POST(req: NextRequest, ctx: RouteContext) {
  const loaded = await loadProject(ctx);
  if ('error' in loaded) return loaded.error;
  const { supabase, project } = loaded;

  if (project.locked) {
    return NextResponse.json({ error: 'Project is locked. Unlock it to upload files.' }, { status: 409 });
  }

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ error: 'Expected multipart form data' }, { status: 400 });
  }
  const files = form.getAll('file').filter((f): f is File => f instanceof File);
  if (files.length === 0) {
    return NextResponse.json({ error: 'No file provided (form field "file")' }, { status: 400 });
  }
  if (files.length > MAX_FILES_PER_UPLOAD) {
    return NextResponse.json({ error: `At most ${MAX_FILES_PER_UPLOAD} files per upload` }, { status: 400 });
  }
  const tooBig = files.find((f) => f.size > MAX_FILE_BYTES);
  if (tooBig) {
    return NextResponse.json({ error: `"${tooBig.name}" is larger than 10 MB` }, { status: 413 });
  }

  const uploaded: { path: string; name: string; size: number; mime: string }[] = [];
  const failed: { name: string; error: string }[] = [];
  for (const [i, file] of files.entries()) {
    const path = `${project.id}/${Date.now() + i}-${safeFileName(file.name)}`;
    const { error } = await supabase.storage.from(BUCKET).upload(path, file, {
      contentType: file.type || 'application/octet-stream',
      upsert: false,
    });
    if (error) failed.push({ name: file.name, error: error.message });
    else uploaded.push({ path, name: file.name, size: file.size, mime: file.type });
  }

  const status = uploaded.length === 0 ? 500 : 200;
  return NextResponse.json(
    { uploaded, failed, ...(uploaded.length === 0 ? { error: failed[0]?.error || 'Upload failed' } : {}) },
    { status }
  );
}

export async function DELETE(req: NextRequest, ctx: RouteContext) {
  const loaded = await loadProject(ctx);
  if ('error' in loaded) return loaded.error;
  const { supabase, project } = loaded;

  if (project.locked) {
    return NextResponse.json({ error: 'Project is locked. Unlock it to delete files.' }, { status: 409 });
  }

  const path = req.nextUrl.searchParams.get('path') || '';
  if (!path.startsWith(`${project.id}/`) || path.includes('..')) {
    return NextResponse.json({ error: 'Invalid file path' }, { status: 400 });
  }

  const { data, error } = await supabase.storage.from(BUCKET).remove([path]);
  if (error) {
    return NextResponse.json({ error: `Could not delete the file: ${error.message}` }, { status: 500 });
  }
  if (!data || data.length === 0) {
    return NextResponse.json({ error: 'File not found' }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}

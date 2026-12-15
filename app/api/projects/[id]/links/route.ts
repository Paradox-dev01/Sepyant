import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';

// ============================================================================
// [BACKEND] URLs saved as project resources (public.project_links).
//   GET    /api/projects/:id/links
//   POST   /api/projects/:id/links            { url, category?, note? }
//   DELETE /api/projects/:id/links?linkId=<uuid>
// Runs as the signed-in user (RLS: private.can_access_project). Locked
// projects refuse changes. URLs are only stored, never fetched.
// ============================================================================

type Ctx = { params: Promise<{ id: string }> };
const CATEGORIES = ['requirements', 'api-doc', 'design', 'spec', 'data', 'other'] as const;

async function loadProject(ctx: Ctx) {
  const { id } = await ctx.params;
  if (!z.guid().safeParse(id).success) return { error: NextResponse.json({ error: 'Invalid project id' }, { status: 400 }) };
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: NextResponse.json({ error: 'Not authenticated' }, { status: 401 }) };
  const { data: project } = await supabase.from('projects').select('id, locked').eq('id', id).maybeSingle();
  if (!project) return { error: NextResponse.json({ error: 'Project not found' }, { status: 404 }) };
  return { supabase, project, user };
}

export async function GET(_req: NextRequest, ctx: Ctx) {
  const l = await loadProject(ctx);
  if ('error' in l) return l.error;
  const { data, error } = await l.supabase
    .from('project_links')
    .select('id, url, category, note, created_at')
    .eq('project_id', l.project.id)
    .order('created_at', { ascending: false });
  if (error) return NextResponse.json({ error: `Could not load links: ${error.message}` }, { status: 500 });
  return NextResponse.json({ links: data || [] });
}

export async function POST(req: NextRequest, ctx: Ctx) {
  const l = await loadProject(ctx);
  if ('error' in l) return l.error;
  if (l.project.locked) return NextResponse.json({ error: 'Project is locked. Unlock it to add links.' }, { status: 409 });

  const body = await req.json().catch(() => null);
  const parsed = z
    .object({
      url: z.string().trim().max(2048).regex(/^https?:\/\//i, 'URL must start with http:// or https://'),
      category: z.enum(CATEGORIES).default('other'),
      note: z.string().max(500).optional(),
    })
    .safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues.map((i) => i.message).join('; ') }, { status: 400 });

  // Same URL already saved in this project? Don't store it twice.
  const { data: existing } = await l.supabase
    .from('project_links')
    .select('id')
    .eq('project_id', l.project.id)
    .eq('url', parsed.data.url)
    .limit(1);
  if (existing?.length) return NextResponse.json({ error: 'This URL is already saved in the project.' }, { status: 409 });

  const { data, error } = await l.supabase
    .from('project_links')
    .insert({ project_id: l.project.id, ...parsed.data })
    .select('id, url, category, note, created_at')
    .single();
  if (error) return NextResponse.json({ error: `Could not save the link: ${error.message}` }, { status: 403 });
  return NextResponse.json({ link: data });
}

export async function DELETE(req: NextRequest, ctx: Ctx) {
  const l = await loadProject(ctx);
  if ('error' in l) return l.error;
  if (l.project.locked) return NextResponse.json({ error: 'Project is locked. Unlock it to remove links.' }, { status: 409 });

  const linkId = req.nextUrl.searchParams.get('linkId') || '';
  if (!z.guid().safeParse(linkId).success) return NextResponse.json({ error: 'Invalid link id' }, { status: 400 });
  const { data, error } = await l.supabase.from('project_links').delete().eq('id', linkId).eq('project_id', l.project.id).select('id');
  if (error) return NextResponse.json({ error: `Could not remove the link: ${error.message}` }, { status: 403 });
  if (!data?.length) return NextResponse.json({ error: 'Link not found' }, { status: 404 });
  return NextResponse.json({ ok: true });
}

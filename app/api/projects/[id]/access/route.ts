import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { appOrigin } from '@/lib/server/workspaces';

// ============================================================================
// [BACKEND] Members & access of one project.
//   GET    /api/projects/:id/access
//          visibility, my role, everyone with access (workspace members with
//          their workspace role / per-project role, project-only members),
//          open project invites
//   PATCH  /api/projects/:id/access { visibility }            shared / private
//   PATCH  /api/projects/:id/access { userId, role }          per-project role:
//          'admin' | 'editor' | 'viewer' | 'none' (no access) | 'default'
//          ('default' removes the per-project entry -> workspace role applies)
//   POST   /api/projects/:id/access { email, role }          invite to this project only
//   DELETE /api/projects/:id/access?inviteId=...             revoke a project invite
// Changes need project admin rights (workspace owner/admin, project admin or
// the project's creator); the database enforces this too.
// ============================================================================

type Ctx = { params: Promise<{ id: string }> };
type Role = 'owner' | 'admin' | 'editor' | 'viewer';

async function setup(ctx: Ctx) {
  const { id } = await ctx.params;
  if (!z.guid().safeParse(id).success) return { error: NextResponse.json({ error: 'Invalid project id' }, { status: 400 }) } as const;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: NextResponse.json({ error: 'Not authenticated' }, { status: 401 }) } as const;
  const { data: project } = await supabase
    .from('projects')
    .select('id, name, owner_id, workspace_id, visibility, workspaces(name)')
    .eq('id', id)
    .maybeSingle();
  if (!project) return { error: NextResponse.json({ error: 'Project not found' }, { status: 404 }) } as const;

  const [{ data: wm }, { data: pm }] = await Promise.all([
    supabase.from('workspace_members').select('role').eq('workspace_id', project.workspace_id).eq('user_id', user.id).maybeSingle(),
    supabase.from('project_members').select('role').eq('project_id', id).eq('user_id', user.id).maybeSingle(),
  ]);
  const wsRole = (wm?.role || null) as Role | null;
  let myRole: Role | null;
  if (wsRole === 'owner' || wsRole === 'admin') myRole = wsRole;
  else if (pm?.role) myRole = pm.role === 'none' ? null : (pm.role as Role);
  else if (project.owner_id === user.id) myRole = 'admin';
  else myRole = project.visibility === 'private' ? null : wsRole;
  const canManage = myRole === 'owner' || myRole === 'admin';
  return { supabase, user, project: project as any, myRole, canManage } as const;
}

export async function GET(req: NextRequest, ctx: Ctx) {
  const s = await setup(ctx);
  if ('error' in s) return s.error;
  const { supabase, project } = s;

  const [{ data: wsMembers }, { data: projMembers }] = await Promise.all([
    supabase.from('workspace_members').select('user_id, role').eq('workspace_id', project.workspace_id),
    supabase.from('project_members').select('user_id, role').eq('project_id', project.id),
  ]);
  const ids = [...new Set([...(wsMembers || []).map((m) => m.user_id), ...(projMembers || []).map((m) => m.user_id)])];
  const { data: profiles } = ids.length
    ? await supabase.from('profiles').select('id, email, full_name, avatar_url').in('id', ids)
    : { data: [] as { id: string; email: string | null; full_name: string | null; avatar_url: string | null }[] };
  const prof = new Map((profiles || []).map((p) => [p.id, p]));
  const wsRole = new Map((wsMembers || []).map((m) => [m.user_id, m.role as Role]));
  const pRole = new Map((projMembers || []).map((m) => [m.user_id, m.role as string]));

  const members = ids.map((uid) => {
    const w = wsRole.get(uid) || null;
    const p = pRole.get(uid) || null;
    let effective: string | null;
    let source: 'workspace' | 'project' | 'creator' | 'private';
    if (w === 'owner' || w === 'admin') { effective = w; source = 'workspace'; }
    else if (p) { effective = p === 'none' ? null : p; source = 'project'; }
    else if (project.owner_id === uid) { effective = 'admin'; source = 'creator'; }
    else if (project.visibility === 'private') { effective = null; source = 'private'; }
    else { effective = w; source = 'workspace'; }
    const pr = prof.get(uid);
    return {
      userId: uid,
      name: pr?.full_name || pr?.email?.split('@')[0] || 'Member',
      email: pr?.email || '',
      avatarUrl: pr?.avatar_url || null,
      workspaceRole: w,
      projectRole: p,
      effectiveRole: effective,
      source,
      isMe: uid === s.user.id,
      isCreator: project.owner_id === uid,
      locked: w === 'owner' || w === 'admin', // always full access
    };
  });

  let invites: unknown[] = [];
  if (s.canManage) {
    const { data: inv } = await supabase
      .from('workspace_invites')
      .select('id, email, role, token, expires_at')
      .eq('project_id', project.id)
      .is('accepted_at', null)
      .order('created_at', { ascending: false });
    const origin = appOrigin(req.nextUrl.origin);
    invites = (inv || []).map((i) => ({ id: i.id, email: i.email, role: i.role, expiresAt: i.expires_at, expired: new Date(i.expires_at) < new Date(), link: `${origin}/invite/${i.token}` }));
  }

  return NextResponse.json({
    project: { id: project.id, name: project.name, visibility: project.visibility, workspaceName: project.workspaces?.name || '' },
    myRole: s.myRole,
    canManage: s.canManage,
    members,
    invites,
  });
}

export async function PATCH(req: NextRequest, ctx: Ctx) {
  const s = await setup(ctx);
  if ('error' in s) return s.error;
  if (!s.canManage) return NextResponse.json({ error: 'Only project admins can change access.' }, { status: 403 });
  const body = await req.json().catch(() => null);

  const vis = z.object({ visibility: z.enum(['workspace', 'private']) }).safeParse(body);
  if (vis.success) {
    const { error } = await s.supabase.from('projects').update({ visibility: vis.data.visibility }).eq('id', s.project.id);
    if (error) return NextResponse.json({ error: error.message }, { status: 403 });
    return NextResponse.json({ ok: true });
  }

  const mem = z.object({ userId: z.guid(), role: z.enum(['admin', 'editor', 'viewer', 'none', 'default']) }).safeParse(body);
  if (!mem.success) return NextResponse.json({ error: 'Send { visibility } or { userId, role }' }, { status: 400 });
  const { userId, role } = mem.data;
  if (role === 'default') {
    const { error } = await s.supabase.from('project_members').delete().eq('project_id', s.project.id).eq('user_id', userId);
    if (error) return NextResponse.json({ error: error.message }, { status: 403 });
    return NextResponse.json({ ok: true });
  }
  const { error } = await s.supabase
    .from('project_members')
    .upsert({ project_id: s.project.id, user_id: userId, role, added_by: s.user.id }, { onConflict: 'project_id,user_id' });
  if (error) return NextResponse.json({ error: error.message }, { status: 403 });
  return NextResponse.json({ ok: true });
}

export async function POST(req: NextRequest, ctx: Ctx) {
  const s = await setup(ctx);
  if ('error' in s) return s.error;
  if (!s.canManage) return NextResponse.json({ error: 'Only project admins can invite people.' }, { status: 403 });

  const parsed = z
    .object({ email: z.email('Enter a valid email address').transform((e) => e.trim().toLowerCase()), role: z.enum(['admin', 'editor', 'viewer']) })
    .safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 });
  const { email, role } = parsed.data;

  await s.supabase.from('workspace_invites').delete().eq('project_id', s.project.id).eq('email', email).is('accepted_at', null);
  const { data, error } = await s.supabase
    .from('workspace_invites')
    .insert({ workspace_id: s.project.workspace_id, project_id: s.project.id, email, role, invited_by: s.user.id })
    .select('token')
    .single();
  if (error || !data) return NextResponse.json({ error: `Could not create the invite: ${error?.message}` }, { status: 403 });
  return NextResponse.json({ link: `${appOrigin(req.nextUrl.origin)}/invite/${data.token}` });
}

export async function DELETE(req: NextRequest, ctx: Ctx) {
  const s = await setup(ctx);
  if ('error' in s) return s.error;
  if (!s.canManage) return NextResponse.json({ error: 'Only project admins can revoke invites.' }, { status: 403 });
  const inviteId = req.nextUrl.searchParams.get('inviteId') || '';
  if (!z.guid().safeParse(inviteId).success) return NextResponse.json({ error: 'Invalid invite id' }, { status: 400 });
  const { data, error } = await s.supabase.from('workspace_invites').delete().eq('id', inviteId).eq('project_id', s.project.id).select('id');
  if (error) return NextResponse.json({ error: error.message }, { status: 403 });
  if (!data?.length) return NextResponse.json({ error: 'Invite not found' }, { status: 404 });
  return NextResponse.json({ ok: true });
}

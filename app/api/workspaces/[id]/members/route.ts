import { NextRequest, NextResponse } from 'next/server';
import { appOrigin, isManager, workspaceContext } from '@/lib/server/workspaces';

// [BACKEND] GET /api/workspaces/:id/members
// Members with name and email, plus open invites (owner/admin only).

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: NextRequest, ctx: Ctx) {
  const { id } = await ctx.params;
  const w = await workspaceContext(id);
  if ('error' in w) return w.error;

  const { data: rows, error } = await w.supabase
    .from('workspace_members')
    .select('user_id, role, joined_at')
    .eq('workspace_id', id)
    .order('joined_at', { ascending: true });
  if (error) return NextResponse.json({ error: `Could not load members: ${error.message}` }, { status: 500 });

  const ids = (rows || []).map((r) => r.user_id);
  const { data: profiles } = ids.length
    ? await w.supabase.from('profiles').select('id, email, full_name, avatar_url').in('id', ids)
    : { data: [] as { id: string; email: string | null; full_name: string | null; avatar_url: string | null }[] };
  const byId = new Map((profiles || []).map((p) => [p.id, p]));

  const members = (rows || []).map((r) => {
    const p = byId.get(r.user_id);
    return {
      userId: r.user_id,
      role: r.role,
      joinedAt: r.joined_at,
      email: p?.email || '',
      name: p?.full_name || p?.email?.split('@')[0] || 'Member',
      avatarUrl: p?.avatar_url || null,
      isMe: r.user_id === w.user.id,
    };
  });

  let invites: unknown[] = [];
  if (isManager(w.role)) {
    const { data: inv } = await w.supabase
      .from('workspace_invites')
      .select('id, email, role, token, created_at, expires_at')
      .eq('workspace_id', id)
      .is('accepted_at', null)
      .order('created_at', { ascending: false });
    const origin = appOrigin(req.nextUrl.origin);
    invites = (inv || []).map((i) => ({
      id: i.id,
      email: i.email,
      role: i.role,
      createdAt: i.created_at,
      expiresAt: i.expires_at,
      expired: new Date(i.expires_at) < new Date(),
      link: `${origin}/invite/${i.token}`,
    }));
  }

  return NextResponse.json({ myRole: w.role, members, invites });
}

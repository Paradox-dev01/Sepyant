import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { forbidden, INVITABLE_ROLES, isManager, workspaceContext } from '@/lib/server/workspaces';

// [BACKEND] PATCH  /api/workspaces/:id/members/:userId {role}  change role (owner/admin)
//           DELETE /api/workspaces/:id/members/:userId         remove (owner/admin) or leave (yourself)
// The owner can't be changed or removed (also enforced by the database).

type Ctx = { params: Promise<{ id: string; userId: string }> };

async function target(w: { supabase: any }, workspaceId: string, userId: string) {
  if (!z.guid().safeParse(userId).success) return null;
  const { data } = await w.supabase.from('workspace_members').select('role').eq('workspace_id', workspaceId).eq('user_id', userId).maybeSingle();
  return data as { role: string } | null;
}

export async function PATCH(req: NextRequest, ctx: Ctx) {
  const { id, userId } = await ctx.params;
  const w = await workspaceContext(id);
  if ('error' in w) return w.error;
  if (!isManager(w.role)) return forbidden();

  const parsed = z.object({ role: z.enum(INVITABLE_ROLES) }).safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Role must be admin, editor or viewer' }, { status: 400 });
  const t = await target(w, id, userId);
  if (!t) return NextResponse.json({ error: 'Member not found' }, { status: 404 });
  if (t.role === 'owner') return NextResponse.json({ error: "The owner's role can't be changed." }, { status: 400 });

  const { error } = await w.supabase.from('workspace_members').update({ role: parsed.data.role }).eq('workspace_id', id).eq('user_id', userId);
  if (error) return NextResponse.json({ error: error.message }, { status: 403 });
  return NextResponse.json({ ok: true });
}

export async function DELETE(_req: NextRequest, ctx: Ctx) {
  const { id, userId } = await ctx.params;
  const w = await workspaceContext(id);
  if ('error' in w) return w.error;
  const self = userId === w.user.id;
  if (!self && !isManager(w.role)) return forbidden();

  const t = await target(w, id, userId);
  if (!t) return NextResponse.json({ error: 'Member not found' }, { status: 404 });
  if (t.role === 'owner') return NextResponse.json({ error: "The owner can't leave or be removed." }, { status: 400 });

  const { error } = await w.supabase.from('workspace_members').delete().eq('workspace_id', id).eq('user_id', userId);
  if (error) return NextResponse.json({ error: error.message }, { status: 403 });
  return NextResponse.json({ ok: true });
}

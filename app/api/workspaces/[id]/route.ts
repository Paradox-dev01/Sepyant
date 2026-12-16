import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { forbidden, isManager, workspaceContext } from '@/lib/server/workspaces';

// [BACKEND] PATCH /api/workspaces/:id {name}  rename (owner/admin)
//           DELETE /api/workspaces/:id        delete a team workspace (owner)

type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(req: NextRequest, ctx: Ctx) {
  const { id } = await ctx.params;
  const w = await workspaceContext(id);
  if ('error' in w) return w.error;
  if (!isManager(w.role)) return forbidden();

  const parsed = z.object({ name: z.string().trim().min(1, 'Name is required').max(100) }).safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 });
  const { error } = await w.supabase.from('workspaces').update({ name: parsed.data.name }).eq('id', id);
  if (error) return NextResponse.json({ error: error.message }, { status: 403 });
  return NextResponse.json({ ok: true });
}

export async function DELETE(_req: NextRequest, ctx: Ctx) {
  const { id } = await ctx.params;
  const w = await workspaceContext(id);
  if ('error' in w) return w.error;
  if (w.role !== 'owner') return forbidden('Only the workspace owner can delete it.');

  const { data: ws } = await w.supabase.from('workspaces').select('is_personal').eq('id', id).single();
  if (ws?.is_personal) return NextResponse.json({ error: 'Your personal workspace cannot be deleted.' }, { status: 400 });
  const { count } = await w.supabase.from('projects').select('id', { count: 'exact', head: true }).eq('workspace_id', id);
  if (count && count > 0) {
    return NextResponse.json({ error: `Move or delete the workspace's ${count} project(s) first.` }, { status: 409 });
  }
  const { error } = await w.supabase.from('workspaces').delete().eq('id', id);
  if (error) return NextResponse.json({ error: error.message }, { status: 403 });
  return NextResponse.json({ ok: true });
}

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { forbidden, workspaceContext } from '@/lib/server/workspaces';

// [BACKEND] POST /api/workspaces/:id/transfer {userId}
// The owner hands the team workspace to another member and becomes admin.
// The database function re-checks every rule (owner only, member only,
// never a personal workspace).

type Ctx = { params: Promise<{ id: string }> };

export async function POST(req: NextRequest, ctx: Ctx) {
  const { id } = await ctx.params;
  const w = await workspaceContext(id);
  if ('error' in w) return w.error;
  if (w.role !== 'owner') return forbidden('Only the workspace owner can transfer it.');

  const parsed = z.object({ userId: z.guid('Invalid user id') }).safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 });

  const { error } = await w.supabase.rpc('transfer_workspace_ownership', { p_workspace_id: id, p_new_owner: parsed.data.userId });
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json({ ok: true });
}

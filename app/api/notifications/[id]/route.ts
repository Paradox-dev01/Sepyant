import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';

// [BACKEND] PATCH /api/notifications/:id  (mark read/unread)
//           DELETE /api/notifications/:id
// RLS limits both to the signed-in user's own notifications.

type Ctx = { params: Promise<{ id: string }> };

async function setup(ctx: Ctx) {
  const { id } = await ctx.params;
  if (!z.guid().safeParse(id).success) return { error: NextResponse.json({ error: 'Invalid id' }, { status: 400 }) };
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: NextResponse.json({ error: 'Not authenticated' }, { status: 401 }) };
  return { id, supabase };
}

export async function PATCH(req: NextRequest, ctx: Ctx) {
  const s = await setup(ctx);
  if ('error' in s) return s.error;
  const body = await req.json().catch(() => null);
  const parsed = z.object({ read: z.boolean() }).safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: 'read (true/false) is required' }, { status: 400 });

  const { data, error } = await s.supabase.from('notifications').update({ read: parsed.data.read }).eq('id', s.id).select('id');
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!data?.length) return NextResponse.json({ error: 'Notification not found' }, { status: 404 });
  return NextResponse.json({ ok: true });
}

export async function DELETE(_req: NextRequest, ctx: Ctx) {
  const s = await setup(ctx);
  if ('error' in s) return s.error;
  const { data, error } = await s.supabase.from('notifications').delete().eq('id', s.id).select('id');
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!data?.length) return NextResponse.json({ error: 'Notification not found' }, { status: 404 });
  return NextResponse.json({ ok: true });
}

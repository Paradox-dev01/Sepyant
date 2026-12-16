import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { ConversationInput, toProjectId, toRow } from '@/lib/server/conversations';

// ============================================================================
// [BACKEND] One saved chat.
//   PATCH  /api/conversations/:id   update (messages, title, pin, archive, lock, move)
//   DELETE /api/conversations/:id   delete
// RLS limits both to the signed-in user's own chats.
// ============================================================================

type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(req: NextRequest, ctx: Ctx) {
  const { id } = await ctx.params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });

  const parsed = ConversationInput.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues.map((i) => i.message).join('; ') }, { status: 400 });
  }
  const project = toProjectId(parsed.data.projectId);
  if (!project.ok) return NextResponse.json({ error: 'Unknown project for this chat' }, { status: 400 });

  const { data, error } = await supabase
    .from('ai_conversations')
    .update({ project_id: project.value, ...toRow(parsed.data) })
    .eq('user_id', user.id)
    .eq('client_id', id)
    .select('id');
  if (error) return NextResponse.json({ error: `Could not update the chat: ${error.message}` }, { status: 403 });
  if (!data?.length) return NextResponse.json({ error: 'Chat not found' }, { status: 404 });
  return NextResponse.json({ ok: true });
}

export async function DELETE(_req: NextRequest, ctx: Ctx) {
  const { id } = await ctx.params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });

  const { data, error } = await supabase.from('ai_conversations').delete().eq('user_id', user.id).eq('client_id', id).select('id');
  if (error) return NextResponse.json({ error: `Could not delete the chat: ${error.message}` }, { status: 403 });
  if (!data?.length) return NextResponse.json({ error: 'Chat not found' }, { status: 404 });
  return NextResponse.json({ ok: true });
}

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { ConversationInput, rowToConversation, toProjectId, toRow } from '@/lib/server/conversations';

// ============================================================================
// [BACKEND] Saved chat history for the signed-in user.
//   GET  /api/conversations   all of the user's conversations (newest first)
//   POST /api/conversations   save a new conversation
// RLS: a user only ever sees and changes their own chats.
// ============================================================================

export async function GET() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });

  const [{ data: rows, error }, { data: projects }] = await Promise.all([
    supabase
      .from('ai_conversations')
      .select('client_id, project_id, title, data, messages_json, created_at, updated_at')
      .order('updated_at', { ascending: false })
      .limit(500),
    supabase.from('projects').select('id, name'),
  ]);
  if (error) return NextResponse.json({ error: `Could not load chats: ${error.message}` }, { status: 500 });

  const names = new Map((projects || []).map((p) => [p.id, p.name]));
  return NextResponse.json({ conversations: (rows || []).map((r) => rowToConversation(r, names)) });
}

export async function POST(req: NextRequest) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });

  const parsed = ConversationInput.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues.map((i) => i.message).join('; ') }, { status: 400 });
  }
  const c = parsed.data;
  const project = toProjectId(c.projectId);
  if (!project.ok) return NextResponse.json({ error: 'Unknown project for this chat' }, { status: 400 });

  const { error } = await supabase.from('ai_conversations').insert({
    user_id: user.id,
    client_id: c.id,
    project_id: project.value,
    ...toRow(c),
  });
  if (error) return NextResponse.json({ error: `Could not save the chat: ${error.message}` }, { status: 403 });
  return NextResponse.json({ ok: true });
}

import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';

// ============================================================================
// [BACKEND] GET /api/account/export — "Download my data"
// One JSON file with everything the signed-in user created or owns:
// profile, workspace memberships, their projects (requirements, test plans,
// scenarios, cases, file names, links), their documents, chats and
// notifications. Runs as the user, so the database rules apply as usual.
// ============================================================================

export const dynamic = 'force-dynamic';

export async function GET() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });

  const [profile, memberships, projects, documents, links, conversations, notifications] = await Promise.all([
    supabase.from('profiles').select('email, full_name, avatar_url, created_at').eq('id', user.id).maybeSingle(),
    supabase.from('workspace_members').select('role, joined_at, workspaces(id, name, is_personal)').eq('user_id', user.id),
    supabase
      .from('projects')
      .select('id, name, description, archived, locked, visibility, created_at, workspace_id, requirements(*), test_plans(*, test_scenarios(*, test_cases(*)))')
      .eq('owner_id', user.id),
    supabase.from('documents').select('*').eq('created_by', user.id),
    supabase.from('project_links').select('*').eq('created_by', user.id),
    supabase.from('ai_conversations').select('*').eq('user_id', user.id),
    supabase.from('notifications').select('*').eq('user_id', user.id),
  ]);

  const failed = [profile, memberships, projects, documents, links, conversations, notifications].find((r) => r.error);
  if (failed?.error) return NextResponse.json({ error: `Could not collect your data: ${failed.error.message}` }, { status: 500 });

  // names of the files stored in each of their projects (the files themselves stay in storage)
  const projectList = projects.data || [];
  const files: Record<string, string[]> = {};
  for (const p of projectList) {
    const { data } = await supabase.storage.from('project-files').list(p.id, { limit: 1000 });
    files[p.id] = (data || []).filter((f) => f.id !== null).map((f) => f.name);
  }

  const payload = {
    exportedAt: new Date().toISOString(),
    account: {
      id: user.id,
      email: user.email,
      createdAt: user.created_at,
      signInMethods: Array.from(new Set((user.identities || []).map((i) => i.provider))),
      profile: profile.data,
    },
    workspaces: memberships.data,
    projects: projectList.map((p) => ({ ...p, fileNames: files[p.id] || [] })),
    documents: documents.data,
    savedLinks: links.data,
    conversations: conversations.data,
    notifications: notifications.data,
  };

  const day = new Date().toISOString().slice(0, 10);
  return new NextResponse(JSON.stringify(payload, null, 2), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="sepyant-my-data-${day}.json"`,
      'Cache-Control': 'no-store',
    },
  });
}

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';

// ============================================================================
// [BACKEND] Workspaces of the signed-in user.
//   GET  /api/workspaces          list (with my role and member count)
//   POST /api/workspaces {name}   create a team workspace (I become owner)
// ============================================================================

export async function GET() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });

  const [{ data: mine, error }, { data: allMembers }] = await Promise.all([
    supabase.from('workspace_members').select('role, workspace_id, workspaces(id, name, is_personal, created_at)').eq('user_id', user.id),
    supabase.from('workspace_members').select('workspace_id'),
  ]);
  if (error) return NextResponse.json({ error: `Could not load workspaces: ${error.message}` }, { status: 500 });

  const counts = new Map<string, number>();
  for (const m of allMembers || []) counts.set(m.workspace_id, (counts.get(m.workspace_id) || 0) + 1);

  const workspaces = (mine || [])
    .map((m: any) => ({
      id: m.workspaces.id,
      name: m.workspaces.name,
      isPersonal: m.workspaces.is_personal,
      role: m.role,
      memberCount: counts.get(m.workspace_id) || 1,
      createdAt: m.workspaces.created_at,
    }))
    .sort((a, b) => (a.isPersonal === b.isPersonal ? String(a.createdAt).localeCompare(String(b.createdAt)) : a.isPersonal ? -1 : 1));

  return NextResponse.json({ workspaces });
}

export async function POST(req: NextRequest) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });

  const parsed = z.object({ name: z.string().trim().min(1, 'Name is required').max(100) }).safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 });

  // Generate the id here: the new row is only readable once the owner
  // membership exists (added by a database trigger right after insert).
  const id = crypto.randomUUID();
  const { error } = await supabase.from('workspaces').insert({ id, name: parsed.data.name, created_by: user.id, is_personal: false });
  if (error) return NextResponse.json({ error: `Could not create the workspace: ${error.message}` }, { status: 403 });
  return NextResponse.json({ id });
}

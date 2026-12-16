import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getProjectRoles } from '@/lib/server/project-role';

// [BACKEND] GET /api/projects/roles
// My role and workspace for every project I can see (used to show/hide
// buttons and to show which workspace a project belongs to), plus the
// workspaces I could move a project into (where I'm owner or admin).
export async function GET() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });

  const [roles, { data: manageable }] = await Promise.all([
    getProjectRoles(supabase, user.id),
    supabase.from('workspace_members').select('role, workspaces(id, name, is_personal)').eq('user_id', user.id).in('role', ['owner', 'admin']),
  ]);
  return NextResponse.json({
    items: [...roles.values()].map((r) => ({ id: r.projectId, ...r })),
    moveTargets: (manageable || []).map((m: any) => ({ id: m.workspaces.id, name: m.workspaces.name, isPersonal: !!m.workspaces.is_personal })),
  });
}

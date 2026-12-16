// ============================================================================
// [BACKEND] The signed-in user's role in projects, computed with the same
// rules as the database (private.project_role):
//   1. workspace owner/admin -> that role, always
//   2. per-project entry (project_members) -> that role ('none' = no access)
//   3. project creator -> admin
//   4. private project -> no access
//   5. otherwise -> the workspace role
// Used to show/hide buttons and to check rights before admin-level work
// (e.g. deleting storage files). The database still enforces everything.
// ============================================================================

import type { createClient } from '@/lib/supabase/server';

type Supa = Awaited<ReturnType<typeof createClient>>;
export type ProjectRole = 'owner' | 'admin' | 'editor' | 'viewer';
export type ProjectAccessInfo = {
  projectId: string;
  role: ProjectRole | null;
  workspaceId: string;
  workspaceName: string;
  isPersonalWorkspace: boolean;
  visibility: 'workspace' | 'private';
};

export const canEditRole = (r: ProjectRole | null) => r === 'owner' || r === 'admin' || r === 'editor';
export const canManageRole = (r: ProjectRole | null) => r === 'owner' || r === 'admin';

export async function getProjectRoles(supabase: Supa, userId: string, projectIds?: string[]): Promise<Map<string, ProjectAccessInfo>> {
  let q = supabase.from('projects').select('id, owner_id, workspace_id, visibility, workspaces(name, is_personal)');
  if (projectIds) q = q.in('id', projectIds);
  const [{ data: projects }, { data: wm }, { data: pm }] = await Promise.all([
    q,
    supabase.from('workspace_members').select('workspace_id, role').eq('user_id', userId),
    supabase.from('project_members').select('project_id, role').eq('user_id', userId),
  ]);
  const wsRole = new Map((wm || []).map((m) => [m.workspace_id, m.role as ProjectRole]));
  const pRole = new Map((pm || []).map((m) => [m.project_id, m.role as string]));

  const out = new Map<string, ProjectAccessInfo>();
  for (const p of (projects || []) as any[]) {
    const w = wsRole.get(p.workspace_id) || null;
    const pr = pRole.get(p.id) || null;
    let role: ProjectRole | null;
    if (w === 'owner' || w === 'admin') role = w;
    else if (pr) role = pr === 'none' ? null : (pr as ProjectRole);
    else if (p.owner_id === userId) role = 'admin';
    else if (p.visibility === 'private') role = null;
    else role = w;
    out.set(p.id, {
      projectId: p.id,
      role,
      workspaceId: p.workspace_id,
      workspaceName: p.workspaces?.name || '',
      isPersonalWorkspace: !!p.workspaces?.is_personal,
      visibility: p.visibility,
    });
  }
  return out;
}

export async function getProjectRole(supabase: Supa, userId: string, projectId: string) {
  return (await getProjectRoles(supabase, userId, [projectId])).get(projectId) || null;
}

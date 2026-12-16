'use client';

// ============================================================================
// [ROLES] The signed-in user's role + workspace for every visible project,
// loaded once from /api/projects/roles and shared by every component on the
// page (project menus, sidebar, workspace). In dev-bypass mode everything is
// allowed (there are no real roles).
// ============================================================================

import { useEffect, useSyncExternalStore } from 'react';
import { DEV_BYPASS } from '@/lib/dev-bypass';

export type ProjectRole = 'owner' | 'admin' | 'editor' | 'viewer';
export type RoleInfo = { id: string; role: ProjectRole | null; workspaceId: string; workspaceName: string; isPersonalWorkspace: boolean; visibility: 'workspace' | 'private' };
export type MoveTarget = { id: string; name: string; isPersonal: boolean };
type State = { loaded: boolean; byId: Map<string, RoleInfo>; moveTargets: MoveTarget[] };

let state: State = { loaded: false, byId: new Map(), moveTargets: [] };
const EMPTY: State = state;
const listeners = new Set<() => void>();
let loading: Promise<void> | null = null;
let lastLoad = 0;

export function reloadProjectRoles(): Promise<void> {
  if (DEV_BYPASS) return Promise.resolve();
  if (loading) return loading;
  loading = (async () => {
    try {
      const res = await fetch('/api/projects/roles', { cache: 'no-store' });
      if (!res.ok) return;
      const d = await res.json();
      state = { loaded: true, byId: new Map((d.items || []).map((i: RoleInfo) => [i.id, i])), moveTargets: d.moveTargets || [] };
      lastLoad = Date.now();
      listeners.forEach((l) => l());
    } catch {
      // keep the previous state
    } finally {
      loading = null;
    }
  })();
  return loading;
}

export function useProjectRoles(): State {
  const s = useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => state,
    () => EMPTY
  );
  useEffect(() => {
    if (!DEV_BYPASS && (!state.loaded || Date.now() - lastLoad > 5000)) void reloadProjectRoles();
  }, []);
  return s;
}

/** What the user may do in one project. Unknown (still loading) = nothing. */
export function permissionsFor(s: State, projectId: string) {
  if (DEV_BYPASS) return { role: 'owner' as ProjectRole, canEdit: true, canManage: true, info: null as RoleInfo | null };
  const info = s.byId.get(projectId) || null;
  const role = info?.role || null;
  return {
    role,
    canEdit: role === 'owner' || role === 'admin' || role === 'editor',
    canManage: role === 'owner' || role === 'admin',
    info,
  };
}

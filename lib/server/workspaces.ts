// ============================================================================
// [BACKEND] Shared helpers for the workspace / team API routes.
// All routes run as the signed-in user, so the database rules (RLS) decide
// what each role may do; these helpers only add clear error messages.
// ============================================================================

import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';

export const ROLES = ['owner', 'admin', 'editor', 'viewer'] as const;
export const INVITABLE_ROLES = ['admin', 'editor', 'viewer'] as const;
export type WorkspaceRole = (typeof ROLES)[number];

/** Signed-in user + their role in the workspace (null if not a member). */
export async function workspaceContext(workspaceId: string) {
  if (!z.guid().safeParse(workspaceId).success) {
    return { error: NextResponse.json({ error: 'Invalid workspace id' }, { status: 400 }) } as const;
  }
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: NextResponse.json({ error: 'Not authenticated' }, { status: 401 }) } as const;

  const { data: me } = await supabase
    .from('workspace_members')
    .select('role')
    .eq('workspace_id', workspaceId)
    .eq('user_id', user.id)
    .maybeSingle();
  if (!me) return { error: NextResponse.json({ error: 'Workspace not found' }, { status: 404 }) } as const;
  return { supabase, user, role: me.role as WorkspaceRole } as const;
}

export const isManager = (role: WorkspaceRole) => role === 'owner' || role === 'admin';

export function forbidden(message = 'Only the workspace owner or an admin can do this.') {
  return NextResponse.json({ error: message }, { status: 403 });
}

export function appOrigin(reqOrigin: string) {
  return process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, '') || reqOrigin;
}

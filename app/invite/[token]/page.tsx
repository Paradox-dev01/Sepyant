import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { DEV_BYPASS } from '@/lib/dev-bypass';
import AcceptInvite from './accept-invite';

// ============================================================================
// [BACKEND] Invite link page: /invite/<token>
// Shows which workspace the invite is for and lets the signed-in user accept
// it. Only works for the email address the invite was sent to.
// ============================================================================

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (DEV_BYPASS) redirect('/team');

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return <AcceptInvite token={token} state={{ kind: 'signin' }} />;
  }

  const { data, error } = await supabase.rpc('get_workspace_invite', { p_token: token });
  const inv = Array.isArray(data) ? data[0] : null;
  if (error || !inv) return <AcceptInvite token={token} state={{ kind: 'invalid' }} />;
  if (inv.accepted) return <AcceptInvite token={token} state={{ kind: 'used', workspace: inv.workspace_name }} />;
  if (new Date(inv.expires_at) < new Date()) return <AcceptInvite token={token} state={{ kind: 'expired', workspace: inv.workspace_name }} />;
  if (!inv.email_matches) {
    return <AcceptInvite token={token} state={{ kind: 'wrong-email', workspace: inv.workspace_name, signedInAs: user.email || '' }} />;
  }
  return (
    <AcceptInvite
      token={token}
      state={{ kind: 'ready', workspace: inv.workspace_name, project: inv.project_name || null, projectId: inv.project_id || null, role: inv.role, invitedBy: inv.invited_by_email || 'A teammate' }}
    />
  );
}

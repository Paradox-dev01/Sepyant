'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Users } from 'lucide-react';
import { C } from '@/lib/theme';
import { Button } from '@/components/shell/bits';

type State =
  | { kind: 'signin' }
  | { kind: 'invalid' }
  | { kind: 'used'; workspace: string }
  | { kind: 'expired'; workspace: string }
  | { kind: 'wrong-email'; workspace: string; signedInAs: string }
  | { kind: 'ready'; workspace: string; project: string | null; projectId: string | null; role: string; invitedBy: string };

export default function AcceptInvite({ token, state }: { token: string; state: State }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function accept() {
    setBusy(true);
    setError('');
    try {
      const res = await fetch(`/api/invites/${token}`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || 'Could not accept the invite.');
        setBusy(false);
        return;
      }
      router.push(state.kind === 'ready' && state.projectId ? `/projects/${state.projectId}` : '/team');
      router.refresh();
    } catch {
      setError('Network error');
      setBusy(false);
    }
  }

  let title = '';
  let body: React.ReactNode = null;
  let action: React.ReactNode = null;
  switch (state.kind) {
    case 'signin':
      title = 'Sign in to accept this invite';
      body = 'Sign in (or sign up) with the email address the invite was sent to. You will come straight back here to accept it.';
      action = <Button variant="primary" onClick={() => router.push(`/login?next=${encodeURIComponent(`/invite/${token}`)}`)}>Sign in</Button>;
      break;
    case 'invalid':
      title = 'Invite not found';
      body = 'This link is not valid. It may have been revoked. Ask the person who invited you for a new one.';
      break;
    case 'used':
      title = 'Invite already used';
      body = <>This invite to <b>{state.workspace}</b> has already been accepted.</>;
      action = <Button variant="primary" onClick={() => router.push('/team')}>Go to Team</Button>;
      break;
    case 'expired':
      title = 'Invite expired';
      body = <>This invite to <b>{state.workspace}</b> has expired. Ask for a new one.</>;
      break;
    case 'wrong-email':
      title = 'This invite is for a different email';
      body = (
        <>
          You are signed in as <b>{state.signedInAs}</b>, but this invite to <b>{state.workspace}</b> was sent to another address. Sign out and
          sign in with the invited email.
        </>
      );
      break;
    case 'ready':
      title = state.project ? `Join the project ${state.project}` : `Join ${state.workspace}`;
      body = state.project ? (
        <>
          <b>{state.invitedBy}</b> invited you to the project <b>{state.project}</b> (in <b>{state.workspace}</b>) as <b>{state.role}</b>. You
          will see only this project, not the rest of the workspace.
        </>
      ) : (
        <>
          <b>{state.invitedBy}</b> invited you to the workspace <b>{state.workspace}</b> as <b>{state.role}</b>. You will see its projects in
          your sidebar.
        </>
      );
      action = <Button variant="primary" onClick={() => void accept()} disabled={busy}>{busy ? 'Joining…' : 'Accept invite'}</Button>;
      break;
  }

  return (
    <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: C.bg, padding: 24 }}>
      <div style={{ maxWidth: 440, width: '100%', border: `1px solid ${C.border}`, borderRadius: 12, background: C.surface, padding: 28, display: 'flex', flexDirection: 'column', gap: 14 }}>
        <Users size={26} color={C.accent} />
        <div style={{ fontSize: 18, fontWeight: 600, color: C.fg }}>{title}</div>
        <div style={{ fontSize: 13.5, color: C.fgDim, lineHeight: 1.6 }}>{body}</div>
        {error && <div style={{ fontSize: 12.5, color: C.danger }}>{error}</div>}
        {action && <div>{action}</div>}
      </div>
    </div>
  );
}

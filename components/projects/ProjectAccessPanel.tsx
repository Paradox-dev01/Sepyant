'use client';

// ============================================================================
// [BACKEND] "Members & access" for one project (centre panel of the project
// workspace). Shows who can open this project and with which role, and lets
// project admins:
//   - make the project Shared (everyone in the workspace) or Private
//   - give a workspace member a different role for this project, or
//     "No access" to hide it from them
//   - invite someone to THIS project only (they don't join the workspace)
// Workspace owner/admins always have full access and can't be changed here.
// ============================================================================

import { useCallback, useEffect, useState } from 'react';
import { Copy, Lock, Trash2, UserPlus, Users } from 'lucide-react';
import { C, alpha } from '@/lib/theme';
import { Avatar, Button, Field, Modal, Select, inputStyle } from '@/components/shell/bits';
import { toast } from '@/components/shell/Toast';
import { copyText } from '@/lib/mock-store';

type Member = {
  userId: string;
  name: string;
  email: string;
  avatarUrl?: string | null;
  workspaceRole: string | null;
  projectRole: string | null;
  effectiveRole: string | null;
  source: 'workspace' | 'project' | 'creator' | 'private';
  isMe: boolean;
  isCreator: boolean;
  locked: boolean;
};
type Invite = { id: string; email: string; role: string; expiresAt: string; expired: boolean; link: string };
type Access = {
  project: { id: string; name: string; visibility: 'workspace' | 'private'; workspaceName: string };
  myRole: string | null;
  canManage: boolean;
  members: Member[];
  invites: Invite[];
};

const LABEL: Record<string, string> = { owner: 'Owner', admin: 'Admin', editor: 'Editor', viewer: 'Viewer' };
const cap = (r: string | null) => (r ? LABEL[r] || r : 'No access');

export default function ProjectAccessPanel({ projectId }: { projectId: string }) {
  const [data, setData] = useState<Access | null>(null);
  const [error, setError] = useState('');
  const [inviteOpen, setInviteOpen] = useState(false);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('viewer');
  const [inviteError, setInviteError] = useState('');
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/projects/${projectId}/access`, { cache: 'no-store' });
      const d = await res.json();
      if (!res.ok) return setError(d.error || 'Could not load access');
      setData(d);
      setError('');
    } catch {
      setError('Network error');
    }
  }, [projectId]);
  useEffect(() => {
    void load();
  }, [load]);

  async function patch(body: unknown, done: string) {
    const res = await fetch(`/api/projects/${projectId}/access`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) return toast(d.error || 'Could not save', 'error');
    toast(done, 'success');
    void load();
  }

  async function invite() {
    if (busy) return;
    setBusy(true);
    setInviteError('');
    const res = await fetch(`/api/projects/${projectId}/access`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, role }) });
    const d = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return setInviteError(d.error || 'Could not create the invite');
    setLink(d.link);
    void load();
  }

  async function revoke(i: Invite) {
    const res = await fetch(`/api/projects/${projectId}/access?inviteId=${i.id}`, { method: 'DELETE' });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) return toast(d.error || 'Could not revoke', 'error');
    toast(`Invite for ${i.email} revoked`, 'info');
    void load();
  }

  if (error) return <div style={{ padding: 28, fontSize: 13, color: C.danger }}>{error}</div>;
  if (!data) return <div style={{ padding: 28, fontSize: 13, color: C.fgMuted }}>Loading…</div>;

  const { project, canManage } = data;
  const card: React.CSSProperties = { border: `1px solid ${C.border}`, borderRadius: 10, background: C.surface, padding: 16 };
  const inWorkspace = data.members.filter((m) => m.workspaceRole);
  const projectOnly = data.members.filter((m) => !m.workspaceRole);

  function roleControl(m: Member) {
    if (!canManage || m.locked || m.isMe) {
      return (
        <span style={{ fontSize: 11.5, fontWeight: 600, color: m.effectiveRole ? C.fgDim : C.danger }} title={m.locked ? 'Workspace owners and admins always have full access' : undefined}>
          {m.locked && <Lock size={10} style={{ marginRight: 4 }} />}
          {cap(m.effectiveRole)}
        </span>
      );
    }
    const options = [
      ...(m.workspaceRole ? [{ value: 'default', label: project.visibility === 'private' ? 'No access (private)' : `Workspace role (${cap(m.workspaceRole)})` }] : []),
      { value: 'admin', label: 'Admin' },
      { value: 'editor', label: 'Editor' },
      { value: 'viewer', label: 'Viewer' },
      ...(m.workspaceRole ? [{ value: 'none', label: 'No access' }] : []),
    ];
    const value = m.projectRole || 'default';
    return (
      <Select
        ariaLabel={`Access of ${m.name}`}
        value={value}
        width={190}
        onChange={(v) => void patch({ userId: m.userId, role: v }, `${m.name}: ${v === 'default' ? 'back to workspace role' : v === 'none' ? 'no access' : cap(v)}`)}
        options={options}
      />
    );
  }

  function row(m: Member) {
    return (
      <div key={m.userId} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '9px 0', borderTop: `1px solid ${C.border}`, opacity: m.effectiveRole ? 1 : 0.6 }}>
        <Avatar name={m.name} size={28} src={m.avatarUrl} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 13, color: C.fg }}>
            {m.name} {m.isMe && <span style={{ fontSize: 11, color: C.fgMuted }}>(you)</span>}
            {m.isCreator && <span style={{ fontSize: 11, color: C.fgMuted }}> · created this project</span>}
          </div>
          <div style={{ fontSize: 11.5, color: C.fgMuted }}>
            {m.email}
            {m.workspaceRole ? ` · ${cap(m.workspaceRole)} in workspace` : ' · this project only'}
          </div>
        </div>
        {roleControl(m)}
        {canManage && !m.workspaceRole && !m.isMe && (
          <Button small variant="ghost" title="Remove from this project" onClick={() => void patch({ userId: m.userId, role: 'default' }, `${m.name} removed from the project`)}>
            <Trash2 size={12} />
          </Button>
        )}
      </div>
    );
  }

  return (
    <div style={{ flex: 1, overflowY: 'auto', padding: '20px 28px', display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div>
        <div style={{ fontSize: 15, fontWeight: 600, color: C.fg }}>Members & access</div>
        <div style={{ fontSize: 12, color: C.fgMuted, marginTop: 4 }}>
          Workspace: <b>{project.workspaceName}</b> · your role here: <b>{cap(data.myRole)}</b>
        </div>
      </div>

      <section style={card}>
        <div style={{ fontSize: 13.5, fontWeight: 600, color: C.fg, marginBottom: 8 }}>Who can open this project</div>
        {(['workspace', 'private'] as const).map((v) => (
          <label key={v} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', padding: '6px 0', cursor: canManage ? 'pointer' : 'default', fontSize: 12.5, color: C.fgDim }}>
            <input
              type="radio"
              name="visibility"
              checked={project.visibility === v}
              disabled={!canManage}
              onChange={() => void patch({ visibility: v }, v === 'private' ? 'Project is now private' : 'Project is now shared with the workspace')}
            />
            <span>
              <b style={{ color: C.fg }}>{v === 'workspace' ? `Shared with ${project.workspaceName}` : 'Private'}</b>
              <br />
              {v === 'workspace'
                ? 'Everyone in the workspace can open it with their workspace role, unless you set something else for them below.'
                : 'Only the people you give access below, the creator, and the workspace owner and admins can open it.'}
            </span>
          </label>
        ))}
      </section>

      <section style={card}>
        <div style={{ display: 'flex', alignItems: 'center', marginBottom: 6 }}>
          <Users size={14} color={C.fgMuted} />
          <span style={{ fontSize: 13.5, fontWeight: 600, color: C.fg, flex: 1, marginLeft: 8 }}>Workspace members</span>
        </div>
        <div style={{ fontSize: 11.5, color: C.fgMuted, marginBottom: 4 }}>
          Change a member's role for this project only, or choose <b>No access</b> to hide it from them.
        </div>
        {inWorkspace.map(row)}
      </section>

      <section style={card}>
        <div style={{ display: 'flex', alignItems: 'center', marginBottom: 6 }}>
          <span style={{ fontSize: 13.5, fontWeight: 600, color: C.fg, flex: 1 }}>People invited to this project only</span>
          {canManage && (
            <Button variant="primary" small onClick={() => { setInviteOpen(true); setLink(''); setEmail(''); setInviteError(''); }}>
              <UserPlus size={12} /> Invite to project
            </Button>
          )}
        </div>
        <div style={{ fontSize: 11.5, color: C.fgMuted, marginBottom: 4 }}>They can open only this project, not the rest of the workspace.</div>
        {projectOnly.length === 0 ? <div style={{ fontSize: 12, color: C.fgMuted, padding: '6px 0' }}>Nobody yet.</div> : projectOnly.map(row)}
        {canManage && data.invites.length > 0 && (
          <div style={{ marginTop: 10 }}>
            <div style={{ fontSize: 12, fontWeight: 600, color: C.fgDim, marginBottom: 4 }}>Pending invites</div>
            {data.invites.map((i) => (
              <div key={i.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '7px 0', borderTop: `1px solid ${C.border}` }}>
                <div style={{ flex: 1, fontSize: 12.5, color: C.fg }}>
                  {i.email} <span style={{ color: i.expired ? C.danger : C.fgMuted, fontSize: 11.5 }}>· {cap(i.role)} · {i.expired ? 'expired' : `expires ${new Date(i.expiresAt).toLocaleDateString()}`}</span>
                </div>
                {!i.expired && (
                  <Button small onClick={() => { void copyText(i.link); toast('Invite link copied', 'success'); }}>
                    <Copy size={12} /> Copy link
                  </Button>
                )}
                <Button small variant="ghost" onClick={() => void revoke(i)} title="Revoke invite">
                  <Trash2 size={12} />
                </Button>
              </div>
            ))}
          </div>
        )}
      </section>

      {inviteOpen && (
        <Modal title={`Invite to ${project.name}`} onClose={() => setInviteOpen(false)}>
          {link ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ fontSize: 13, color: C.fgDim, lineHeight: 1.55 }}>
                Invite created for <b>{email}</b> (this project only). They'll see it in their notifications if they have an account. You can also send this link (valid 7 days, only for that email):
              </div>
              <input readOnly value={link} style={inputStyle} onFocus={(e) => e.currentTarget.select()} />
              <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                <Button onClick={() => { void copyText(link); toast('Invite link copied', 'success'); }}>
                  <Copy size={12} /> Copy link
                </Button>
                <Button variant="primary" onClick={() => setInviteOpen(false)}>Done</Button>
              </div>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <Field label="Email">
                <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="client@company.com" style={inputStyle} autoFocus
                  onKeyDown={(e) => { if (e.key === 'Enter') void invite(); }} />
              </Field>
              <Field label="Role in this project">
                <Select ariaLabel="Role" value={role} onChange={setRole} options={[{ value: 'admin', label: 'Admin' }, { value: 'editor', label: 'Editor' }, { value: 'viewer', label: 'Viewer' }]} />
              </Field>
              {inviteError && <div style={{ fontSize: 12, color: C.danger }}>{inviteError}</div>}
              <div style={{ background: alpha(C.accent, 6), borderRadius: 6, padding: '8px 10px', fontSize: 11.5, color: C.fgDim }}>
                To give someone access to all of the workspace's projects, invite them from the <b>Team</b> page instead.
              </div>
              <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                <Button onClick={() => setInviteOpen(false)}>Cancel</Button>
                <Button variant="primary" onClick={() => void invite()} disabled={busy || !email.trim()}>Create invite</Button>
              </div>
            </div>
          )}
        </Modal>
      )}
    </div>
  );
}

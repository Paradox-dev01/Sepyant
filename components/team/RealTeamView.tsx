'use client';

// ============================================================================
// [BACKEND] Team page with real data (used outside DEV_BYPASS; the demo
// TeamView is unchanged and still used in dev-bypass mode).
//
// - Workspace picker: your personal workspace + any team workspaces.
// - Members: name, email, role. Owner/admin can change roles and remove
//   members; anyone (except the owner) can leave.
// - Invites (owner/admin): invite by email + role, copy the invite link,
//   revoke open invites. The invited person also sees a notification when
//   signed in with that email.
// - Create a team workspace; rename / delete (owner) it.
// ============================================================================

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Copy, Crown, LogOut, Pencil, Plus, Trash2, UserPlus, Users } from 'lucide-react';
import { C, alpha } from '@/lib/theme';
import AppShell from '@/components/shell/AppShell';
import { Avatar, Button, Field, Modal, PageHeader, Select, inputStyle } from '@/components/shell/bits';
import { toast } from '@/components/shell/Toast';
import { copyText, relTime } from '@/lib/mock-store';

type Role = 'owner' | 'admin' | 'editor' | 'viewer';
type Workspace = { id: string; name: string; isPersonal: boolean; role: Role; memberCount: number };
type MemberRow = { userId: string; role: Role; joinedAt: string; email: string; name: string; avatarUrl?: string | null; isMe: boolean };
type InviteRow = { id: string; email: string; role: Role; createdAt: string; expiresAt: string; expired: boolean; link: string };

const ROLE_INFO: Record<Role, { label: string; can: string; color: string }> = {
  owner: { label: 'Owner', can: 'Everything, including deleting the workspace', color: C.warning },
  admin: { label: 'Admin', can: 'Manage members and invites; rename, archive, lock and delete projects; edit everything', color: C.ai },
  editor: { label: 'Editor', can: 'Create projects; create and edit test plans, cases, documents, files and links', color: C.success },
  viewer: { label: 'Viewer', can: 'Read only', color: C.fgMuted },
};
const ROLE_OPTIONS = (['admin', 'editor', 'viewer'] as Role[]).map((r) => ({ value: r, label: ROLE_INFO[r].label }));

async function api<T>(url: string, init?: RequestInit): Promise<{ ok: true; data: T } | { ok: false; error: string }> {
  try {
    const res = await fetch(url, { ...init, headers: init?.body ? { 'Content-Type': 'application/json' } : undefined });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, error: data.error || `Request failed (${res.status})` };
    return { ok: true, data };
  } catch {
    return { ok: false, error: 'Network error' };
  }
}

export default function RealTeamView({ userEmail, projects }: { userEmail: string; projects: { id: string; name: string }[] }) {
  const router = useRouter();
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [wsId, setWsId] = useState<string>('');
  const [members, setMembers] = useState<MemberRow[]>([]);
  const [invites, setInvites] = useState<InviteRow[]>([]);
  const [myRole, setMyRole] = useState<Role>('viewer');
  const [loading, setLoading] = useState(true);

  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<Role>('editor');
  const [inviteError, setInviteError] = useState('');
  const [inviteLink, setInviteLink] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [busy, setBusy] = useState(false);

  const ws = useMemo(() => workspaces.find((w) => w.id === wsId) || null, [workspaces, wsId]);
  const canManage = myRole === 'owner' || myRole === 'admin';

  const loadWorkspaces = useCallback(async (selectId?: string) => {
    const r = await api<{ workspaces: Workspace[] }>('/api/workspaces');
    if (!r.ok) {
      toast(r.error, 'error');
      setLoading(false);
      return;
    }
    setWorkspaces(r.data.workspaces);
    setWsId((cur) => selectId || (r.data.workspaces.some((w) => w.id === cur) ? cur : r.data.workspaces.find((w) => !w.isPersonal)?.id || r.data.workspaces[0]?.id || ''));
  }, []);

  const loadMembers = useCallback(async (id: string) => {
    if (!id) return;
    setLoading(true);
    const r = await api<{ myRole: Role; members: MemberRow[]; invites: InviteRow[] }>(`/api/workspaces/${id}/members`);
    setLoading(false);
    if (!r.ok) {
      toast(r.error, 'error');
      return;
    }
    setMyRole(r.data.myRole);
    setMembers(r.data.members);
    setInvites(r.data.invites);
  }, []);

  useEffect(() => {
    void loadWorkspaces();
  }, [loadWorkspaces]);
  useEffect(() => {
    void loadMembers(wsId);
  }, [wsId, loadMembers]);

  async function sendInvite() {
    setInviteError('');
    if (busy) return;
    setBusy(true);
    const r = await api<{ link: string }>(`/api/workspaces/${wsId}/invites`, { method: 'POST', body: JSON.stringify({ email: inviteEmail, role: inviteRole }) });
    setBusy(false);
    if (!r.ok) return setInviteError(r.error);
    setInviteLink(r.data.link);
    void loadMembers(wsId);
  }

  async function changeRole(m: MemberRow, role: Role) {
    const r = await api(`/api/workspaces/${wsId}/members/${m.userId}`, { method: 'PATCH', body: JSON.stringify({ role }) });
    if (!r.ok) return toast(r.error, 'error');
    toast(`${m.name} is now ${ROLE_INFO[role].label}`, 'success');
    void loadMembers(wsId);
  }

  async function removeMember(m: MemberRow) {
    const leaving = m.isMe;
    if (!window.confirm(leaving ? `Leave "${ws?.name}"? You will lose access to its projects.` : `Remove ${m.name} from "${ws?.name}"?`)) return;
    const r = await api(`/api/workspaces/${wsId}/members/${m.userId}`, { method: 'DELETE' });
    if (!r.ok) return toast(r.error, 'error');
    toast(leaving ? `You left ${ws?.name}` : `${m.name} removed`, 'info');
    if (leaving) {
      await loadWorkspaces();
      router.refresh();
    } else void loadMembers(wsId);
  }

  async function revokeInvite(i: InviteRow) {
    const r = await api(`/api/workspaces/${wsId}/invites?inviteId=${i.id}`, { method: 'DELETE' });
    if (!r.ok) return toast(r.error, 'error');
    toast(`Invite for ${i.email} revoked`, 'info');
    void loadMembers(wsId);
  }

  async function createWorkspace() {
    if (busy) return;
    setBusy(true);
    const r = await api<{ id: string }>('/api/workspaces', { method: 'POST', body: JSON.stringify({ name: newName }) });
    setBusy(false);
    if (!r.ok) return toast(r.error, 'error');
    setCreateOpen(false);
    setNewName('');
    toast('Team workspace created — invite your teammates', 'success');
    await loadWorkspaces(r.data.id);
  }

  // [ACCOUNT] rename (owner/admin) and hand over ownership (owner)
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameValue, setRenameValue] = useState('');
  async function renameWorkspace() {
    if (!ws || busy || !renameValue.trim()) return;
    setBusy(true);
    const r = await api(`/api/workspaces/${ws.id}`, { method: 'PATCH', body: JSON.stringify({ name: renameValue }) });
    setBusy(false);
    if (!r.ok) return toast(r.error, 'error');
    setRenameOpen(false);
    toast('Workspace renamed', 'success');
    await loadWorkspaces(ws.id);
    router.refresh();
  }

  async function transferOwnership(m: MemberRow) {
    if (!ws || !window.confirm(`Make ${m.name} the owner of "${ws.name}"? You will become an admin and can no longer delete this workspace.`)) return;
    const r = await api(`/api/workspaces/${ws.id}/transfer`, { method: 'POST', body: JSON.stringify({ userId: m.userId }) });
    if (!r.ok) return toast(r.error, 'error');
    toast(`${m.name} is now the owner`, 'success');
    await loadWorkspaces(ws.id);
    void loadMembers(ws.id);
  }

  async function deleteWorkspace() {
    if (!ws || !window.confirm(`Delete the workspace "${ws.name}"? Members lose access. It must have no projects.`)) return;
    const r = await api(`/api/workspaces/${ws.id}`, { method: 'DELETE' });
    if (!r.ok) return toast(r.error, 'error');
    toast('Workspace deleted', 'info');
    await loadWorkspaces();
  }

  const card: React.CSSProperties = { border: `1px solid ${C.border}`, borderRadius: 10, background: C.surface, padding: 16 };

  return (
    <AppShell activeView="team" userEmail={userEmail} projects={projects}>
      <div style={{ padding: '24px 32px', maxWidth: 980, margin: '0 auto', width: '100%', display: 'flex', flexDirection: 'column', gap: 16 }}>
        <PageHeader
          demo={false}
          icon={<Users size={18} color={C.accent} />}
          title="Team"
          description="Invite people to a whole workspace here (same role in all its projects). To give access to one project only, or a different role per project, use Members & access inside that project."
          right={
            <Button onClick={() => setCreateOpen(true)}>
              <Plus size={13} /> New team workspace
            </Button>
          }
        />

        {/* workspace picker */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 12, color: C.fgMuted }}>Workspace</span>
          <Select
            ariaLabel="Workspace"
            value={wsId}
            onChange={setWsId}
            width={280}
            options={workspaces.map((w) => ({ value: w.id, label: `${w.name}${w.isPersonal ? ' (personal)' : ''} · ${ROLE_INFO[w.role].label}` }))}
          />
          {ws && <span style={{ fontSize: 12, color: C.fgMuted }}>{ws.memberCount} member{ws.memberCount === 1 ? '' : 's'}</span>}
          <span style={{ flex: 1 }} />
          {ws && canManage && (
            <Button small onClick={() => { setRenameValue(ws.name); setRenameOpen(true); }}>
              <Pencil size={12} /> Rename
            </Button>
          )}
          {ws && !ws.isPersonal && myRole === 'owner' && (
            <Button variant="danger" small onClick={deleteWorkspace}>
              <Trash2 size={12} /> Delete workspace
            </Button>
          )}
        </div>

        {ws?.isPersonal && (
          <div style={{ ...card, background: alpha(C.accent, 6), borderColor: alpha(C.accent, 30), fontSize: 12.5, color: C.fgDim, lineHeight: 1.55 }}>
            This is your <b>personal workspace</b>. You can invite people to it too, but for a team it's usually clearer to create a{' '}
            <b>team workspace</b> and create the team's projects there.
          </div>
        )}

        {/* members */}
        <section style={card}>
          <div style={{ display: 'flex', alignItems: 'center', marginBottom: 12 }}>
            <span style={{ fontSize: 14, fontWeight: 600, color: C.fg, flex: 1 }}>Members</span>
            {canManage && (
              <Button variant="primary" small onClick={() => { setInviteOpen(true); setInviteLink(''); setInviteEmail(''); setInviteError(''); }}>
                <UserPlus size={12} /> Invite
              </Button>
            )}
          </div>
          {loading && members.length === 0 ? (
            <div style={{ fontSize: 12.5, color: C.fgMuted }}>Loading…</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              {members.map((m) => (
                <div key={m.userId} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 0', borderTop: `1px solid ${C.border}` }}>
                  <Avatar name={m.name} size={30} src={m.avatarUrl} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 13, fontWeight: 500, color: C.fg }}>
                      {m.name} {m.isMe && <span style={{ fontSize: 11, color: C.fgMuted }}>(you)</span>}
                    </div>
                    <div style={{ fontSize: 11.5, color: C.fgMuted }}>{m.email} · joined {relTime(m.joinedAt)}</div>
                  </div>
                  {canManage && m.role !== 'owner' && !m.isMe ? (
                    <Select ariaLabel={`Role of ${m.name}`} value={m.role} onChange={(v) => void changeRole(m, v as Role)} options={ROLE_OPTIONS} width={120} />
                  ) : (
                    <span title={ROLE_INFO[m.role].can} style={{ fontSize: 11.5, fontWeight: 600, color: ROLE_INFO[m.role].color, border: `1px solid ${alpha(ROLE_INFO[m.role].color, 40)}`, borderRadius: 999, padding: '2px 10px' }}>
                      {ROLE_INFO[m.role].label}
                    </span>
                  )}
                  {myRole === 'owner' && ws && !ws.isPersonal && !m.isMe && (
                    <Button small variant="ghost" onClick={() => void transferOwnership(m)} title={`Make ${m.name} the owner`} ariaLabel={`Make ${m.name} the owner`}>
                      <Crown size={12} />
                    </Button>
                  )}
                  {m.role !== 'owner' && (m.isMe || canManage) ? (
                    <Button small variant="ghost" onClick={() => void removeMember(m)} title={m.isMe ? 'Leave workspace' : 'Remove member'}>
                      {m.isMe ? <><LogOut size={12} /> Leave</> : <Trash2 size={12} />}
                    </Button>
                  ) : (
                    <span style={{ width: 34 }} />
                  )}
                </div>
              ))}
            </div>
          )}
        </section>

        {/* pending invites */}
        {canManage && invites.length > 0 && (
          <section style={card}>
            <div style={{ fontSize: 14, fontWeight: 600, color: C.fg, marginBottom: 8 }}>Pending invites</div>
            {invites.map((i) => (
              <div key={i.id} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '9px 0', borderTop: `1px solid ${C.border}` }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 13, color: C.fg }}>{i.email}</div>
                  <div style={{ fontSize: 11.5, color: i.expired ? C.danger : C.fgMuted }}>
                    {ROLE_INFO[i.role].label} · {i.expired ? 'expired' : `expires ${new Date(i.expiresAt).toLocaleDateString()}`}
                  </div>
                </div>
                {!i.expired && (
                  <Button small onClick={() => { void copyText(i.link); toast('Invite link copied', 'success'); }}>
                    <Copy size={12} /> Copy link
                  </Button>
                )}
                <Button small variant="ghost" onClick={() => void revokeInvite(i)} title="Revoke invite">
                  <Trash2 size={12} />
                </Button>
              </div>
            ))}
          </section>
        )}

        {/* roles explained */}
        <section style={card}>
          <div style={{ fontSize: 14, fontWeight: 600, color: C.fg, marginBottom: 8 }}>What each role can do</div>
          {(Object.keys(ROLE_INFO) as Role[]).map((r) => (
            <div key={r} style={{ display: 'flex', gap: 12, padding: '6px 0', fontSize: 12.5 }}>
              <span style={{ width: 70, fontWeight: 600, color: ROLE_INFO[r].color }}>{ROLE_INFO[r].label}</span>
              <span style={{ color: C.fgDim }}>{ROLE_INFO[r].can}</span>
            </div>
          ))}
        </section>
      </div>

      {inviteOpen && (
        <Modal title={`Invite to ${ws?.name || 'workspace'}`} onClose={() => setInviteOpen(false)}>
          {inviteLink ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ fontSize: 13, color: C.fgDim, lineHeight: 1.55 }}>
                Invite created for <b>{inviteEmail}</b>. If they already have an account, they'll see it in their notifications. You can also
                send them this link (valid 7 days, only works for that email):
              </div>
              <input readOnly value={inviteLink} style={inputStyle} onFocus={(e) => e.currentTarget.select()} />
              <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                <Button onClick={() => { void copyText(inviteLink); toast('Invite link copied', 'success'); }}>
                  <Copy size={12} /> Copy link
                </Button>
                <Button variant="primary" onClick={() => setInviteOpen(false)}>Done</Button>
              </div>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <Field label="Email">
                <input
                  type="email"
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') void sendInvite(); }}
                  placeholder="teammate@company.com"
                  style={inputStyle}
                  autoFocus
                />
              </Field>
              <Field label="Role">
                <Select ariaLabel="Role" value={inviteRole} onChange={(v) => setInviteRole(v as Role)} options={ROLE_OPTIONS} />
              </Field>
              <div style={{ fontSize: 11.5, color: C.fgMuted }}>{ROLE_INFO[inviteRole].can}</div>
              {inviteError && <div style={{ fontSize: 12, color: C.danger }}>{inviteError}</div>}
              <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                <Button onClick={() => setInviteOpen(false)}>Cancel</Button>
                <Button variant="primary" onClick={() => void sendInvite()} disabled={busy || !inviteEmail.trim()}>Create invite</Button>
              </div>
            </div>
          )}
        </Modal>
      )}

      {renameOpen && ws && (
        <Modal title="Rename workspace" onClose={() => setRenameOpen(false)}>
          <Field label="Workspace name">
            <input autoFocus value={renameValue} maxLength={100} onChange={(e) => setRenameValue(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void renameWorkspace()} style={inputStyle} />
          </Field>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button small onClick={() => setRenameOpen(false)}>Cancel</Button>
            <Button variant="primary" small onClick={() => void renameWorkspace()} disabled={busy || !renameValue.trim() || renameValue.trim() === ws.name}>
              Save
            </Button>
          </div>
        </Modal>
      )}

      {createOpen && (
        <Modal title="New team workspace" onClose={() => setCreateOpen(false)}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <Field label="Workspace name">
              <input
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && newName.trim()) void createWorkspace(); }}
                placeholder="e.g. Acme QA team"
                style={inputStyle}
                autoFocus
              />
            </Field>
            <div style={{ fontSize: 11.5, color: C.fgMuted }}>You'll be the owner. Then invite teammates and create the team's projects in it.</div>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <Button onClick={() => setCreateOpen(false)}>Cancel</Button>
              <Button variant="primary" onClick={() => void createWorkspace()} disabled={busy || !newName.trim()}>Create</Button>
            </div>
          </div>
        </Modal>
      )}
    </AppShell>
  );
}

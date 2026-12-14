'use client';

// ============================================================================
// [SEPYANT 2.3] All projects overview — moved from /projects (which is now
// the calm welcome screen). Top: two side-by-side creation cards ("New
// project" navigates to the main-area creation experience at /projects/new;
// "New conversation" keeps its standalone-or-project destination picker).
// Below: existing projects (cards with description, last activity,
// conversation count, test-case count when real data exists, Open workspace +
// a three-dot management menu), an archived disclosure, and Recent chats
// (standalone conversations only). All management actions reuse the shared
// ConversationManage / ProjectManage modules so every surface behaves
// identically.
// ============================================================================

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArchiveRestore, FolderKanban, Lock, MessageSquare, MessageSquarePlus, Plus } from 'lucide-react';
import { C, alpha } from '@/lib/theme';
import AppShell from '@/components/shell/AppShell';
import { Button, Card, Chip, EmptyState, PageHeader, Select } from '@/components/shell/bits';
import { fmtDate, relTime, uid, useMockStore } from '@/lib/mock-store';
import {
  CONVERSATIONS_KEY,
  CONVERSATIONS_SEED,
  STANDALONE_PROJECT,
  conversationBelongsToProject,
  isStandalone,
  type Conversation,
} from '@/lib/qa-mock/conversations';
import { ConversationMenu } from '@/components/conversations/ConversationManage';
import { ProjectMenu, useProjectActions, type ProjectRef } from '@/components/projects/ProjectManage';
import type { DashboardProject } from './page';

function blurbFor(name: string): string {
  return `${name} — conversations, test assets, documents and quality analytics live here.`;
}

function sortConversations(a: Conversation, b: Conversation): number {
  if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
  return b.updatedAt.localeCompare(a.updatedAt);
}

export default function ProjectsOverview({
  userEmail,
  projects,
}: {
  userEmail: string;
  projects: DashboardProject[];
}) {
  const router = useRouter();
  const [conversations] = useMockStore<Conversation[]>(CONVERSATIONS_KEY, CONVERSATIONS_SEED);
  const { setProjectArchived } = useProjectActions();
  const [showArchived, setShowArchived] = useState(false);

  const knownProjectIds = useMemo(() => new Set(projects.map((p) => p.id)), [projects]);

  const cards = useMemo(
    () =>
      projects.map((p) => {
        const projectConvs = conversations.filter(
          (c) => conversationBelongsToProject(c, p, knownProjectIds) && !c.archived
        );
        const lastActivity = projectConvs.reduce<string | null>(
          (latest, c) => (!latest || c.updatedAt > latest ? c.updatedAt : latest),
          null
        );
        return { ...p, convCount: projectConvs.length, lastActivity };
      }),
    [projects, conversations, knownProjectIds]
  );

  const activeCards = cards.filter((p) => !p.archived);
  const archivedCards = cards.filter((p) => p.archived);

  // Recent standalone chats only — project conversations never appear here.
  const recentChats = useMemo(
    () =>
      conversations
        .filter((c) => isStandalone(c) && !c.archived)
        .sort(sortConversations)
        .slice(0, 6),
    [conversations]
  );

  return (
    <AppShell activeView="projects" userEmail={userEmail} projects={projects.map((p) => ({ id: p.id, name: p.name }))}>
      <PageHeader
        icon={<FolderKanban size={17} />}
        title="All projects"
        description="Every project in this workspace: conversations, documents and quality analytics grouped together. Create new work from the welcome screen (New chat / New project in the sidebar) or from the cards below."
      />

      {/* ------------------------------------------------ creation options */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))',
          gap: 14,
          marginBottom: 26,
        }}
      >
        <Card style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 12.5, fontWeight: 650, color: C.fg }}>
            <span style={{ width: 24, height: 24, borderRadius: 7, background: alpha(C.accent, 10), border: `1px solid ${alpha(C.accent, 27)}`, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
              <FolderKanban size={13} color={C.accent} />
            </span>
            New project
          </div>
          <p style={{ fontSize: 11.5, color: C.fgMuted, lineHeight: 1.5, margin: 0 }}>
            A home for one product or feature: conversations, test plans, cases and analytics grouped together.
          </p>
          {/* [SEPYANT 2.3] creation happens in the main-area experience at
              /projects/new — one single creation flow app-wide. */}
          <Button variant="primary" onClick={() => router.push('/projects/new')} ariaLabel="Create a new project">
            <Plus size={13} /> New project
          </Button>
        </Card>
        <NewConversationCard projects={projects} />
      </div>

      {/* --------------------------------------------------- empty welcome */}
      {projects.length === 0 ? (
        <div style={{ maxWidth: 520, margin: '12px auto 0', textAlign: 'center' }}>
          <div style={{ width: 36, height: 36, borderRadius: 9, background: alpha(C.accent, 12), border: `1px solid ${alpha(C.accent, 27)}`, display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 14px' }}>
            <span style={{ color: C.accent, fontSize: 14, fontWeight: 700 }}>S</span>
          </div>
          <h2 style={{ fontSize: 17, fontWeight: 650, color: C.fg, margin: '0 0 6px' }}>No projects yet</h2>
          <p style={{ fontSize: 12.5, color: C.fgMuted, margin: '0 0 18px', lineHeight: 1.55 }}>
            Create your first project above, or start a standalone chat from the welcome screen — no setup required.
          </p>
          <EmptyState
            icon={<FolderKanban size={28} />}
            title="Why projects?"
            body="Projects group everything Sepyant generates for one product: conversations, bug reports, test plans, cases, automation scripts and analytics."
          />
        </div>
      ) : (
        <>
          {/* -------------------------------------------- existing projects */}
          <section aria-label="Existing projects">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
              <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.07em', textTransform: 'uppercase', color: C.fgMuted, fontFamily: 'var(--font-mono)' }}>
                Existing projects
              </span>
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10.5, color: C.fgMuted }}>{activeCards.length}</span>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(250px, 1fr))', gap: 14 }}>
              {activeCards.map((p) => (
                <ProjectCard key={p.id} p={p} />
              ))}
            </div>
          </section>

          {/* ------------------------------------------ archived disclosure */}
          {archivedCards.length > 0 && (
            <div style={{ marginTop: 16 }}>
              <button
                onClick={() => setShowArchived((s) => !s)}
                aria-expanded={showArchived}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: 'none', border: 'none', color: C.fgMuted, fontSize: 11.5, cursor: 'pointer', padding: 4 }}
              >
                <ArchiveRestore size={12} /> Archived projects ({archivedCards.length})
              </button>
              {showArchived && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 10 }}>
                  {archivedCards.map((p) => (
                    <div
                      key={p.id}
                      style={{ display: 'flex', alignItems: 'center', gap: 12, background: C.surface, border: `1px dashed ${C.border}`, borderRadius: 10, padding: '10px 14px' }}
                    >
                      <span style={{ fontSize: 12.5, fontWeight: 600, color: C.fgDim, flex: 1, minWidth: 0, overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' }}>{p.name}</span>
                      <span suppressHydrationWarning style={{ fontSize: 10.5, color: C.fgMuted }}>
                        archived · created {p.created_at ? fmtDate(p.created_at) : '—'}
                      </span>
                      <Button small onClick={() => void setProjectArchived(p.id, false)}>
                        <ArchiveRestore size={12} /> Restore
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* ------------------------------------------ recent standalone chats */}
          <section aria-label="Recent chats" style={{ marginTop: 26 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
              <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.07em', textTransform: 'uppercase', color: C.fgMuted, fontFamily: 'var(--font-mono)' }}>
                Recent chats
              </span>
              <span style={{ fontSize: 10.5, color: C.fgMuted }}>standalone — not tied to a project</span>
            </div>
            {recentChats.length === 0 ? (
              <EmptyState
                icon={<MessageSquare size={26} />}
                title="No standalone chats yet"
                body="Use New chat in the sidebar or the New conversation card above. Standalone chats stay independent until you move them into a project."
              />
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {recentChats.map((c) => (
                  <div
                    key={c.id}
                    role="button"
                    tabIndex={0}
                    aria-label={`Open chat ${c.title}`}
                    onClick={() => router.push(`/conversations/${c.id}`)}
                    onKeyDown={(e) => e.key === 'Enter' && router.push(`/conversations/${c.id}`)}
                    style={{ display: 'flex', alignItems: 'center', gap: 12, background: C.surface, border: `1px solid ${C.border}`, borderRadius: 10, padding: '10px 14px', cursor: 'pointer' }}
                    onMouseEnter={(e) => (e.currentTarget.style.borderColor = C.muted)}
                    onMouseLeave={(e) => (e.currentTarget.style.borderColor = C.border)}
                  >
                    <span style={{ width: 26, height: 26, borderRadius: 7, background: alpha(C.ai, 8), border: `1px solid ${alpha(C.ai, 27)}`, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                      <MessageSquare size={13} color={C.ai} />
                    </span>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        {c.pinned && <PinBadge />}
                        {c.locked && <Lock size={11} color={C.warning} aria-label="Locked" />}
                        <span style={{ fontSize: 12.5, fontWeight: 600, color: C.fg, overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' }}>{c.title}</span>
                      </div>
                      <div style={{ fontSize: 11, color: C.fgMuted, marginTop: 2 }}>
                        {c.messages.length} {c.messages.length === 1 ? 'message' : 'messages'}
                      </div>
                    </div>
                    <span suppressHydrationWarning style={{ fontSize: 10.5, color: C.fgMuted, flexShrink: 0 }}>
                      {relTime(c.updatedAt)}
                    </span>
                    <div onClick={(e) => e.stopPropagation()} style={{ flexShrink: 0 }}>
                      <ConversationMenu conversation={c} projects={projects} />
                    </div>
                  </div>
                ))}
                <button
                  onClick={() => router.push('/conversations')}
                  style={{ alignSelf: 'flex-start', display: 'inline-flex', alignItems: 'center', gap: 6, background: 'none', border: 'none', color: C.fgMuted, fontSize: 11.5, cursor: 'pointer', padding: 4 }}
                >
                  <MessageSquare size={12} /> View all conversations
                </button>
              </div>
            )}
          </section>
        </>
      )}
    </AppShell>
  );
}

function PinBadge() {
  return <span title="Pinned" style={{ fontSize: 10, color: C.warning }}>●</span>;
}

function ProjectCard({ p }: { p: DashboardProject & { convCount: number; lastActivity: string | null } }) {
  const router = useRouter();
  const locked = p.locked === true;
  return (
    <div
      style={{ background: C.surface, border: `1px solid ${C.border}`, borderRadius: 10, padding: '16px 16px 14px', display: 'flex', flexDirection: 'column', gap: 10, minHeight: 148 }}
    >
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
        <span style={{ width: 30, height: 30, borderRadius: 8, background: alpha(C.accent, 8), border: `1px solid ${alpha(C.accent, 27)}`, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
          <FolderKanban size={15} color={C.accent} />
        </span>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span style={{ fontSize: 13.5, fontWeight: 650, color: C.fg, overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' }} title={p.name}>
              {p.name}
            </span>
            {locked && <Lock size={11} color={C.warning} aria-label="Project locked (read-only)" />}
          </div>
          {p.created_at && (
            <span suppressHydrationWarning style={{ fontSize: 10.5, color: C.fgMuted }}>
              created {fmtDate(p.created_at)}
            </span>
          )}
        </div>
        <div onClick={(e) => e.stopPropagation()} style={{ flexShrink: 0 }}>
          <ProjectMenu project={p as ProjectRef} onOpen={() => router.push(`/projects/${p.id}`)} />
        </div>
      </div>
      <p style={{ fontSize: 11.5, color: C.fgMuted, lineHeight: 1.5, margin: 0, flex: 1 }}>{p.description?.trim() || blurbFor(p.name)}</p>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 10.5, color: C.fgMuted }}>
          <MessageSquare size={11} /> {p.convCount} {p.convCount === 1 ? 'conversation' : 'conversations'}
        </span>
        {/* Only shown when actual data is available (dev demo backend). */}
        {p.testCases != null && p.testCases > 0 && <Chip color={C.success}>{p.testCases} test cases</Chip>}
        <span suppressHydrationWarning style={{ fontSize: 10.5, color: C.fgMuted, marginLeft: 'auto' }}>
          {p.lastActivity ? `active ${relTime(p.lastActivity)}` : 'no activity yet'}
        </span>
      </div>
      <Button small onClick={() => router.push(`/projects/${p.id}`)} ariaLabel={`Open workspace for ${p.name}`}>
        Open workspace
      </Button>
    </div>
  );
}

// ------------------------------------------------------ new conversation
function NewConversationCard({ projects }: { projects: DashboardProject[] }) {
  const router = useRouter();
  const [, setConversations] = useMockStore<Conversation[]>(CONVERSATIONS_KEY, CONVERSATIONS_SEED);
  const [title, setTitle] = useState('');
  const [dest, setDest] = useState(STANDALONE_PROJECT.id);
  const [creating, setCreating] = useState(false);

  const options = [
    { value: STANDALONE_PROJECT.id, label: 'Standalone chat (no project)' },
    ...projects.filter((p) => !p.archived).map((p) => ({ value: p.id, label: p.name })),
  ];

  function create() {
    setCreating(true);
    const target = options.find((o) => o.value === dest);
    const now = new Date().toISOString();
    const conv: Conversation = {
      id: uid('conv'),
      projectId: target?.value || STANDALONE_PROJECT.id,
      projectName: target?.label === 'Standalone chat (no project)' ? STANDALONE_PROJECT.name : target?.label || STANDALONE_PROJECT.name,
      title: title.trim() || 'New chat',
      category: 'Test Cases',
      pinned: false,
      archived: false,
      locked: false,
      createdAt: now,
      updatedAt: now,
      messages: [],
    };
    setConversations((prev) => [conv, ...prev]);
    setTitle('');
    setCreating(false);
    router.push(`/conversations/${conv.id}`);
  }

  return (
    <Card style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 12.5, fontWeight: 650, color: C.fg }}>
        <span style={{ width: 24, height: 24, borderRadius: 7, background: alpha(C.ai, 10), border: `1px solid ${alpha(C.ai, 27)}`, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
          <MessageSquarePlus size={13} color={C.ai} />
        </span>
        New conversation
      </div>
      <p style={{ fontSize: 11.5, color: C.fgMuted, lineHeight: 1.5, margin: 0 }}>
        Start a standalone chat, or place it straight into a project. The name is optional — it can be renamed later.
      </p>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && create()}
          placeholder="Conversation name (optional)"
          aria-label="Conversation name"
          style={{ width: '100%', padding: '8px 11px', borderRadius: 6, border: `1px solid ${C.border}`, background: C.surface2, color: C.fg, fontSize: 12.5, outline: 'none', boxSizing: 'border-box' }}
        />
        <Select
          value={dest}
          onChange={setDest}
          ariaLabel="Conversation destination"
          options={options}
          width="100%"
        />
        <Button variant="primary" onClick={create} disabled={creating} ariaLabel="Create and open conversation">
          <Plus size={13} /> Create &amp; open
        </Button>
      </div>
    </Card>
  );
}

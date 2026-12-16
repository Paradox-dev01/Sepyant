'use client';

// ============================================================================
// [SEPYANT 2.3] AppSidebar — NAVIGATION ONLY. The sidebar is for navigation;
// the main screen is for conversation and work.
// ============================================================================
// Structure (top → bottom):
//   1. Header            — logo + DEV badge + hide control (unchanged)
//   2. Profile control   — avatar + name + unread dot; menu exposes
//                          Notifications (unchanged)
//   3. Quick actions     — "New chat" (returns the main area to the clean
//                          welcome/conversation screen) + "New project"
//                          (opens the main-area creation experience at
//                          /projects/new). Navigation only — NEVER a form.
//   4. PROJECTS          — nested tree: each project expands to show its own
//                          conversations. Per-project and per-row three-dot
//                          menus (rename / archive / lock / delete / move).
//   5. CHATS             — standalone conversations. They never appear inside
//                          a project unless explicitly moved.
//   6. Collapsible nav   — Workspace / QA library / Collaborate
//   7. Bottom            — Search (command palette) + Settings.
// Archived items are hidden here and restorable from /conversations and the
// All-projects overview (/projects/all). Expand state persists per browser
// via the mock store.
// ============================================================================

import { Fragment, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useConversations } from '@/lib/real-data';
import { useProjectRoles } from '@/lib/project-roles';
import { usePathname, useRouter } from 'next/navigation';
import {
  Bell,
  Bug,
  ChevronDown,
  ClipboardList,
  Code2,
  FileText,
  Gauge,
  LayoutGrid,
  LogOut,
  Lock,
  MessageSquare,
  Pin,
  Search,
  Settings as SettingsIcon,
  UserCog,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { C, alpha } from '@/lib/theme';
import { DEV_BYPASS } from '@/lib/dev-bypass';
import { createClient } from '@/lib/supabase/client';
import CommandPalette from '@/components/shell/CommandPalette';
import NotificationsPopover, { useUnreadNotifications } from '@/components/shell/NotificationsPopover';
import ToastHost from '@/components/shell/Toast';
import { useMockStore } from '@/lib/mock-store';
import {
  CONVERSATIONS_KEY,
  CONVERSATIONS_SEED,
  conversationBelongsToProject,
  isStandalone,
  type Conversation,
} from '@/lib/qa-mock/conversations';
import { ConversationMenu } from '@/components/conversations/ConversationManage';
import { ProjectMenu, type ProjectRef } from '@/components/projects/ProjectManage';
import { useMyProfile } from '@/lib/my-profile';
import { Avatar } from '@/components/shell/bits';

export type ProjectSummary = {
  id: string;
  name: string;
  description?: string | null;
  archived?: boolean;
  locked?: boolean;
};

// [SEPYANT 2.0] Full navigation model (Phase 8). 'project' remains the
// default so every pre-2.0 caller (workspace, dashboard) is unchanged.
export type SidebarView =
  | 'project'
  | 'home' // [SEPYANT 2.3] welcome screen — no nav item matches, nothing highlights
  | 'projects'
  | 'conversations'
  | 'dashboard'
  | 'bug-reports'
  | 'test-plans'
  | 'reports'
  | 'automation'
  | 'team';

type NavItem = { key: SidebarView; label: string; href: string; Icon: LucideIcon };

// [UX SIMPLIFICATION] Navigation is grouped into collapsible sections instead
// of one long list. Every destination is preserved — sections just expand on
// demand.
type NavGroup = { id: string; label: string; items: NavItem[] };

const NAV_GROUPS: NavGroup[] = [
  {
    id: 'workspace',
    label: 'Workspace',
    items: [
      { key: 'projects', label: 'All projects', href: '/projects/all', Icon: LayoutGrid },
      { key: 'conversations', label: 'Conversations', href: '/conversations', Icon: MessageSquare },
      { key: 'dashboard', label: 'Quality analytics', href: '/dashboard', Icon: Gauge },
    ],
  },
  {
    id: 'library',
    label: 'QA library',
    items: [
      { key: 'bug-reports', label: 'Bug reports', href: '/bug-reports', Icon: Bug },
      { key: 'test-plans', label: 'Test plans & test cases', href: '/test-plans', Icon: ClipboardList },
      { key: 'reports', label: 'Reports & documents', href: '/reports', Icon: FileText },
    ],
  },
  {
    id: 'collaborate',
    label: 'Collaborate',
    items: [
      { key: 'automation', label: 'Automation', href: '/automation', Icon: Code2 },
      { key: 'team', label: 'Team', href: '/team', Icon: Users },
    ],
  },
];

const PROJECTS_GROUP_ID = 'projects';
const CHATS_GROUP_ID = 'chats';
const PROJECTS_OPEN_KEY = 'sidebar.projects.v1';

// [SEPYANT 2.3] Expanded-by-default: Projects + Chats (the primary surfaces
// per the brief). The link groups (Workspace / QA library / Collaborate) stay
// folded so the rail reads calm on first visit — an active destination inside
// a folded group shows a pulsing dot. The user's choice persists per browser.
const DEFAULT_GROUPS: Record<string, boolean> = {
  workspace: false,
  library: false,
  collaborate: false,
  projects: true,
  chats: true,
};
const GROUPS_KEY = 'sidebar.groups.v1';

// Hydration-safe environment probe: the server snapshot is always false, the
// client snapshot reads the real platform (no effect + setState needed).
const emptySubscribe = () => () => {};
const getIsMac = () => /mac/i.test(navigator.platform || navigator.userAgent);

function sortConversations(a: Conversation, b: Conversation): number {
  if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
  return b.updatedAt.localeCompare(a.updatedAt);
}

export default function AppSidebar({
  currentProjectId,
  projects,
  userEmail,
  visible,
  onHide,
  width,
  activeView = 'project',
}: {
  currentProjectId: string;
  projects: ProjectSummary[];
  userEmail: string;
  visible: boolean;
  onHide: () => void;
  width: number;
  // [SEPYANT 2.0] which surface is active — highlights the matching nav item.
  // Defaults to 'project' so every existing caller is unchanged.
  activeView?: SidebarView;
}) {
  const router = useRouter();
  const pathname = usePathname();
  // [UX SIMPLIFICATION] profile menu at the top now hosts notification access.
  const [profileOpen, setProfileOpen] = useState(false);
  const profileRef = useRef<HTMLDivElement>(null);
  const myProfile = useMyProfile(); // [ACCOUNT] name + photo
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [notificationsAnchor, setNotificationsAnchor] = useState(96);
  // [SEPYANT 2.0] command palette lives here so every page that renders the
  // sidebar gets it for free.
  const [paletteOpen, setPaletteOpen] = useState(false);
  const { count: unreadCount } = useUnreadNotifications();
  const isMac = useSyncExternalStore(emptySubscribe, getIsMac, () => false);
  // [SEPYANT 2.2] conversations drive the nested tree and the Chats section.
  const [conversations] = useConversations();
  // Collapsible nav groups — remembered per browser via the mock store.
  const [groups, setGroups] = useMockStore<Record<string, boolean>>(GROUPS_KEY, DEFAULT_GROUPS);
  // Per-project expand state for the nested conversation lists.
  const [openProjects, setOpenProjects] = useMockStore<Record<string, boolean>>(PROJECTS_OPEN_KEY, {});

  // Global Ctrl/Cmd+K shortcut for the command palette.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((o) => !o);
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Close the profile menu on any outside click or Escape.
  useEffect(() => {
    if (!profileOpen) return;
    function onDoc(e: MouseEvent) {
      if (profileRef.current && !profileRef.current.contains(e.target as Node)) setProfileOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setProfileOpen(false);
    }
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [profileOpen]);

  function toggleGroup(id: string) {
    setGroups((prev) => {
      const merged = { ...DEFAULT_GROUPS, ...prev };
      merged[id] = !(prev[id] ?? DEFAULT_GROUPS[id]);
      return merged;
    });
  }

  function toggleProject(id: string) {
    setOpenProjects((prev) => ({ ...prev, [id]: !(prev[id] ?? false) }));
  }

  // [SEPYANT 2.3] New chat — returns the main area to the clean conversation
  // screen (the /projects welcome composer). The standalone conversation is
  // created lazily on the FIRST MESSAGE by the welcome composer, so no empty
  // "New chat" rows accumulate in the Chats section. Nothing about projects
  // is touched: no project is created or required.
  function handleNewChat() {
    router.push('/projects');
  }

  // ------------------------------------------------------------- derived
  const knownProjectIds = useMemo(() => new Set(projects.map((p) => p.id)), [projects]);
  const activeProjects = useMemo(() => projects.filter((p) => !p.archived), [projects]);
  const archivedProjectCount = projects.length - activeProjects.length;

  const childrenOf = useMemo(() => {
    const map = new Map<string, Conversation[]>();
    for (const p of activeProjects) {
      map.set(
        p.id,
        conversations.filter((c) => conversationBelongsToProject(c, p, knownProjectIds) && !c.archived).sort(sortConversations)
      );
    }
    return map;
  }, [activeProjects, conversations, knownProjectIds]);

  const standaloneChats = useMemo(
    () => conversations.filter((c) => isStandalone(c) && !c.archived).sort(sortConversations),
    [conversations]
  );

  if (!visible) return null;

  const navBtnStyle = (active: boolean): React.CSSProperties => ({
    width: '100%',
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    padding: '6.5px 10px',
    borderRadius: 6,
    border: 'none',
    background: active ? C.surface2 : 'transparent',
    color: active ? C.fg : C.fgDim,
    cursor: 'pointer',
    fontSize: 12.5,
    textAlign: 'left',
  });

  const groupHeaderStyle: React.CSSProperties = {
    width: '100%',
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    padding: '10px 8px 4px',
    border: 'none',
    background: 'transparent',
    cursor: 'pointer',
    borderRadius: 5,
  };

  const groupContainsActive = (group: NavGroup): boolean => group.items.some((i) => i.key === activeView);

  // [ROLES] which team workspace each project belongs to (shown as a small tag)
  const projectRoles = useProjectRoles();

  // ------------------------------------------------------------- tree rows
  // [UI FIX] These row helpers are called as functions ({ConversationRow({ conv })})
  // instead of <ConversationRow />: defined inside AppSidebar, a JSX component
  // gets a new identity on every render, so React re-mounted every row (and
  // its menu) each time anything changed, which made the rows flicker.
  function ConversationRow({ conv }: { conv: Conversation }) {
    const childActive = pathname === `/conversations/${conv.id}`;
    return (
      <div style={{ display: 'flex', alignItems: 'center', gap: 2, paddingLeft: 18 }}>
        <button
          onClick={() => router.push(`/conversations/${conv.id}`)}
          title={`${conv.title} — ${conv.projectName}`}
          style={{
            flex: 1,
            minWidth: 0,
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            padding: '5px 8px',
            borderRadius: 6,
            border: 'none',
            background: childActive ? C.surface2 : 'transparent',
            color: childActive ? C.fg : C.fgDim,
            cursor: 'pointer',
            fontSize: 11.5,
            textAlign: 'left',
          }}
          onMouseEnter={(e) => {
            if (!childActive) e.currentTarget.style.background = alpha(C.surface2, 50);
          }}
          onMouseLeave={(e) => {
            if (!childActive) e.currentTarget.style.background = 'transparent';
          }}
        >
          <MessageSquare size={11} style={{ flexShrink: 0, opacity: 0.75 }} />
          <span style={{ overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis', flex: 1 }}>{conv.title}</span>
          {conv.pinned && <Pin size={9} color={C.warning} aria-label="Pinned" />}
          {conv.locked && <Lock size={9} color={C.warning} aria-label="Locked (read-only)" />}
        </button>
        <ConversationMenu conversation={conv} projects={projects} align="right" />
      </div>
    );
  }

  function ProjectRow({ p }: { p: ProjectSummary }) {
    const expanded = openProjects[p.id] ?? false;
    const children = childrenOf.get(p.id) || [];
    const locked = p.locked === true;
    const active = currentProjectId === p.id;
    return (
      <div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
          <button
            onClick={() => toggleProject(p.id)}
            aria-expanded={expanded}
            aria-label={expanded ? `Collapse conversations of ${p.name}` : `Expand conversations of ${p.name}`}
            title={expanded ? 'Collapse conversations' : 'Show conversations'}
            style={{
              background: 'none',
              border: 'none',
              color: C.fgMuted,
              cursor: 'pointer',
              padding: 3,
              borderRadius: 4,
              display: 'inline-flex',
              flexShrink: 0,
            }}
          >
            <ChevronDown size={11} style={{ transform: expanded ? 'none' : 'rotate(-90deg)', transition: 'transform 140ms ease' }} />
          </button>
          <button
            onClick={() => router.push(`/projects/${p.id}`)}
            title={`${p.name}${projectRoles.byId.get(p.id) ? ` — ${projectRoles.byId.get(p.id)!.workspaceName}` : ''}${locked ? ' (locked — read-only)' : ''}`}
            style={{
              flex: 1,
              minWidth: 0,
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              padding: '6px 6px',
              borderRadius: 6,
              border: 'none',
              background: active ? C.surface2 : 'transparent',
              color: active ? C.fg : C.fgDim,
              cursor: 'pointer',
              fontSize: 12,
              textAlign: 'left',
            }}
            onMouseEnter={(e) => {
              if (!active) e.currentTarget.style.background = alpha(C.surface2, 50);
            }}
            onMouseLeave={(e) => {
              if (!active) e.currentTarget.style.background = 'transparent';
            }}
          >
            <span style={{ overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis', flex: 1 }}>{p.name}</span>
            {(() => {
              const info = projectRoles.byId.get(p.id);
              if (!info || info.isPersonalWorkspace) return null;
              return (
                <span
                  title={`Team workspace: ${info.workspaceName}`}
                  style={{ fontSize: 9, color: C.fgMuted, border: `1px solid ${C.border}`, borderRadius: 4, padding: '0 4px', maxWidth: 70, overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis', flexShrink: 0 }}
                >
                  {info.workspaceName}
                </span>
              );
            })()}
            {projectRoles.byId.get(p.id)?.visibility === 'private' && <Lock size={9} color={C.fgMuted} aria-label="Private project" />}
            {locked && <Lock size={10} color={C.warning} aria-label="Project locked" />}
            <span style={{ fontFamily: 'var(--font-mono)', fontSize: 9.5, color: C.fgMuted, flexShrink: 0 }}>{children.length}</span>
          </button>
          <ProjectMenu project={p as ProjectRef} onOpen={() => router.push(`/projects/${p.id}`)} align="right" />
        </div>
        {expanded && (
          <div className="sb-expand" style={{ display: 'flex', flexDirection: 'column', gap: 1, paddingBottom: 2 }}>
            {children.map((c) => (
              <Fragment key={c.id}>{ConversationRow({ conv: c })}</Fragment>
            ))}
            {children.length === 0 && (
              <div style={{ padding: '4px 8px 4px 24px', fontSize: 10.5, color: C.fgMuted, lineHeight: 1.5 }}>
                No conversations in this project yet.
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <div style={{ width, background: C.sidebar, borderRight: `1px solid ${C.border}`, display: 'flex', flexDirection: 'column', flexShrink: 0, overflow: 'hidden', position: 'relative' }}>
      <button
        onClick={onHide}
        title="Hide sidebar"
        aria-label="Hide sidebar"
        style={{ position: 'absolute', top: 10, right: 8, zIndex: 10, background: 'none', border: 'none', color: C.fgMuted, cursor: 'pointer', padding: 4, borderRadius: 5, display: 'flex' }}
        onMouseEnter={(e) => (e.currentTarget.style.color = C.fg)}
        onMouseLeave={(e) => (e.currentTarget.style.color = C.fgMuted)}
      >
        <svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
          <path d="M11 19l-7-7 7-7m8 14l-7-7 7-7" />
        </svg>
      </button>

      {/* Header */}
      <div style={{ padding: '16px 14px 10px', display: 'flex', alignItems: 'center', gap: 9 }}>
        <div style={{ width: 26, height: 26, borderRadius: 6, background: `linear-gradient(135deg, ${C.accent}, #7c3aed)`, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
          <svg width={12} height={12} viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5" />
          </svg>
        </div>
        <span style={{ fontWeight: 700, fontSize: 14, letterSpacing: '-0.02em', color: C.fg, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>Sepyant</span>
        {DEV_BYPASS && (
          <span
            title="Frontend-first dev mode: authentication is bypassed and all data is mock"
            style={{ marginLeft: 'auto', marginRight: 24, fontSize: 9, fontWeight: 700, letterSpacing: '0.08em', color: C.warning, border: `1px solid ${alpha(C.warning, 33)}`, background: alpha(C.warning, 7), padding: '2px 6px', borderRadius: 4, flexShrink: 0 }}
          >
            DEV
          </span>
        )}
      </div>

      {/* Profile control — account menu + notification access (unread dot is
          driven by the real mock-store notification state). */}
      <div style={{ padding: '0 10px 6px', position: 'relative' }} ref={profileRef}>
        <button
          onClick={() => setProfileOpen((o) => !o)}
          aria-expanded={profileOpen}
          aria-haspopup="menu"
          aria-label={unreadCount > 0 ? `Account, ${unreadCount} unread notifications` : 'Account'}
          style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 9, padding: '7px 10px', borderRadius: 7, border: 'none', background: profileOpen ? C.surface2 : 'transparent', cursor: 'pointer', overflow: 'hidden' }}
          onMouseEnter={(e) => {
            if (!profileOpen) e.currentTarget.style.background = C.surface2;
          }}
          onMouseLeave={(e) => {
            if (!profileOpen) e.currentTarget.style.background = 'transparent';
          }}
        >
          <span style={{ position: 'relative', flexShrink: 0, display: 'flex' }}>
            {myProfile?.avatarUrl ? (
              <Avatar name={myProfile.fullName || userEmail} size={24} src={myProfile.avatarUrl} />
            ) : (
            <span
              style={{
                width: 24,
                height: 24,
                borderRadius: '50%',
                background: `linear-gradient(135deg, ${C.accent}, #7c3aed)`,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: 10.5,
                fontWeight: 700,
                color: '#fff',
              }}
            >
              {(myProfile?.fullName || userEmail).charAt(0).toUpperCase()}
            </span>
            )}
            {unreadCount > 0 && (
              <span
                aria-hidden="true"
                style={{ position: 'absolute', top: -3, right: -3, width: 10, height: 10, borderRadius: 999, background: C.danger, border: `2px solid ${C.sidebar}`, boxSizing: 'content-box' }}
              />
            )}
          </span>
          <span style={{ flex: 1, minWidth: 0, textAlign: 'left' }}>
            <span style={{ display: 'block', fontSize: 12.5, color: C.fg, fontWeight: 500, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={userEmail}>{myProfile?.fullName || userEmail}</span>
            <span style={{ display: 'block', fontSize: 10, color: C.fgMuted }}>Account{unreadCount > 0 ? ` · ${unreadCount} unread` : ''}</span>
          </span>
          <ChevronDown size={13} style={{ color: C.fgMuted, flexShrink: 0, transform: profileOpen ? 'rotate(180deg)' : 'none', transition: 'transform 140ms ease' }} />
        </button>

        {profileOpen && (
          <div
            role="menu"
            aria-label="Account menu"
            style={{ position: 'absolute', top: 'calc(100% - 2px)', left: 10, right: 10, background: C.surface2, border: `1px solid ${C.border}`, borderRadius: 9, padding: 5, boxShadow: '0 10px 30px rgba(0,0,0,0.45)', zIndex: 90 }}
          >
            <button
              role="menuitem"
              onClick={() => {
                setProfileOpen(false);
                const rect = profileRef.current?.getBoundingClientRect();
                if (rect) setNotificationsAnchor(rect.bottom);
                setNotificationsOpen(true);
              }}
              style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 9, textAlign: 'left', padding: '8px 10px', borderRadius: 6, border: 'none', background: 'transparent', color: C.fgDim, cursor: 'pointer', fontSize: 12.5 }}
              onMouseEnter={(e) => (e.currentTarget.style.background = alpha(C.border, 50))}
              onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
            >
              <Bell size={13} strokeWidth={1.8} />
              <span style={{ flex: 1 }}>Notifications</span>
              {unreadCount > 0 && (
                <span
                  aria-label={`${unreadCount} unread notifications`}
                  style={{ minWidth: 16, height: 16, borderRadius: 999, background: C.danger, color: '#fff', fontSize: 9.5, fontWeight: 700, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', padding: '0 4px', fontFamily: 'var(--font-mono)' }}
                >
                  {unreadCount > 9 ? '9+' : unreadCount}
                </span>
              )}
            </button>
            {/* [ACCOUNT] profile, email, password, delete account */}
            <button
              role="menuitem"
              onClick={() => {
                setProfileOpen(false);
                router.push('/settings/account');
              }}
              style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 9, textAlign: 'left', padding: '8px 10px', borderRadius: 6, border: 'none', background: 'transparent', color: C.fgDim, cursor: 'pointer', fontSize: 12.5 }}
              onMouseEnter={(e) => (e.currentTarget.style.background = alpha(C.border, 50))}
              onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
            >
              <UserCog size={13} strokeWidth={1.8} />
              <span style={{ flex: 1 }}>Account settings</span>
            </button>
            {/* [AUTH] Sign out — same behaviour as Settings > Sign out. */}
            <button
              role="menuitem"
              onClick={async () => {
                setProfileOpen(false);
                if (!DEV_BYPASS) await createClient().auth.signOut();
                router.push('/login');
                router.refresh();
              }}
              style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 9, textAlign: 'left', padding: '8px 10px', borderRadius: 6, border: 'none', background: 'transparent', color: C.fgDim, cursor: 'pointer', fontSize: 12.5 }}
              onMouseEnter={(e) => (e.currentTarget.style.background = alpha(C.border, 50))}
              onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
            >
              <LogOut size={13} strokeWidth={1.8} />
              <span style={{ flex: 1 }}>Sign out</span>
            </button>
          </div>
        )}
      </div>

      {/* Quick actions — [SEPYANT 2.3] navigation only. "New chat" returns the
          main area to the clean conversation screen; "New project" swaps the
          main screen for the minimal creation form at /projects/new. No
          project-name inputs ever render inside the sidebar. */}
      <div style={{ padding: '2px 10px 10px' }}>
        <div style={{ display: 'flex', gap: 6 }}>
          <button
            onClick={handleNewChat}
            title="Start a new chat on the welcome screen"
            style={{ flex: 1.15, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, padding: '7px 8px', borderRadius: 6, border: 'none', background: C.accent, color: '#fff', cursor: 'pointer', fontSize: 12.5, fontWeight: 600, whiteSpace: 'nowrap' }}
            onMouseEnter={(e) => (e.currentTarget.style.background = alpha(C.accent, 86))}
            onMouseLeave={(e) => (e.currentTarget.style.background = C.accent)}
          >
            <svg width={13} height={13} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 5v14M5 12h14" />
            </svg>
            New chat
          </button>
          <button
            onClick={() => router.push('/projects/new')}
            title="Create a project — opens the creation form in the main area"
            style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, padding: '7px 8px', borderRadius: 6, border: `1px solid ${C.border}`, background: 'transparent', color: C.fgDim, cursor: 'pointer', fontSize: 12.5, whiteSpace: 'nowrap' }}
            onMouseEnter={(e) => (e.currentTarget.style.background = C.surface2)}
            onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
          >
            <svg width={13} height={13} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 5v14M5 12h14" />
            </svg>
            New project
          </button>
        </div>
      </div>

      {/* [SEPYANT 2.3] Scrollable navigation area: nested project tree and
          standalone chats first (the primary surfaces per the brief), then
          the collapsible link groups (Workspace / QA library / Collaborate). */}
      <div style={{ flex: 1, overflowY: 'auto', padding: '0 6px 8px', minHeight: 0 }}>
        {/* PROJECTS — nested tree. Each project expands to its conversations;
            archived projects are hidden here (restore from the All-projects
            overview at /projects/all). */}
        {(() => {
          const expanded = groups[PROJECTS_GROUP_ID] ?? DEFAULT_GROUPS[PROJECTS_GROUP_ID];
          const hasActive = activeView === 'project' && !!currentProjectId;
          return (
            <div style={{ marginBottom: 4, marginTop: 4 }}>
              <button
                onClick={() => toggleGroup(PROJECTS_GROUP_ID)}
                aria-expanded={expanded}
                title={expanded ? 'Collapse projects' : 'Expand projects'}
                style={groupHeaderStyle}
                onMouseEnter={(e) => (e.currentTarget.style.color = C.fgDim)}
                onMouseLeave={(e) => (e.currentTarget.style.color = C.fgMuted)}
              >
                <span style={{ fontSize: 10, fontWeight: 600, letterSpacing: '0.07em', color: 'inherit', textTransform: 'uppercase', fontFamily: 'var(--font-mono)' }}>Projects</span>
                <span style={{ fontFamily: 'var(--font-mono)', fontSize: 9.5, color: C.fgMuted, opacity: 0.8 }}>{activeProjects.length}</span>
                {archivedProjectCount > 0 && (
                  <span
                    title={`${archivedProjectCount} archived project${archivedProjectCount === 1 ? '' : 's'} — restore from the Projects page`}
                    style={{ fontFamily: 'var(--font-mono)', fontSize: 9, color: C.fgMuted, border: `1px solid ${C.border}`, borderRadius: 999, padding: '0 5px' }}
                  >
                    {archivedProjectCount} archived
                  </span>
                )}
                {hasActive && !expanded ? (
                  <span aria-hidden="true" className="animate-pulse-dot" style={{ width: 5, height: 5, borderRadius: '50%', background: C.accent, flexShrink: 0 }} />
                ) : null}
                <ChevronDown
                  size={12}
                  style={{ marginLeft: 'auto', color: C.fgMuted, transform: expanded ? 'none' : 'rotate(-90deg)', transition: 'transform 140ms ease' }}
                  aria-hidden="true"
                />
              </button>
              {expanded ? (
                <div className="sb-expand" style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                  {activeProjects.map((p) => (
                    <Fragment key={p.id}>{ProjectRow({ p })}</Fragment>
                  ))}
                  {activeProjects.length === 0 && (
                    <div style={{ padding: '6px 10px', fontSize: 11.5, color: C.fgMuted, lineHeight: 1.5 }}>No projects yet — use New project above.</div>
                  )}
                </div>
              ) : null}
            </div>
          );
        })()}

        {/* CHATS — standalone conversations. They stay out of every project
            unless explicitly moved via the row menu. */}
        {(() => {
          const expanded = groups[CHATS_GROUP_ID] ?? DEFAULT_GROUPS[CHATS_GROUP_ID];
          const hasActive = activeView === 'conversations' && !!pathname && pathname.startsWith('/conversations');
          return (
            <div style={{ marginBottom: 6 }}>
              <button
                onClick={() => toggleGroup(CHATS_GROUP_ID)}
                aria-expanded={expanded}
                title={expanded ? 'Collapse chats' : 'Expand chats'}
                style={groupHeaderStyle}
                onMouseEnter={(e) => (e.currentTarget.style.color = C.fgDim)}
                onMouseLeave={(e) => (e.currentTarget.style.color = C.fgMuted)}
              >
                <span style={{ fontSize: 10, fontWeight: 600, letterSpacing: '0.07em', color: 'inherit', textTransform: 'uppercase', fontFamily: 'var(--font-mono)' }}>Chats</span>
                <span style={{ fontFamily: 'var(--font-mono)', fontSize: 9.5, color: C.fgMuted, opacity: 0.8 }}>{standaloneChats.length}</span>
                {hasActive && !expanded ? (
                  <span aria-hidden="true" className="animate-pulse-dot" style={{ width: 5, height: 5, borderRadius: '50%', background: C.accent, flexShrink: 0 }} />
                ) : null}
                <ChevronDown
                  size={12}
                  style={{ marginLeft: 'auto', color: C.fgMuted, transform: expanded ? 'none' : 'rotate(-90deg)', transition: 'transform 140ms ease' }}
                  aria-hidden="true"
                />
              </button>
              {expanded ? (
                <div className="sb-expand" style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                  {standaloneChats.map((c) => (
                    <div key={c.id} style={{ display: 'flex', alignItems: 'center', gap: 2, paddingLeft: 8 }}>
                      <button
                        onClick={() => router.push(`/conversations/${c.id}`)}
                        title={c.locked ? `${c.title} (locked — read-only)` : c.title}
                        style={{
                          flex: 1,
                          minWidth: 0,
                          display: 'flex',
                          alignItems: 'center',
                          gap: 6,
                          padding: '5px 8px',
                          borderRadius: 6,
                          border: 'none',
                          background: 'transparent',
                          color: C.fgDim,
                          cursor: 'pointer',
                          fontSize: 11.5,
                          textAlign: 'left',
                        }}
                        onMouseEnter={(e) => (e.currentTarget.style.background = alpha(C.surface2, 50))}
                        onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
                      >
                        <MessageSquare size={11} style={{ flexShrink: 0, opacity: 0.75 }} />
                        <span style={{ overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis', flex: 1 }}>{c.title}</span>
                        {c.pinned && <Pin size={9} color={C.warning} aria-label="Pinned" />}
                        {c.locked && <Lock size={9} color={C.warning} aria-label="Locked (read-only)" />}
                      </button>
                      <ConversationMenu conversation={c} projects={projects} align="right" />
                    </div>
                  ))}
                  {standaloneChats.length === 0 && (
                    <div style={{ padding: '6px 10px', fontSize: 11.5, color: C.fgMuted, lineHeight: 1.5 }}>No chats yet — use New chat.</div>
                  )}
                </div>
              ) : null}
            </div>
          );
        })()}

        {/* Collapsible link groups — Workspace / QA library / Collaborate.
            Folded by default so the rail reads calm; a folded group with an
            active destination shows a pulsing dot so nothing gets lost. */}
        {NAV_GROUPS.map((group) => {
          const expanded = groups[group.id] ?? DEFAULT_GROUPS[group.id];
          const hasActive = groupContainsActive(group);
          return (
            <div key={group.id} style={{ marginBottom: 2 }}>
              <button
                onClick={() => toggleGroup(group.id)}
                aria-expanded={expanded}
                title={expanded ? `Collapse ${group.label}` : `Expand ${group.label}`}
                style={groupHeaderStyle}
                onMouseEnter={(e) => (e.currentTarget.style.color = C.fgDim)}
                onMouseLeave={(e) => (e.currentTarget.style.color = C.fgMuted)}
              >
                <span style={{ fontSize: 10, fontWeight: 600, letterSpacing: '0.07em', color: 'inherit', textTransform: 'uppercase', fontFamily: 'var(--font-mono)' }}>{group.label}</span>
                {hasActive && !expanded ? (
                  <span aria-hidden="true" className="animate-pulse-dot" style={{ width: 5, height: 5, borderRadius: '50%', background: C.accent, flexShrink: 0 }} />
                ) : null}
                <ChevronDown
                  size={12}
                  style={{ marginLeft: 'auto', color: C.fgMuted, transform: expanded ? 'none' : 'rotate(-90deg)', transition: 'transform 140ms ease' }}
                  aria-hidden="true"
                />
              </button>
              {expanded ? (
                <div className="sb-expand" style={{ display: 'flex', flexDirection: 'column', gap: 1, paddingBottom: 4 }}>
                  {group.items.map(({ key, label, href, Icon }) => {
                    const active = activeView === key;
                    return (
                      <button
                        key={key}
                        onClick={() => router.push(href)}
                        aria-current={active ? 'page' : undefined}
                        title={label}
                        style={navBtnStyle(active)}
                        onMouseEnter={(e) => {
                          if (!active) e.currentTarget.style.background = C.surface2;
                        }}
                        onMouseLeave={(e) => {
                          if (!active) e.currentTarget.style.background = 'transparent';
                        }}
                      >
                        <Icon size={14} style={{ flexShrink: 0 }} strokeWidth={2} />
                        <span style={{ overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' }}>{label}</span>
                      </button>
                    );
                  })}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>

      {/* Bottom — Search + Settings. Settings navigates to the existing
          /settings page (single entry point at the sidebar bottom); theme
          selection lives in Settings → General → Appearance; notifications
          open from the profile menu. */}
      <div style={{ borderTop: `1px solid ${C.border}`, padding: '8px 8px' }}>
        <button
          onClick={() => setPaletteOpen(true)}
          aria-label="Open command palette"
          style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 9, padding: '7px 10px', borderRadius: 6, border: 'none', background: 'transparent', color: C.fgDim, cursor: 'pointer', fontSize: 13 }}
          onMouseEnter={(e) => (e.currentTarget.style.background = C.surface2)}
          onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
        >
          <Search size={14} strokeWidth={1.7} />
          <span>Search…</span>
          <kbd
            style={{
              marginLeft: 'auto',
              fontFamily: 'var(--font-mono)',
              fontSize: 9.5,
              color: C.fgMuted,
              border: `1px solid ${C.border}`,
              background: C.surface2,
              borderRadius: 4,
              padding: '1px 5px',
            }}
          >
            {isMac ? '⌘K' : 'Ctrl K'}
          </kbd>
        </button>

        <button
          onClick={() => router.push('/settings')}
          aria-label="Open settings"
          style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 9, padding: '7px 10px', borderRadius: 6, border: 'none', background: 'transparent', color: C.fgDim, cursor: 'pointer', fontSize: 13 }}
          onMouseEnter={(e) => (e.currentTarget.style.background = C.surface2)}
          onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
        >
          <SettingsIcon size={14} strokeWidth={1.7} />
          Settings
        </button>
      </div>

      {notificationsOpen && (
        <NotificationsPopover openDown anchorTop={notificationsAnchor} onClose={() => setNotificationsOpen(false)} />
      )}

      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} projects={projects} />
      <ToastHost />
    </div>
  );
}

'use client';

// ============================================================================
// [SEPYANT 2.x — UX SIMPLIFICATION] AppSidebar
// ============================================================================
// Structure (top → bottom):
//   1. Header            — logo + DEV badge + hide control (unchanged)
//   2. Profile control   — avatar + name + unread dot; menu exposes
//                          Notifications (notifications no longer have a
//                          separate button beside Settings)
//   3. Quick actions     — "New chat" (standalone conversation, no project
//                          required) + "New project" (existing flow preserved)
//   4. Collapsible nav   — Workspace / QA library / Collaborate / Your
//                          projects; expand state persists per browser
//   5. Bottom            — Search (command palette) + Settings (navigates to
//                          the existing /settings page). The light/dark
//                          toggle stays in Settings → General → Appearance;
//                          nothing redundant remains here.
// All destinations, the command palette, notifications data and the mock
// store are reused unchanged.
// ============================================================================

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Bell,
  Bug,
  ChevronDown,
  ClipboardList,
  Code2,
  FileText,
  Gauge,
  LayoutGrid,
  MessageSquare,
  Search,
  Settings as SettingsIcon,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { C, alpha } from '@/lib/theme';
import { createClient } from '@/lib/supabase/client';
import { DEV_BYPASS } from '@/lib/dev-bypass';
import CommandPalette from '@/components/shell/CommandPalette';
import NotificationsPopover, { useUnreadNotifications } from '@/components/shell/NotificationsPopover';
import ToastHost from '@/components/shell/Toast';
import { uid, useMockStore } from '@/lib/mock-store';
import {
  CONVERSATIONS_KEY,
  CONVERSATIONS_SEED,
  STANDALONE_PROJECT,
  type Conversation,
} from '@/lib/qa-mock/conversations';

type ProjectSummary = { id: string; name: string };

// [SEPYANT 2.0] Full navigation model (Phase 8). 'project' remains the
// default so every pre-2.0 caller (workspace, dashboard) is unchanged.
export type SidebarView =
  | 'project'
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
// demand. `projects` is a pseudo-group for the user's real project list.
type NavGroup = { id: string; label: string; items: NavItem[] };

const NAV_GROUPS: NavGroup[] = [
  {
    id: 'workspace',
    label: 'Workspace',
    items: [
      { key: 'projects', label: 'All projects', href: '/projects', Icon: LayoutGrid },
      { key: 'conversations', label: 'Conversations', href: '/conversations', Icon: MessageSquare },
      { key: 'dashboard', label: 'Quality analytics', href: '/dashboard', Icon: Gauge },
    ],
  },
  {
    id: 'library',
    label: 'QA library',
    items: [
      { key: 'bug-reports', label: 'Bug reports', href: '/bug-reports', Icon: Bug },
      { key: 'test-plans', label: 'Test plans & cases', href: '/test-plans', Icon: ClipboardList },
      { key: 'reports', label: 'Reports & docs', href: '/reports', Icon: FileText },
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

// Expanded-by-default: Workspace + Your projects; the rest stay folded so the
// rail reads calm on first visit. The user's choice persists per browser.
const DEFAULT_GROUPS: Record<string, boolean> = { workspace: true, library: false, collaborate: false, projects: true };
const GROUPS_KEY = 'sidebar.groups.v1';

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
  // [FRONTEND-FIRST DEV BYPASS] don't build a Supabase browser client while
  // auth is bypassed; creation goes through the dev-only API route instead.
  const supabase = DEV_BYPASS ? null : createClient();
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [loading, setLoading] = useState(false);
  const [createError, setCreateError] = useState('');
  // [UX SIMPLIFICATION] profile menu at the top now hosts notification access.
  const [profileOpen, setProfileOpen] = useState(false);
  const profileRef = useRef<HTMLDivElement>(null);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [notificationsAnchor, setNotificationsAnchor] = useState(96);
  // [SEPYANT 2.0] command palette lives here so every page that renders the
  // sidebar gets it for free.
  const [paletteOpen, setPaletteOpen] = useState(false);
  const { count: unreadCount } = useUnreadNotifications();
  const [isMac, setIsMac] = useState(false);
  // [UX SIMPLIFICATION] standalone "New chat" writes to the same mock store
  // the conversations list and thread already use — no backend involved.
  const [, setConversations] = useMockStore<Conversation[]>(CONVERSATIONS_KEY, CONVERSATIONS_SEED);
  // Collapsible nav groups — remembered per browser via the mock store.
  const [groups, setGroups] = useMockStore<Record<string, boolean>>(GROUPS_KEY, DEFAULT_GROUPS);

  useEffect(() => {
    setIsMac(/mac/i.test(navigator.platform || navigator.userAgent));
  }, []);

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

  // [UX SIMPLIFICATION] New chat — a standalone conversation, ChatGPT-style.
  // Nothing about projects is touched: no project is created, none required.
  // The conversation opens straight into the existing thread surface.
  function handleNewChat() {
    const now = new Date().toISOString();
    const conv: Conversation = {
      id: uid('conv'),
      projectId: STANDALONE_PROJECT.id,
      projectName: STANDALONE_PROJECT.name,
      title: 'New chat',
      category: 'Test Cases',
      pinned: false,
      archived: false,
      createdAt: now,
      updatedAt: now,
      messages: [],
    };
    setConversations((prev) => [conv, ...prev]);
    router.push(`/conversations/${conv.id}`);
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!newName.trim()) return;
    setLoading(true);
    setCreateError('');

    // [FRONTEND-FIRST DEV BYPASS] create in the in-memory dev store via the
    // dev-only API route instead of Supabase.
    if (DEV_BYPASS) {
      try {
        const res = await fetch('/api/dev/projects', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: newName }),
        });
        const data = await res.json();
        if (res.ok && data.project?.id) {
          setNewName('');
          setCreating(false);
          router.push(`/projects/${data.project.id}`);
          router.refresh();
        } else {
          setCreateError(data.error || 'Could not create the project.');
        }
      } catch {
        setCreateError('Network error while creating the project.');
      }
      setLoading(false);
      return;
    }

    if (!supabase) {
      setLoading(false);
      return;
    }

    const {
      data: { user },
    } = await supabase.auth.getUser();

    const { data, error } = await supabase.from('projects').insert({ name: newName, owner_id: user!.id }).select().single();

    setLoading(false);
    if (!error && data) {
      setNewName('');
      setCreating(false);
      router.push(`/projects/${data.id}`);
      router.refresh();
    } else {
      // Surface failures instead of failing silently.
      setCreateError(error?.message || 'Could not create the project.');
    }
  }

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
              {userEmail.charAt(0).toUpperCase()}
            </span>
            {unreadCount > 0 && (
              <span
                aria-hidden="true"
                style={{ position: 'absolute', top: -3, right: -3, width: 10, height: 10, borderRadius: 999, background: C.danger, border: `2px solid ${C.sidebar}`, boxSizing: 'content-box' }}
              />
            )}
          </span>
          <span style={{ flex: 1, minWidth: 0, textAlign: 'left' }}>
            <span style={{ display: 'block', fontSize: 12.5, color: C.fg, fontWeight: 500, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{userEmail}</span>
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
          </div>
        )}
      </div>

      {/* Quick actions */}
      <div style={{ padding: '2px 10px 10px' }}>
        {creating ? (
          <form onSubmit={handleCreate}>
            <input
              autoFocus
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              onBlur={() => !newName && setCreating(false)}
              placeholder="Project name"
              aria-label="New project name"
              style={{ width: '100%', padding: '7px 10px', borderRadius: 6, border: `1px solid ${C.accent}`, background: C.surface2, color: C.fg, fontSize: 13, outline: 'none', boxSizing: 'border-box' }}
            />
            {createError && (
              <div style={{ marginTop: 6, fontSize: 11, color: C.danger, lineHeight: 1.4 }}>{createError}</div>
            )}
          </form>
        ) : (
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              onClick={handleNewChat}
              title="Start a new standalone chat"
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
              onClick={() => setCreating(true)}
              title="Create a project"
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
        )}
      </div>

      {/* Collapsible navigation groups + project list */}
      <div style={{ flex: 1, overflowY: 'auto', padding: '0 6px 8px', minHeight: 0 }}>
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

        {/* Your projects — also collapsible, so long lists never flood the rail */}
        {(() => {
          const expanded = groups[PROJECTS_GROUP_ID] ?? DEFAULT_GROUPS[PROJECTS_GROUP_ID];
          const hasActive = activeView === 'project' && !!currentProjectId;
          return (
            <div style={{ marginBottom: 6, marginTop: 4 }}>
              <button
                onClick={() => toggleGroup(PROJECTS_GROUP_ID)}
                aria-expanded={expanded}
                title={expanded ? 'Collapse projects' : 'Expand projects'}
                style={groupHeaderStyle}
                onMouseEnter={(e) => (e.currentTarget.style.color = C.fgDim)}
                onMouseLeave={(e) => (e.currentTarget.style.color = C.fgMuted)}
              >
                <span style={{ fontSize: 10, fontWeight: 600, letterSpacing: '0.07em', color: 'inherit', textTransform: 'uppercase', fontFamily: 'var(--font-mono)' }}>Your projects</span>
                <span style={{ fontFamily: 'var(--font-mono)', fontSize: 9.5, color: C.fgMuted, opacity: 0.8 }}>{projects.length}</span>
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
                  {projects.map((p) => (
                    <button
                      key={p.id}
                      onClick={() => router.push(`/projects/${p.id}`)}
                      title={p.name}
                      style={{
                        width: '100%',
                        textAlign: 'left',
                        padding: '6.5px 10px',
                        borderRadius: 6,
                        border: 'none',
                        background: currentProjectId === p.id ? C.surface2 : 'transparent',
                        color: currentProjectId === p.id ? C.fg : C.fgDim,
                        cursor: 'pointer',
                        fontSize: 12,
                        display: 'block',
                        overflow: 'hidden',
                        whiteSpace: 'nowrap',
                        textOverflow: 'ellipsis',
                      }}
                      onMouseEnter={(e) => {
                        if (currentProjectId !== p.id) e.currentTarget.style.background = alpha(C.surface2, 50);
                      }}
                      onMouseLeave={(e) => {
                        if (currentProjectId !== p.id) e.currentTarget.style.background = 'transparent';
                      }}
                    >
                      {p.name}
                    </button>
                  ))}
                  {projects.length === 0 && (
                    <div style={{ padding: '6px 10px', fontSize: 11.5, color: C.fgMuted, lineHeight: 1.5 }}>No projects yet — create one above.</div>
                  )}
                </div>
              ) : null}
            </div>
          );
        })()}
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

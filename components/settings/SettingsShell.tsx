'use client';

// ============================================================================
// [SETTINGS SHELL] Shared chrome for /settings/*
// ============================================================================
// Dedicated Settings area with its own compact sidebar (only Settings
// categories — never the workspace navigation), an account row and the
// dark/light theme toggle pinned to the bottom. Reuses SEPYANT tokens
// (lib/theme.ts), the existing theme system and the existing sign-out flow.
// ============================================================================

import { useEffect, useState } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import {
  ArrowLeft,
  ChevronsLeft,
  ChevronRight,
  CreditCard,
  Gauge,
  KeyRound,
  Moon,
  Network,
  SlidersHorizontal,
  Sun,
  UserCog,
} from 'lucide-react';
import { C, alpha, useTheme } from '@/lib/theme';
import { createClient } from '@/lib/supabase/client';
import { DEV_BYPASS } from '@/lib/dev-bypass';
import ToastHost from '@/components/shell/Toast';

const NAV: { href: string; label: string; sub: string; Icon: typeof SlidersHorizontal; exact?: boolean }[] = [
  { href: '/settings', label: 'General', sub: 'Workspace defaults', Icon: SlidersHorizontal, exact: true },
  { href: '/settings/account', label: 'Account', sub: 'Profile, email, password', Icon: UserCog },
  { href: '/settings/plan', label: 'Plan & Usage', sub: 'Limits and billing', Icon: CreditCard },
  { href: '/settings/gateway', label: 'Models & Gateway', sub: 'Gateway status, models and activity', Icon: Gauge },
  { href: '/settings/routing', label: 'Routing & Fallback', sub: 'Model switching rules', Icon: Network },
  { href: '/settings/providers', label: 'Providers (BYOK)', sub: 'Secure key vault', Icon: KeyRound },
];

export default function SettingsShell({ userEmail, children }: { userEmail: string; children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [theme, setTheme] = useTheme();
  const [visible, setVisible] = useState(true);
  const [isMobile, setIsMobile] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);

  // Same responsive default as the workspace shell: the settings menu starts
  // hidden on narrow screens (floating button reveals it as an overlay so it
  // never squeezes the content column).
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 1023px)');
    const update = () => {
      setIsMobile(mq.matches);
      if (mq.matches) setVisible(false);
      else setVisible(true);
    };
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);

  // Close the account popover on any outside click.
  useEffect(() => {
    if (!accountOpen) return;
    function onClick(e: MouseEvent) {
      const target = e.target as HTMLElement;
      if (!target.closest('[data-account-popover]')) setAccountOpen(false);
    }
    window.addEventListener('mousedown', onClick);
    return () => window.removeEventListener('mousedown', onClick);
  }, [accountOpen]);

  // [UX SIMPLIFICATION] Real back control: uses the browser history so users
  // return to wherever they came from. If there was no in-app history (direct
  // URL / refresh), it falls back to the workspace parent — it never silently
  // does nothing, and it never hardcodes a single destination when history
  // exists.
  function goBack() {
    const before = window.location.pathname;
    router.back();
    window.setTimeout(() => {
      if (window.location.pathname === before) router.push('/projects');
    }, 220);
  }

  async function handleSignOut() {
    setAccountOpen(false);
    // [FRONTEND-FIRST DEV BYPASS] there is no real session to clear — just
    // navigate back to /login (which shows the dev-mode banner).
    if (DEV_BYPASS) {
      router.push('/login');
      router.refresh();
      return;
    }
    const supabase = createClient();
    await supabase.auth.signOut();
    router.push('/login');
    router.refresh();
  }

  const navBtnStyle = (active: boolean): React.CSSProperties => ({
    width: '100%',
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    padding: '9px 12px',
    borderRadius: 9,
    border: `1px solid ${active ? 'color-mix(in srgb, var(--sep-accent) 26%, transparent)' : 'transparent'}`,
    background: active ? alpha(C.accent, 8) : 'transparent',
    color: active ? C.fg : C.fgDim,
    cursor: 'pointer',
    textAlign: 'left',
  });

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100vh', background: C.bg, color: C.fg, overflow: 'hidden' }}>
      {/* Top bar — breadcrumb back into the workspace */}
      <header
        style={{
          height: 48,
          flexShrink: 0,
          borderBottom: `1px solid ${C.border}`,
          background: C.sidebar,
          display: 'flex',
          alignItems: 'center',
          gap: 10,
          padding: '0 16px',
        }}
      >
        <button
          onClick={goBack}
          title="Go back"
          aria-label="Go back"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: 28,
            height: 28,
            borderRadius: 7,
            border: `1px solid ${C.border}`,
            background: C.surface,
            color: C.fgDim,
            cursor: 'pointer',
            flexShrink: 0,
            marginRight: 2,
          }}
          onMouseEnter={(e) => (e.currentTarget.style.background = C.surface2)}
          onMouseLeave={(e) => (e.currentTarget.style.background = C.surface)}
        >
          <ArrowLeft size={14} />
        </button>
        <button
          onClick={() => router.push('/projects')}
          aria-label="Back to workspace"
          style={{ display: 'flex', alignItems: 'center', gap: 9, background: 'none', border: 'none', cursor: 'pointer', padding: 0 }}
        >
          <span
            style={{
              width: 24,
              height: 24,
              borderRadius: 6,
              background: `linear-gradient(135deg, ${C.accent}, #7c3aed)`,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            <svg width={11} height={11} viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5" />
            </svg>
          </span>
          <span style={{ fontSize: 13.5, fontWeight: 700, color: C.fg }}>Sepyant</span>
        </button>
        <span aria-hidden="true" style={{ color: C.fgMuted, fontSize: 12 }}>
          /
        </span>
        <span style={{ fontSize: 13, color: C.fgMuted }}>Settings</span>
        {!visible && (
          <span style={{ marginLeft: 'auto', fontSize: 11.5, color: C.fgMuted }} className="gw-hide-sm">
            Menu hidden — use the arrow button on the left
          </span>
        )}
      </header>

      <div style={{ flex: 1, display: 'flex', minHeight: 0, position: 'relative' }}>
        {!visible && (
          <button
            onClick={() => setVisible(true)}
            title="Show settings menu"
            aria-label="Show settings menu"
            style={{
              position: 'fixed',
              top: 58,
              left: 10,
              zIndex: 46,
              background: C.surface,
              border: `1px solid ${C.border}`,
              color: C.fgMuted,
              cursor: 'pointer',
              padding: '6px 8px',
              borderRadius: 6,
              display: 'flex',
              boxShadow: '0 2px 8px rgba(0,0,0,0.3)',
            }}
          >
            <svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
              <path d="M13 5l7 7-7 7M5 5l7 7-7 7" />
            </svg>
          </button>
        )}

        {/* Mobile overlay backdrop */}
        {visible && isMobile ? (
          <div
            aria-hidden="true"
            onClick={() => setVisible(false)}
            style={{ position: 'fixed', top: 48, left: 0, right: 0, bottom: 0, background: 'rgba(0,0,0,0.55)', zIndex: 44 }}
          />
        ) : null}

        {/* Settings sidebar */}
        <nav
          aria-label="Settings sections"
          style={{
            width: 240,
            flexShrink: 0,
            background: C.sidebar,
            borderRight: `1px solid ${C.border}`,
            display: visible ? 'flex' : 'none',
            flexDirection: 'column',
            padding: '14px 10px 10px',
            overflowY: 'auto',
            ...(visible && isMobile
              ? { position: 'fixed', top: 48, bottom: 0, left: 0, zIndex: 45, boxShadow: '12px 0 40px rgba(0,0,0,0.45)' }
              : {}),
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 8px 8px' }}>
            <span
              style={{
                fontSize: 10,
                fontWeight: 700,
                letterSpacing: '0.14em',
                color: C.fgMuted,
                textTransform: 'uppercase',
                fontFamily: 'var(--font-mono)',
              }}
            >
              Settings
            </span>
            <button
              onClick={() => setVisible(false)}
              title="Hide settings menu"
              aria-label="Hide settings menu"
              style={{ background: 'none', border: 'none', color: C.fgMuted, cursor: 'pointer', padding: 3, borderRadius: 5, display: 'flex' }}
            >
              <ChevronsLeft size={13} />
            </button>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
            {NAV.map(({ href, label, sub, Icon, exact }) => {
              const active = exact ? pathname === href : pathname.startsWith(href);
              return (
                <button
                  key={href}
                  onClick={() => {
                    router.push(href);
                    if (isMobile) setVisible(false);
                  }}
                  aria-current={active ? 'page' : undefined}
                  style={navBtnStyle(active)}
                  onMouseEnter={(e) => {
                    if (!active) e.currentTarget.style.background = C.surface2;
                  }}
                  onMouseLeave={(e) => {
                    if (!active) e.currentTarget.style.background = 'transparent';
                  }}
                >
                  <Icon size={15} strokeWidth={1.8} style={{ flexShrink: 0, color: active ? C.accent : C.fgMuted }} />
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span style={{ display: 'block', fontSize: 13, fontWeight: active ? 600 : 500, lineHeight: 1.25 }}>{label}</span>
                    <span style={{ display: 'block', fontSize: 10.5, color: C.fgMuted, lineHeight: 1.3, marginTop: 1 }}>{sub}</span>
                  </span>
                  {active ? (
                    <span
                      aria-hidden="true"
                      className="animate-pulse-dot"
                      style={{ width: 6, height: 6, borderRadius: '50%', background: 'var(--sep-success)', flexShrink: 0 }}
                    />
                  ) : null}
                </button>
              );
            })}
          </div>

          {/* Bottom controls — account + appearance, always reachable */}
          <div style={{ marginTop: 'auto', borderTop: `1px solid ${C.border}`, paddingTop: 8, display: 'flex', flexDirection: 'column', gap: 3, position: 'relative' }}>
            <button
              onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
              aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              style={{
                width: '100%',
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                padding: '8px 12px',
                borderRadius: 9,
                border: 'none',
                background: 'transparent',
                color: C.fgDim,
                cursor: 'pointer',
                fontSize: 13,
              }}
              onMouseEnter={(e) => (e.currentTarget.style.background = C.surface2)}
              onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
            >
              {theme === 'dark' ? <Sun size={15} strokeWidth={1.8} /> : <Moon size={15} strokeWidth={1.8} />}
              <span style={{ flex: 1, textAlign: 'left' }}>Appearance</span>
              <span style={{ fontSize: 11.5, color: C.fgMuted }}>{theme === 'dark' ? 'Dark' : 'Light'}</span>
            </button>

            <div data-account-popover style={{ position: 'relative' }}>
              <button
                onClick={() => setAccountOpen((o) => !o)}
                aria-expanded={accountOpen}
                aria-haspopup="menu"
                style={{
                  width: '100%',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  padding: '8px 12px',
                  borderRadius: 9,
                  border: 'none',
                  background: accountOpen ? C.surface2 : 'transparent',
                  color: C.fgDim,
                  cursor: 'pointer',
                  textAlign: 'left',
                }}
                onMouseEnter={(e) => {
                  if (!accountOpen) e.currentTarget.style.background = C.surface2;
                }}
                onMouseLeave={(e) => {
                  if (!accountOpen) e.currentTarget.style.background = 'transparent';
                }}
              >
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
                    flexShrink: 0,
                  }}
                >
                  {userEmail.charAt(0).toUpperCase()}
                </span>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span style={{ display: 'block', fontSize: 12.5, fontWeight: 500, color: C.fg, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {userEmail}
                  </span>
                  <span style={{ display: 'block', fontSize: 10.5, color: C.fgMuted }}>Account</span>
                </span>
                <ChevronRight size={14} style={{ color: C.fgMuted, flexShrink: 0 }} />
              </button>

              {accountOpen ? (
                <div
                  role="menu"
                  aria-label="Account"
                  style={{
                    position: 'absolute',
                    bottom: '100%',
                    left: 6,
                    right: 6,
                    background: C.surface2,
                    border: `1px solid ${C.border}`,
                    borderRadius: 8,
                    padding: 6,
                    marginBottom: 4,
                    boxShadow: '0 8px 24px rgba(0,0,0,0.4)',
                    zIndex: 40,
                  }}
                >
                  <button
                    role="menuitem"
                    onClick={() => {
                      setAccountOpen(false);
                      router.push('/settings/account');
                    }}
                    style={accountMenuItem()}
                    onMouseEnter={(e) => (e.currentTarget.style.background = alpha(C.border, 50))}
                    onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
                  >
                    Manage account
                  </button>
                  <button
                    role="menuitem"
                    onClick={() => void handleSignOut()}
                    style={{ ...accountMenuItem(), color: C.danger }}
                    onMouseEnter={(e) => (e.currentTarget.style.background = alpha(C.border, 50))}
                    onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
                  >
                    Sign out
                  </button>
                </div>
              ) : null}
            </div>
          </div>
        </nav>

        {/* Content */}
        <main style={{ flex: 1, minWidth: 0, overflowY: 'auto' }}>
          <div style={{ maxWidth: 1160, margin: '0 auto', padding: '28px 32px 64px' }}>{children}</div>
        </main>
      </div>

      {/* Settings pages never render AppSidebar (the other ToastHost home),
          so the shared pub/sub toast host is mounted here too — one instance
          per page either way. */}
      <ToastHost />
    </div>
  );
}

function accountMenuItem(): React.CSSProperties {
  return {
    width: '100%',
    textAlign: 'left',
    padding: '8px 10px',
    borderRadius: 6,
    border: 'none',
    background: 'transparent',
    color: 'var(--sep-fg-dim)',
    cursor: 'pointer',
    fontSize: 12.5,
    display: 'block',
  };
}

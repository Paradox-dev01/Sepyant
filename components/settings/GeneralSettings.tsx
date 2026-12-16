'use client';

// ============================================================================
// [SETTINGS · GENERAL] Workspace defaults — simplified first screen
// ============================================================================
// Focus: essential account and application preferences only — appearance,
// a compact plan indicator, quick links into the advanced areas and the
// account card. Gateway configuration, routing diagrams, engine policy and
// analytics live in their own Settings sections and are reached through the
// quick links below, never rendered inline here.
// The theme system (lib/theme.ts useTheme) and the sign-out flow are reused
// unchanged.
// ============================================================================

import { useRouter } from 'next/navigation';
import { ChevronRight, CreditCard, Gauge, KeyRound, Network } from 'lucide-react';
import { C, alpha, useTheme, type ThemeName } from '@/lib/theme';
import { createClient } from '@/lib/supabase/client';
import { DEV_BYPASS } from '@/lib/dev-bypass';
import { CURRENT_AI_SETUP } from '@/lib/ai/model-info';

function PageHeader({ title, sub }: { title: string; sub: string }) {
  return (
    <header style={{ marginBottom: 22 }}>
      <h1 style={{ fontSize: 22, fontWeight: 700, color: C.fg, margin: 0, letterSpacing: '-0.02em' }}>{title}</h1>
      <p style={{ fontSize: 13, color: C.fgMuted, margin: '4px 0 0' }}>{sub}</p>
    </header>
  );
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <div style={{ fontSize: 11, fontWeight: 700, color: C.fgDim, marginBottom: 12, letterSpacing: '0.1em', textTransform: 'uppercase', fontFamily: 'var(--font-mono)' }}>
      {children}
    </div>
  );
}

export default function GeneralSettings({ userEmail }: { userEmail: string }) {
  const router = useRouter();
  const [theme, setTheme] = useTheme();

  async function handleSignOut() {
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

  const advancedLinks: { href: string; Icon: typeof Gauge; label: string; sub: string }[] = [
    { href: '/settings/gateway', Icon: Gauge, label: 'Models & Gateway', sub: 'Registered models, provider health, analytics and request logs' },
    { href: '/settings/routing', Icon: Network, label: 'Routing & Fallback', sub: 'Preferred model, automatic fallback and advanced engine options' },
    { href: '/settings/providers', Icon: KeyRound, label: 'Providers (BYOK)', sub: 'Secure provider key configuration — keys stay on the server' },
  ];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 26, maxWidth: 860 }}>
      <PageHeader title="General" sub="Workspace defaults" />

      {/* Appearance */}
      <section aria-labelledby="general-appearance">
        <div id="general-appearance">
          <SectionLabel>Appearance</SectionLabel>
        </div>
        <div role="radiogroup" aria-label="Theme" style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          {(
            [
              { id: 'dark' as ThemeName, label: 'Dark', hint: 'Default IDE-style palette', swatch: ['#0b0d11', '#1a1e28', '#4f6ef7'] },
              { id: 'light' as ThemeName, label: 'Light', hint: 'Bright workspace palette', swatch: ['#f4f6fb', '#ffffff', '#4f6ef7'] },
            ]
          ).map((opt) => {
            const active = theme === opt.id;
            return (
              <button
                key={opt.id}
                role="radio"
                aria-checked={active}
                onClick={() => setTheme(opt.id)}
                style={{
                  flex: 1,
                  minWidth: 220,
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'flex-start',
                  gap: 8,
                  padding: '14px 16px',
                  borderRadius: 12,
                  cursor: 'pointer',
                  textAlign: 'left',
                  border: `1px solid ${active ? C.accent : C.border}`,
                  background: active ? alpha(C.accent, 9) : C.surface,
                }}
              >
                <span style={{ display: 'flex', gap: 4 }}>
                  {opt.swatch.map((s) => (
                    <span key={s} aria-hidden="true" style={{ width: 16, height: 16, borderRadius: 5, border: `1px solid ${C.border}`, background: s }} />
                  ))}
                </span>
                <span style={{ fontSize: 13, fontWeight: 600, color: active ? C.fg : C.fgDim }}>{opt.label}</span>
                <span style={{ fontSize: 11, color: C.fgMuted }}>{opt.hint}</span>
              </button>
            );
          })}
        </div>
        <div style={{ fontSize: 11.5, color: C.fgMuted, marginTop: 10, lineHeight: 1.55 }}>
          The choice is remembered per browser.
        </div>
      </section>

      {/* Plan — compact indicator only; the Free/Pro comparison and usage
          details live on Plan & Usage so this page stays uncluttered. */}
      <section aria-labelledby="general-plan">
        <div id="general-plan">
          <SectionLabel>Plan</SectionLabel>
        </div>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 14,
            padding: '14px 18px',
            background: C.surface,
            border: `1px solid ${C.border}`,
            borderRadius: 12,
            flexWrap: 'wrap',
          }}
        >
          <span style={{ width: 32, height: 32, borderRadius: 8, background: alpha(C.accent, 12), color: C.accent, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
            <CreditCard size={15} />
          </span>
          <div style={{ flex: 1, minWidth: 200 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 13.5, fontWeight: 700, color: C.fg }}>Free</span>
              <span
                style={{
                  fontSize: 10,
                  fontWeight: 700,
                  letterSpacing: '0.06em',
                  textTransform: 'uppercase',
                  color: C.success,
                  background: alpha(C.success, 9),
                  border: `1px solid ${alpha(C.success, 30)}`,
                  padding: '2px 7px',
                  borderRadius: 999,
                }}
              >
                Current plan
              </span>
            </div>
            <div style={{ fontSize: 11.5, color: C.fgMuted, marginTop: 3, lineHeight: 1.5 }}>
              No billing system is connected to this workspace — usage is not metered. Compare plans and check tracked usage on the Plan &amp; Usage page.
            </div>
          </div>
          <button
            onClick={() => router.push('/settings/plan')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              fontSize: 12.5,
              fontWeight: 600,
              color: C.accent,
              background: 'none',
              border: 'none',
              cursor: 'pointer',
              padding: 0,
              flexShrink: 0,
            }}
          >
            Compare plans
            <ChevronRight size={14} />
          </button>
        </div>
      </section>

      {/* AI configuration — quick links into the dedicated sections. The
          current provider/model line is real configuration info; no gateway
          analytics, diagrams or engine policy are rendered here. */}
      <section aria-labelledby="general-ai-config">
        <div id="general-ai-config">
          <SectionLabel>AI configuration</SectionLabel>
        </div>
        <div style={{ background: C.surface, border: `1px solid ${C.border}`, borderRadius: 12, padding: '14px 18px', display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, paddingBottom: 10, borderBottom: `1px solid ${alpha(C.border, 60)}` }}>
            <span style={{ fontSize: 12.5, color: C.fg, fontWeight: 600 }}>{CURRENT_AI_SETUP.providerLabel}</span>
            <span style={{ fontSize: 11, color: C.fgMuted, fontFamily: 'var(--font-mono)', overflowWrap: 'anywhere' }}>{CURRENT_AI_SETUP.model}</span>
            <span style={{ fontSize: 11, color: C.fgMuted, marginLeft: 'auto' }}>{CURRENT_AI_SETUP.statusNote}</span>
          </div>
          {advancedLinks.map(({ href, Icon, label, sub }) => (
            <button
              key={href}
              onClick={() => router.push(href)}
              aria-label={label}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 12,
                background: 'transparent',
                border: 'none',
                borderRadius: 9,
                padding: '9px 10px',
                cursor: 'pointer',
                textAlign: 'left',
              }}
              onMouseEnter={(e) => (e.currentTarget.style.background = C.surface2)}
              onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
            >
              <span style={{ width: 28, height: 28, borderRadius: 7, background: alpha(C.accent, 9), color: C.accent, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                <Icon size={14} />
              </span>
              <span style={{ flex: 1, minWidth: 0 }}>
                <span style={{ display: 'block', fontSize: 13, fontWeight: 600, color: C.fg }}>{label}</span>
                <span style={{ display: 'block', fontSize: 11.5, color: C.fgMuted, marginTop: 1 }}>{sub}</span>
              </span>
              <ChevronRight size={15} style={{ color: C.fgMuted, flexShrink: 0 }} />
            </button>
          ))}
        </div>
      </section>

      {/* Account */}
      <section aria-labelledby="general-account">
        <div id="general-account">
          <SectionLabel>Account</SectionLabel>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 16, padding: '14px 18px', background: C.surface, borderRadius: 12, border: `1px solid ${C.border}`, flexWrap: 'wrap' }}>
          <div
            style={{
              width: 46,
              height: 46,
              borderRadius: '50%',
              background: `linear-gradient(135deg, ${C.accent}, #7c3aed)`,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: 17,
              fontWeight: 700,
              color: '#fff',
              flexShrink: 0,
            }}
          >
            {userEmail.charAt(0).toUpperCase()}
          </div>
          <div style={{ flex: 1, minWidth: 180 }}>
            <div style={{ fontSize: 15, fontWeight: 600, color: C.fg, overflowWrap: 'anywhere' }}>{userEmail}</div>
            <div style={{ fontSize: 11.5, color: C.fgMuted, marginTop: 2 }}>Signed in to this workspace</div>
          </div>
          <button
            onClick={() => router.push('/settings/account')}
            style={{
              fontSize: 13,
              padding: '8px 16px',
              borderRadius: 8,
              border: `1px solid ${C.border}`,
              background: C.surface2,
              color: C.fg,
              cursor: 'pointer',
              fontWeight: 600,
              flexShrink: 0,
            }}
          >
            Manage account
          </button>
          <button
            onClick={() => void handleSignOut()}
            style={{
              fontSize: 13,
              padding: '8px 16px',
              borderRadius: 8,
              border: `1px solid ${alpha(C.danger, 30)}`,
              background: alpha(C.danger, 8),
              color: C.danger,
              cursor: 'pointer',
              fontWeight: 600,
              flexShrink: 0,
            }}
          >
            Sign out
          </button>
        </div>
      </section>
    </div>
  );
}

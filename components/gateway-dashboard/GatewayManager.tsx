'use client';

// ============================================================================
// [GATEWAY UI] Gateway manager — page content for /settings/gateway
// ============================================================================
// A native SEPYANT settings page: stacked numbered sections (overview, models,
// providers, analytics, logs) under the shared Settings shell. The shell owns
// the sidebar; this component owns gateway data loading and section layout.
// All gateway access goes through /api/gateway/*.
//
// Routing and fallback CONFIGURATION lives on /settings/routing (the single
// location) — this page is monitoring + capabilities only. Technical routing
// detail stays reachable via the Overview "View Details" button.
// ============================================================================

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { RefreshCw } from 'lucide-react';
import { ACCENT, dash } from './ui';
import { deriveGatewayHealth } from './derive';
import { useGatewayData } from './useGatewayData';
import { OverviewSection } from './sections/Overview';
import { ModelsSection } from './sections/Models';
import { ProvidersSection } from './sections/Providers';
import { AnalyticsSection } from './sections/Analytics';
import { LogsSection } from './sections/Logs';

type SectionId = 'overview' | 'models' | 'providers' | 'analytics' | 'logs';

const SECTIONS: { id: SectionId; num: string; label: string; title: string; description: string }[] = [
  { id: 'overview', num: '01', label: 'Overview', title: 'Overview', description: 'Gateway health, request statistics, latency and token usage.' },
  { id: 'models', num: '02', label: 'Models', title: 'Models', description: 'Registered models, capabilities, routing roles and availability.' },
  { id: 'providers', num: '03', label: 'Providers', title: 'Providers', description: 'Connected providers, availability and per-model connection detail.' },
  { id: 'analytics', num: '04', label: 'Analytics', title: 'Analytics', description: 'Request activity by task, provider, model and failure class.' },
  { id: 'logs', num: '05', label: 'Logs', title: 'Logs', description: 'Request records with provider failures and fallback events.' },
];

function statusChip(state: ReturnType<typeof deriveGatewayHealth>['state']): { label: string; tone: 'success' | 'neutral' | 'warning' | 'danger' } {
  switch (state) {
    case 'operational':
      return { label: 'Gateway online', tone: 'success' };
    case 'no-traffic':
      return { label: 'Gateway ready', tone: 'neutral' };
    case 'offline':
      return { label: 'Gateway offline', tone: 'danger' };
    default:
      return { label: 'Gateway degraded', tone: 'warning' };
  }
}

export default function GatewayManager() {
  const router = useRouter();
  const { snapshot, loading, error, refreshing, demoRunning, refresh, runDemo } = useGatewayData();
  const [activeSection, setActiveSection] = useState<SectionId>('overview');
  const sectionRefs = useRef<Partial<Record<SectionId, HTMLElement | null>>>({});

  // Highlight the anchor pill for whichever section is currently in view.
  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) setActiveSection(entry.target.id as SectionId);
        }
      },
      { rootMargin: '-20% 0px -65% 0px', threshold: 0 }
    );
    for (const el of Object.values(sectionRefs.current)) {
      if (el) observer.observe(el);
    }
    return () => observer.disconnect();
  }, [loading]); // re-attach once real sections are rendered

  const health = snapshot ? deriveGatewayHealth(snapshot) : null;
  const chip = health ? statusChip(health.state) : null;

  function scrollTo(id: SectionId) {
    setActiveSection(id);
    sectionRefs.current[id]?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18, maxWidth: 1080 }}>
      {/* Page header */}
      <header style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 14, flexWrap: 'wrap' }}>
        <div style={{ minWidth: 0 }}>
          <div
            style={{
              fontSize: 10.5,
              fontWeight: 700,
              letterSpacing: '0.14em',
              textTransform: 'uppercase',
              fontFamily: 'var(--font-mono)',
              color: 'var(--sep-fg-dim)',
              marginBottom: 8,
            }}
          >
            Settings <span style={{ color: ACCENT }}>/</span> Models &amp; Gateway
          </div>
          <h1 style={{ fontSize: 22, fontWeight: 700, color: dash.text, margin: 0, letterSpacing: '-0.02em' }}>Models &amp; Gateway</h1>
          <p style={{ fontSize: 13, color: dash.textMuted, margin: '4px 0 0' }}>Gateway status, models and activity</p>
        </div>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 10, flexShrink: 0 }}>
          {snapshot?.editable ? (
            <button
              onClick={() => void runDemo(6)}
              disabled={demoRunning}
              style={{
                fontSize: 12.5,
                fontWeight: 600,
                padding: '8px 16px',
                borderRadius: 8,
                border: 'none',
                background: ACCENT,
                color: '#fff',
                cursor: demoRunning ? 'wait' : 'pointer',
                opacity: demoRunning ? 0.7 : 1,
              }}
            >
              {demoRunning ? 'Running…' : 'Generate traffic'}
            </button>
          ) : null}
          {chip ? (
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 8,
                padding: '7px 14px',
                borderRadius: 999,
                border: `1px solid ${dash.border}`,
                background: dash.card,
                fontSize: 11,
                fontWeight: 700,
                letterSpacing: '0.1em',
                textTransform: 'uppercase',
                fontFamily: 'var(--font-mono)',
                color: chip.tone === 'success' ? dash.success : chip.tone === 'danger' ? dash.danger : chip.tone === 'warning' ? dash.warning : dash.textMuted,
              }}
            >
              <span
                aria-hidden="true"
                style={{
                  width: 7,
                  height: 7,
                  borderRadius: '50%',
                  background: chip.tone === 'success' ? dash.success : chip.tone === 'danger' ? dash.danger : chip.tone === 'warning' ? dash.warning : dash.textDim,
                }}
              />
              {chip.label}
            </span>
          ) : null}
          <button
            onClick={() => void refresh()}
            aria-label="Refresh gateway data"
            title="Refresh"
            style={{
              width: 32,
              height: 32,
              borderRadius: 8,
              border: `1px solid ${dash.border}`,
              background: dash.card,
              color: dash.textMuted,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <RefreshCw size={14} style={{ animation: refreshing ? 'dash-spin 0.8s linear infinite' : undefined }} />
          </button>
        </div>
      </header>

      <style>{`
        @keyframes dash-spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
      `}</style>

      {error ? (
        <div
          style={{
            padding: '12px 14px',
            borderRadius: 12,
            fontSize: 12.5,
            color: dash.danger,
            background: 'color-mix(in srgb, var(--sep-danger) 7%, transparent)',
            border: '1px solid color-mix(in srgb, var(--sep-danger) 24%, transparent)',
            lineHeight: 1.5,
          }}
        >
          {error}
        </div>
      ) : null}

      {loading ? (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 14 }}>
          {[0, 1, 2, 3].map((i) => (
            <div key={i} style={{ height: 96, borderRadius: 14, background: dash.card, border: `1px solid ${dash.border}`, opacity: 0.6 }} />
          ))}
        </div>
      ) : null}

      {snapshot ? (
        <>
          {/* Section anchor pills */}
          <nav aria-label="Gateway page sections" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {SECTIONS.map((s) => {
              const active = activeSection === s.id;
              return (
                <button
                  key={s.id}
                  onClick={() => scrollTo(s.id)}
                  aria-current={active ? 'true' : undefined}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    padding: '5px 12px',
                    borderRadius: 999,
                    border: `1px solid ${active ? 'color-mix(in srgb, var(--sep-accent) 36%, transparent)' : dash.border}`,
                    background: active ? 'color-mix(in srgb, var(--sep-accent) 10%, transparent)' : dash.card,
                    color: active ? ACCENT : dash.textMuted,
                    fontSize: 12,
                    fontWeight: active ? 600 : 500,
                    cursor: 'pointer',
                    whiteSpace: 'nowrap',
                  }}
                >
                  <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10, opacity: 0.75 }}>{s.num}</span>
                  {s.label}
                </button>
              );
            })}
          </nav>

          {/* Stacked numbered sections */}
          {SECTIONS.map((s) => (
            <section
              key={s.id}
              id={s.id}
              ref={(el) => {
                sectionRefs.current[s.id] = el;
              }}
              style={{ scrollMarginTop: 20, display: 'flex', flexDirection: 'column', gap: 14 }}
            >
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, paddingTop: 4 }}>
                <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.14em', fontFamily: 'var(--font-mono)', color: ACCENT }}>{s.num}</span>
                <span style={{ fontSize: 10.5, fontWeight: 700, letterSpacing: '0.14em', fontFamily: 'var(--font-mono)', color: dash.textDim }}>/</span>
                <div>
                  <h2 style={{ fontSize: 16, fontWeight: 700, color: dash.text, margin: 0 }}>{s.title}</h2>
                  <p style={{ fontSize: 12, color: dash.textMuted, margin: '2px 0 0', lineHeight: 1.45 }}>{s.description}</p>
                </div>
              </div>

              {s.id === 'overview' ? <OverviewSection snapshot={snapshot} demoRunning={demoRunning} onRunDemo={() => void runDemo(6)} onOpenRoutingDetails={() => router.push('/settings/routing')} /> : null}
              {s.id === 'models' ? <ModelsSection snapshot={snapshot} /> : null}
              {s.id === 'providers' ? <ProvidersSection snapshot={snapshot} /> : null}
              {s.id === 'analytics' ? <AnalyticsSection snapshot={snapshot} /> : null}
              {s.id === 'logs' ? <LogsSection snapshot={snapshot} /> : null}
            </section>
          ))}
        </>
      ) : null}
    </div>
  );
}

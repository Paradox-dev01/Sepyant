'use client';

// ============================================================================
// [SETTINGS · ROUTING & FALLBACK] — simplified
// ============================================================================
// Structure (progressive disclosure):
//   1. Essentials  — routing preferences (preferred provider/model, automatic
//                    fallback, depth, apply), the live primary/fallback pair
//                    for chat tasks, and direct actions to add a provider/key
//                    or a model (routed to the secure BYOK surface).
//   2. On demand   — "View routing workflow" opens the existing visual
//                    workflow (reused from the gateway dashboard) in an
//                    expandable panel; nothing renders by default.
//   3. On demand   — "Advanced options" folds away the per-task chain
//                    inspector and the engine policy card.
// All engine functionality is preserved — it is simply revealed when asked
// for. Back navigation lives in the settings shell header.
// ============================================================================

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ChevronDown, KeyRound, Plus, SlidersHorizontal } from 'lucide-react';
import { C, alpha } from '@/lib/theme';
import { useGatewayData } from '@/components/gateway-dashboard/useGatewayData';
import { Badge, fmtTask, providerDisplayId } from '@/components/gateway-dashboard/ui';
import { PreferencesEditor } from '@/components/gateway-dashboard/PreferencesEditor';
import { EnginePolicyCard } from '@/components/gateway-dashboard/EnginePolicyCard';
import { RoutingSection } from '@/components/gateway-dashboard/sections/Routing';

export default function RoutingFallbackSettings({ userEmail: _userEmail }: { userEmail: string }) {
  const router = useRouter();
  const { snapshot, loading, error, savingPrefs, savePrefs } = useGatewayData();
  const [mounted, setMounted] = useState(false);
  const [workflowOpen, setWorkflowOpen] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  useEffect(() => setMounted(true), []);

  const routes = snapshot?.config?.routes ?? [];
  const chatRoute = routes.find((r) => r.taskType === 'copilot_chat');
  const chatPrimary = chatRoute?.chain[0] ?? null;
  const chatFallbacks = chatRoute?.chain.slice(1) ?? [];

  const toggleBtn = (): React.CSSProperties => ({
    alignSelf: 'flex-start',
    display: 'inline-flex',
    alignItems: 'center',
    gap: 7,
    fontSize: 12.5,
    fontWeight: 600,
    color: C.fgDim,
    background: C.surface2,
    border: `1px solid ${C.border}`,
    borderRadius: 8,
    cursor: 'pointer',
    padding: '8px 13px',
  });

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 22, maxWidth: 920 }}>
      <header>
        <h1 style={{ fontSize: 22, fontWeight: 700, color: C.fg, margin: 0, letterSpacing: '-0.02em' }}>Routing &amp; Fallback</h1>
        <p style={{ fontSize: 13, color: C.fgMuted, margin: '4px 0 0' }}>Configure which models serve your requests and how they switch on failure</p>
      </header>

      {error ? (
        <div
          style={{
            padding: '12px 14px',
            borderRadius: 12,
            fontSize: 12.5,
            color: C.danger,
            background: alpha(C.danger, 7),
            border: `1px solid ${alpha(C.danger, 24)}`,
            lineHeight: 1.5,
          }}
        >
          {error}
        </div>
      ) : null}

      {/* ---------------------------------------------------------- essentials */}
      <section aria-labelledby="routing-prefs">
        <div
          id="routing-prefs"
          style={{
            background: C.surface,
            border: `1px solid ${C.border}`,
            borderRadius: 12,
            padding: '18px 20px',
            display: 'flex',
            flexDirection: 'column',
            gap: 16,
            opacity: mounted && loading ? 0.6 : 1,
          }}
        >
          <div>
            <div style={{ fontSize: 14, fontWeight: 700, color: C.fg }}>Model setup</div>
            <div style={{ fontSize: 12, color: C.fgMuted, marginTop: 2, lineHeight: 1.45 }}>
              Pick preferred targets, decide how requests fall back on failure and apply. Changes take effect on the running gateway immediately.
            </div>
          </div>

          {snapshot ? (
            <PreferencesEditor snapshot={snapshot} savePrefs={savePrefs} savingPrefs={savingPrefs} />
          ) : (
            <div style={{ fontSize: 12.5, color: C.fgMuted }}>Loading gateway configuration…</div>
          )}

          {/* Live primary/fallback pair for chat tasks — read-only facts from
              the applied configuration, never invented. */}
          {chatPrimary ? (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                flexWrap: 'wrap',
                padding: '11px 14px',
                borderRadius: 10,
                background: C.surface2,
                border: `1px solid ${C.border}`,
              }}
            >
              <Badge tone="accent">Primary</Badge>
              <span style={{ fontSize: 12, fontFamily: 'var(--font-mono)', color: C.fg, overflowWrap: 'anywhere' }}>{chatPrimary.model}</span>
              {chatFallbacks.length > 0 ? (
                <>
                  <span aria-hidden="true" style={{ color: C.fgMuted, fontSize: 11 }}>
                    →
                  </span>
                  <Badge tone="neutral">Fallback{chatFallbacks.length > 1 ? ` ×${chatFallbacks.length}` : ''}</Badge>
                  <span style={{ fontSize: 12, fontFamily: 'var(--font-mono)', color: C.fgDim, overflowWrap: 'anywhere' }}>
                    {chatFallbacks.map((t) => t.model).join(', ')}
                  </span>
                </>
              ) : null}
              <span style={{ fontSize: 11, color: C.fgMuted, marginLeft: 'auto' }}>
                {providerDisplayId(chatPrimary.providerId)} · chat tasks
              </span>
            </div>
          ) : null}

          {/* Add provider / model — routed to the existing secure BYOK
              surface. No new model IDs or provider types are invented here. */}
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button
              onClick={() => router.push('/settings/providers')}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 7,
                fontSize: 12.5,
                fontWeight: 600,
                padding: '8px 14px',
                borderRadius: 8,
                border: `1px solid ${C.border}`,
                background: C.surface,
                color: C.fg,
                cursor: 'pointer',
              }}
              onMouseEnter={(e) => (e.currentTarget.style.background = C.surface2)}
              onMouseLeave={(e) => (e.currentTarget.style.background = C.surface)}
            >
              <KeyRound size={14} />
              Add provider / API key
            </button>
            <button
              onClick={() => router.push('/settings/providers')}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 7,
                fontSize: 12.5,
                fontWeight: 600,
                padding: '8px 14px',
                borderRadius: 8,
                border: `1px solid ${C.border}`,
                background: C.surface,
                color: C.fg,
                cursor: 'pointer',
              }}
              onMouseEnter={(e) => (e.currentTarget.style.background = C.surface2)}
              onMouseLeave={(e) => (e.currentTarget.style.background = C.surface)}
            >
              <Plus size={14} />
              Add model
            </button>
            <span style={{ fontSize: 11, color: C.fgMuted, alignSelf: 'center', lineHeight: 1.5 }}>
              Providers and models are registered securely on the server — the Providers page explains exactly how.
            </span>
          </div>
        </div>
      </section>

      {/* ---------------------------------------------- routing workflow (on demand) */}
      <section aria-labelledby="routing-workflow">
        <div id="routing-workflow" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <button
            onClick={() => setWorkflowOpen((o) => !o)}
            aria-expanded={workflowOpen}
            style={toggleBtn()}
            onMouseEnter={(e) => (e.currentTarget.style.background = alpha(C.accent, 6))}
            onMouseLeave={(e) => (e.currentTarget.style.background = C.surface2)}
          >
            View routing workflow
            <ChevronDown size={14} style={{ transform: workflowOpen ? 'rotate(180deg)' : 'none', transition: 'transform 140ms ease' }} />
          </button>
          {workflowOpen && snapshot ? (
            <div className="sb-expand" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ fontSize: 11.5, color: C.fgMuted, lineHeight: 1.5 }}>
                How a request travels through the live chains — task classification, candidate selection, retries and fallback — drawn only from data the
                gateway actually has.
              </div>
              <RoutingSection snapshot={snapshot} />
              <button
                onClick={() => setWorkflowOpen(false)}
                style={{
                  alignSelf: 'flex-start',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  fontSize: 12,
                  fontWeight: 600,
                  color: C.fgDim,
                  background: 'transparent',
                  border: 'none',
                  cursor: 'pointer',
                  padding: '4px 0',
                }}
              >
                Close workflow
                <ChevronDown size={13} style={{ transform: 'rotate(180deg)' }} />
              </button>
            </div>
          ) : null}
          {workflowOpen && !snapshot && !loading ? (
            <div style={{ border: `1px dashed ${C.muted}`, borderRadius: 10, padding: '18px 16px', fontSize: 12.5, color: C.fgMuted, textAlign: 'center' }}>
              The gateway configuration is unavailable, so there is no workflow to draw.
            </div>
          ) : null}
        </div>
      </section>

      {/* ---------------------------------------------- advanced options (on demand) */}
      <section aria-labelledby="routing-advanced">
        <div id="routing-advanced" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <button
            onClick={() => setAdvancedOpen((o) => !o)}
            aria-expanded={advancedOpen}
            style={toggleBtn()}
            onMouseEnter={(e) => (e.currentTarget.style.background = alpha(C.accent, 6))}
            onMouseLeave={(e) => (e.currentTarget.style.background = C.surface2)}
          >
            <SlidersHorizontal size={13} />
            Advanced options
            <ChevronDown size={14} style={{ transform: advancedOpen ? 'rotate(180deg)' : 'none', transition: 'transform 140ms ease' }} />
          </button>

          {advancedOpen ? (
            <div className="sb-expand" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {/* Per-task chains */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div>
                  <div style={{ fontSize: 11, fontWeight: 700, color: C.fgDim, marginBottom: 10, letterSpacing: '0.1em', textTransform: 'uppercase', fontFamily: 'var(--font-mono)' }}>
                    Task chains
                  </div>
                  <div style={{ fontSize: 12, color: C.fgMuted, lineHeight: 1.5 }}>
                    Every task the gateway serves, in execution order. The first candidate is the primary; the rest are fallbacks tried only after the retry
                    budget of the previous candidate is exhausted.
                  </div>
                </div>

                {snapshot && routes.length === 0 ? (
                  <div style={{ border: `1px dashed ${C.muted}`, borderRadius: 10, padding: '20px 16px', fontSize: 12.5, color: C.fgMuted, textAlign: 'center' }}>
                    The gateway has no routing configuration to display.
                  </div>
                ) : null}

                {routes.map((route) => {
                  const primary = route.chain[0];
                  const fallbacks = route.chain.slice(1);
                  return (
                    <div
                      key={route.taskType}
                      style={{ background: C.surface, border: `1px solid ${C.border}`, borderRadius: 12, padding: '14px 18px', display: 'flex', flexDirection: 'column', gap: 10 }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                        <span style={{ fontSize: 13.5, fontWeight: 700, color: C.fg }}>{fmtTask(route.taskType)}</span>
                        <Badge tone="accent">{route.requiredCapabilities.join(' + ') || 'text'}</Badge>
                        <span style={{ fontSize: 11, color: C.fgMuted, marginLeft: 'auto', fontFamily: 'var(--font-mono)' }}>
                          {route.retry.maxSameTargetRetries} retry · {route.retry.maxTotalAttempts} attempts · {(route.timeoutMs / 1000).toFixed(0)}s timeout
                        </span>
                      </div>

                      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                        {primary ? (
                          <div
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              gap: 10,
                              padding: '8px 12px',
                              borderRadius: 9,
                              background: alpha(C.accent, 7),
                              border: `1px solid ${alpha(C.accent, 22)}`,
                              flexWrap: 'wrap',
                            }}
                          >
                            <Badge tone="accent">Primary</Badge>
                            <span style={{ fontSize: 12, fontFamily: 'var(--font-mono)', color: C.fg, overflowWrap: 'anywhere' }}>{primary.model}</span>
                            <span style={{ fontSize: 11, color: C.fgMuted, marginLeft: 'auto' }}>
                              {providerDisplayId(primary.providerId)} · max {route.maxOutputTokens} tokens
                            </span>
                          </div>
                        ) : null}
                        {fallbacks.map((t, i) => (
                          <div
                            key={`${t.providerId}::${t.model}`}
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              gap: 10,
                              padding: '8px 12px',
                              borderRadius: 9,
                              background: C.surface2,
                              border: `1px solid ${C.border}`,
                              flexWrap: 'wrap',
                            }}
                          >
                            <Badge tone="neutral">Fallback {i + 1}</Badge>
                            <span style={{ fontSize: 12, fontFamily: 'var(--font-mono)', color: C.fg, overflowWrap: 'anywhere' }}>{t.model}</span>
                            <span style={{ fontSize: 11, color: C.fgMuted, marginLeft: 'auto' }}>{providerDisplayId(t.providerId)}</span>
                          </div>
                        ))}
                        {route.chain.length === 1 ? (
                          <div style={{ fontSize: 11.5, color: C.fgMuted, paddingLeft: 2 }}>Single-candidate route — no fallback configured for this task.</div>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Engine policy — unchanged, now folded behind advanced options */}
              {snapshot ? <EnginePolicyCard snapshot={snapshot} /> : null}
            </div>
          ) : (
            <div style={{ fontSize: 11.5, color: C.fgMuted, paddingLeft: 2, lineHeight: 1.5 }}>
              Per-task chains, retry budgets and engine policy are one click away — nothing is removed, only folded away by default.
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

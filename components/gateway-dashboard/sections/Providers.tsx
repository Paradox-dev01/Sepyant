'use client';

// ============================================================================
// [GATEWAY UI] Providers section
// ============================================================================
// Renders exactly what the gateway registry reports. This is the provider
// MONITORING surface: list, availability state and per-model connection
// detail. Provider-specific CONFIGURATION (API keys, enable/disable) lives in
// one place only — Settings → Providers (BYOK) — so the same control never
// appears twice. Nothing is drawn for data the gateway does not have.
// ============================================================================

import { Boxes, Clock, KeyRound, ShieldAlert } from 'lucide-react';
import { useRouter } from 'next/navigation';
import type { DashboardSnapshotResponse } from '@/lib/ai-gateway/client-types';
import { alpha } from '@/lib/theme';
import { ACCENT, Badge, Card, dash, providerDisplayLabel } from '../ui';

export function ProvidersSection({ snapshot }: { snapshot: DashboardSnapshotResponse }) {
  const router = useRouter();
  const providers = snapshot.status?.providers ?? [];

  if (providers.length === 0) {
    return (
      <Card style={{ padding: 20, fontSize: 13, color: dash.textMuted, lineHeight: 1.55 }}>
        {snapshot.problem ? snapshot.problem : 'No provider is registered. Configure providers via environment variables — see Providers (BYOK) in Settings.'}
      </Card>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {providers.map((p) => {
        const now = Date.now();
        return (
          <Card key={p.id} style={{ padding: '16px 18px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                <span
                  style={{
                    width: 34,
                    height: 34,
                    borderRadius: 9,
                    background: alpha(ACCENT, 10),
                    color: ACCENT,
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0,
                  }}
                >
                  <Boxes size={17} />
                </span>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 14, fontWeight: 700, color: dash.text, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    {providerDisplayLabel(p)}
                    <Badge tone={p.enabled ? 'success' : 'warning'}>{p.enabled ? 'Enabled' : 'Disabled'}</Badge>
                  </div>
                  <div style={{ fontSize: 11.5, color: dash.textMuted, fontFamily: 'var(--font-mono)', marginTop: 2 }}>
                    {p.models.length} model{p.models.length === 1 ? '' : 's'} · priority {p.priority}
                  </div>
                </div>
              </div>
              <span
                style={{
                  flexShrink: 0,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  fontSize: 12,
                  fontWeight: 600,
                  padding: '6px 12px',
                  borderRadius: 8,
                  border: `1px solid ${dash.border}`,
                  background: dash.card,
                  color: dash.text,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
                onClick={() => router.push('/settings/providers')}
                title="Configure keys and enable/disable providers in Settings → Providers (BYOK)"
              >
                <KeyRound size={13} style={{ color: dash.textMuted }} />
                Configure
              </span>
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 12 }}>
              {p.capabilities.map((cap) => (
                <Badge key={cap} tone="neutral">
                  {cap === 'image_understanding' ? 'vision' : cap === 'structured_json' ? 'JSON' : cap}
                </Badge>
              ))}
            </div>

            {/* Per-model health */}
            <div style={{ marginTop: 12, display: 'flex', flexDirection: 'column', gap: 6 }}>
              {p.models.map((m) => {
                const h = p.health.find((x) => x.model === m.id && x.providerId === p.id);
                return (
                  <div
                    key={m.id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 10,
                      padding: '8px 10px',
                      borderRadius: 9,
                      background: dash.soft,
                      border: `1px solid ${dash.border}`,
                      flexWrap: 'wrap',
                    }}
                  >
                    <span style={{ fontSize: 12, fontFamily: 'var(--font-mono)', color: dash.text, overflowWrap: 'anywhere' }}>{m.id}</span>
                    {h ? (
                      <>
                        <Badge tone={h.circuit === 'open' ? 'danger' : h.circuit === 'half_open' ? 'warning' : 'success'}>
                          {h.circuit === 'open' ? 'Circuit open' : h.circuit === 'half_open' ? 'Half-open probe' : 'Circuit closed'}
                        </Badge>
                        <span style={{ fontSize: 11, color: dash.textMuted, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          <ShieldAlert size={12} /> {h.totalFailures} fail
                        </span>
                        <span style={{ fontSize: 11, color: dash.textMuted }}>{h.totalSuccesses} ok</span>
                        {h.cooldownUntil && h.cooldownUntil > now ? (
                          <span style={{ fontSize: 11, color: dash.warning, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                            <Clock size={12} /> cooldown {Math.ceil((h.cooldownUntil - now) / 1000)}s
                          </span>
                        ) : null}
                        {h.lastFailureClass ? <Badge tone="warning">{h.lastFailureClass}</Badge> : null}
                      </>
                    ) : (
                      <span style={{ fontSize: 11, color: dash.textDim }}>no attempts yet</span>
                    )}
                  </div>
                );
              })}
            </div>
          </Card>
        );
      })}
    </div>
  );
}

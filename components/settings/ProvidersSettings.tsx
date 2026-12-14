'use client';

// ============================================================================
// [SETTINGS · PROVIDERS (BYOK)]
// ============================================================================
// Bring-your-own-key surface. Provider API keys are configured as server
// environment variables — they are never stored in the browser, never
// rendered and never sent to the client (only their presence is shown).
// Provider enablement goes through the gateway's own registry API, exactly
// like the Models & Gateway page.
// ============================================================================

import { useEffect, useState } from 'react';
import { Check, KeyRound, Lock, X } from 'lucide-react';
import { C, alpha } from '@/lib/theme';
import { useGatewayData } from '@/components/gateway-dashboard/useGatewayData';
import { Badge, Toggle } from '@/components/gateway-dashboard/ui';

export default function ProvidersSettings({
  keyStatus,
  userEmail: _userEmail,
}: {
  keyStatus: { openaiCompatible: boolean; anthropic: boolean };
  userEmail: string;
}) {
  const { snapshot, savingPrefs, savePrefs } = useGatewayData();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const providers = snapshot?.status?.providers ?? [];

  const keyRows = [
    {
      label: 'OpenAI-compatible provider',
      envVars: ['GATEWAY_OPENAI_COMPATIBLE_API_KEY', 'GATEWAY_OPENAI_COMPATIBLE_BASE_URL', 'GATEWAY_OPENAI_COMPATIBLE_MODELS'],
      configured: keyStatus.openaiCompatible,
    },
    {
      label: 'Anthropic provider',
      envVars: ['ANTHROPIC_API_KEY', 'ANTHROPIC_BASE_URL', 'ANTHROPIC_MODELS'],
      configured: keyStatus.anthropic,
    },
  ];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 26, maxWidth: 860 }}>
      <header>
        <h1 style={{ fontSize: 22, fontWeight: 700, color: C.fg, margin: 0, letterSpacing: '-0.02em' }}>Providers (BYOK)</h1>
        <p style={{ fontSize: 13, color: C.fgMuted, margin: '4px 0 0' }}>Secure key vault</p>
      </header>

      {/* Security note */}
      <div
        style={{
          display: 'flex',
          alignItems: 'flex-start',
          gap: 12,
          padding: '14px 18px',
          background: alpha(C.accent, 6),
          border: `1px solid ${alpha(C.accent, 22)}`,
          borderRadius: 12,
          fontSize: 12.5,
          color: C.fg,
          lineHeight: 1.55,
        }}
      >
        <Lock size={15} style={{ color: C.accent, flexShrink: 0, marginTop: 2 }} />
        <span>
          Keys are configured as environment variables on the server. They are never stored in the browser, never rendered in this interface and the gateway
          never logs raw credentials.
        </span>
      </div>

      {/* Key configuration */}
      <section aria-labelledby="byok-keys">
        <div id="byok-keys" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ fontSize: 11, fontWeight: 700, color: C.fgDim, letterSpacing: '0.1em', textTransform: 'uppercase', fontFamily: 'var(--font-mono)' }}>
            API key configuration
          </div>

          {keyRows.map((row) => (
            <div
              key={row.label}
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
              <span style={{ width: 34, height: 34, borderRadius: 9, background: C.surface2, color: C.fgMuted, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                <KeyRound size={16} />
              </span>
              <div style={{ flex: 1, minWidth: 200 }}>
                <div style={{ fontSize: 13.5, fontWeight: 600, color: C.fg }}>{row.label}</div>
                <div style={{ fontSize: 11, color: C.fgMuted, fontFamily: 'var(--font-mono)', marginTop: 3, overflowWrap: 'anywhere' }}>{row.envVars.join(' · ')}</div>
              </div>
              <Badge tone={row.configured ? 'success' : 'neutral'}>
                {row.configured ? (
                  <>
                    <Check size={11} /> Configured
                  </>
                ) : (
                  <>
                    <X size={11} /> Not set
                  </>
                )}
              </Badge>
            </div>
          ))}

          <div style={{ fontSize: 11.5, color: C.fgMuted, lineHeight: 1.55 }}>
            When a key is present and the gateway runs in production mode, the matching provider appears in Models &amp; Gateway with its live models and
            connection state. Without keys, the gateway serves traffic through its built-in provider — no external key is required for development.
          </div>
        </div>
      </section>

      {/* Provider enablement */}
      <section aria-labelledby="byok-enablement">
        <div
          id="byok-enablement"
          style={{ background: C.surface, border: `1px solid ${C.border}`, borderRadius: 12, padding: '18px 20px', display: 'flex', flexDirection: 'column', gap: 14 }}
        >
          <div>
            <div style={{ fontSize: 14, fontWeight: 700, color: C.fg }}>Provider enablement</div>
            <div style={{ fontSize: 12, color: C.fgMuted, marginTop: 2, lineHeight: 1.45 }}>
              Applied through the gateway&apos;s own registry. Runtime state is non-persistent; the persisted configuration stays authoritative after a restart.
            </div>
          </div>

          {mounted && providers.length === 0 ? (
            <div style={{ fontSize: 12.5, color: C.fgMuted, border: `1px dashed ${C.muted}`, borderRadius: 10, padding: '18px 16px', textAlign: 'center' }}>
              No providers are registered yet. Configure an API key above and run the gateway in production mode to register real providers.
            </div>
          ) : null}

          {providers.map((p) => (
            <Toggle
              key={p.id}
              label={p.label === 'Mock provider (frontend-only)' ? 'Built-in provider' : p.label}
              hint={`${p.models.length} model${p.models.length === 1 ? '' : 's'} · priority ${p.priority}`}
              checked={p.enabled}
              disabled={savingPrefs}
              onChange={(next) => void savePrefs({ providerEnabled: { [p.id]: next } })}
            />
          ))}
        </div>
      </section>
    </div>
  );
}

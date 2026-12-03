'use client';

// ============================================================================
// [GATEWAY DASHBOARD UI] Routing preferences editor (shared)
// ============================================================================
// The single editable routing-preferences control. Used by the Routing &
// Fallback settings page (/settings/routing). In frontend-only mode it POSTS
// to /api/gateway/settings and the wiring layer rebuilds the gateway with the
// new chains. In production mode it renders read-only — routing is
// config-as-code there.
// ============================================================================

import { useEffect, useState } from 'react';
import type { DashboardSnapshotResponse, GatewaySettingsPostBody, GatewaySettingsResponse } from '@/lib/ai-gateway/client-types';
import { ACCENT, Toggle, dash } from './ui';

function Stepper({
  value,
  min,
  max,
  onChange,
  disabled,
}: {
  value: number;
  min: number;
  max: number;
  onChange: (next: number) => void;
  disabled?: boolean;
}) {
  const btn = (label: string, delta: number): React.ReactElement => (
    <button
      type="button"
      aria-label={delta > 0 ? 'Increase' : 'Decrease'}
      disabled={disabled || value + delta < min || value + delta > max}
      onClick={() => onChange(value + delta)}
      style={{
        width: 26,
        height: 26,
        borderRadius: 7,
        border: `1px solid ${dash.border}`,
        background: dash.card,
        color: dash.text,
        fontSize: 14,
        lineHeight: 1,
        cursor: disabled ? 'not-allowed' : 'pointer',
        opacity: disabled ? 0.5 : 1,
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {label}
    </button>
  );
  return (
    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
      {btn('−', -1)}
      <span style={{ fontSize: 13, fontWeight: 700, color: dash.text, minWidth: 20, textAlign: 'center' }}>{value}</span>
      {btn('+', 1)}
    </div>
  );
}

const selectStyle: React.CSSProperties = {
  fontSize: 13,
  padding: '8px 10px',
  borderRadius: 8,
  border: `1px solid ${dash.border}`,
  background: dash.soft,
  color: dash.text,
  maxWidth: '100%',
  minWidth: 180,
};

export function PreferencesEditor({
  snapshot,
  savePrefs,
  savingPrefs,
}: {
  snapshot: DashboardSnapshotResponse;
  savePrefs: (body: GatewaySettingsPostBody) => Promise<GatewaySettingsResponse | null>;
  savingPrefs: boolean;
}) {
  const [autoFallback, setAutoFallback] = useState(snapshot.prefs.autoFallback);
  const [maxFallbacks, setMaxFallbacks] = useState(snapshot.prefs.maxFallbacks);
  const [preferredProviderId, setPreferredProviderId] = useState<string | null>(snapshot.prefs.preferredProviderId);
  const [preferredModel, setPreferredModel] = useState<string | null>(snapshot.prefs.preferredModel);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    setAutoFallback(snapshot.prefs.autoFallback);
    setMaxFallbacks(snapshot.prefs.maxFallbacks);
    setPreferredProviderId(snapshot.prefs.preferredProviderId);
    setPreferredModel(snapshot.prefs.preferredModel);
    setNotice(null);
  }, [snapshot.prefs]);

  const editable = snapshot.editable;

  const providerIds = [...new Set((snapshot.status?.providers ?? []).map((p) => p.id))];
  const modelIds = [...new Set((snapshot.config?.routes ?? []).flatMap((r) => r.chain.map((t) => t.model)))].sort();

  async function handleSave() {
    setNotice(null);
    const result = await savePrefs({
      autoFallback,
      maxFallbacks: autoFallback ? maxFallbacks : 0,
      preferredProviderId,
      preferredModel,
    } as GatewaySettingsPostBody);
    if (result) {
      setNotice(result.message || 'Routing preferences applied — the gateway was rebuilt with the new chains.');
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {!editable ? (
        <div
          style={{
            fontSize: 12,
            lineHeight: 1.5,
            color: dash.warning,
            background: 'color-mix(in srgb, var(--sep-warning) 8%, transparent)',
            border: '1px solid color-mix(in srgb, var(--sep-warning) 26%, transparent)',
            borderRadius: 10,
            padding: '10px 12px',
          }}
        >
          Preferences are read-only: in production mode routing is config-as-code (gateway configuration / environment), so this page never overrides it.
        </div>
      ) : null}

      <Toggle
        label="Automatic fallback"
        hint="When on, a failing primary hands the request to the next candidate in the chain. When off, every task is primary-only."
        checked={autoFallback}
        disabled={!editable || savingPrefs}
        onChange={setAutoFallback}
      />

      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
        <div>
          <div style={{ fontSize: 13, fontWeight: 600, color: dash.text }}>Fallback candidates per task</div>
          <div style={{ fontSize: 11.5, color: dash.textMuted, marginTop: 2 }}>How many chain entries follow the primary. Clamped to what each route defines.</div>
        </div>
        <Stepper value={maxFallbacks} min={0} max={4} onChange={setMaxFallbacks} disabled={!editable || !autoFallback || savingPrefs} />
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 14 }}>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12, fontWeight: 600, color: dash.textMuted }}>
          Preferred provider
          <select
            value={preferredProviderId ?? ''}
            disabled={!editable || savingPrefs}
            onChange={(e) => setPreferredProviderId(e.target.value || null)}
            style={{ ...selectStyle, opacity: !editable ? 0.6 : 1 }}
          >
            <option value="">None (as configured)</option>
            {providerIds.map((id) => (
              <option key={id} value={id}>
                {id}
              </option>
            ))}
          </select>
        </label>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12, fontWeight: 600, color: dash.textMuted }}>
          Preferred model
          <select
            value={preferredModel ?? ''}
            disabled={!editable || savingPrefs}
            onChange={(e) => setPreferredModel(e.target.value || null)}
            style={{ ...selectStyle, opacity: !editable ? 0.6 : 1 }}
          >
            <option value="">None (as configured)</option>
            {modelIds.map((id) => (
              <option key={id} value={id}>
                {id}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div style={{ fontSize: 11.5, color: dash.textMuted, lineHeight: 1.5 }}>
        Preferred provider / model pins move the matching target to the FRONT of each chain where it appears — they never inject models that are not already
        configured in the gateway.
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <button
          onClick={handleSave}
          disabled={!editable || savingPrefs}
          style={{
            fontSize: 13,
            fontWeight: 600,
            padding: '9px 18px',
            borderRadius: 8,
            border: 'none',
            background: ACCENT,
            color: '#fff',
            cursor: !editable || savingPrefs ? 'not-allowed' : 'pointer',
            opacity: !editable || savingPrefs ? 0.6 : 1,
          }}
        >
          {savingPrefs ? 'Applying…' : 'Apply preferences'}
        </button>
        {notice ? <span style={{ fontSize: 12, color: dash.success }}>{notice}</span> : null}
      </div>
    </div>
  );
}

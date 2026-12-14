'use client';

// ============================================================================
// [GATEWAY UI] Shared SEPYANT-theme primitives
// ============================================================================
// The gateway management surface is a native SEPYANT settings page, so every
// color comes from the app's theme tokens (app/globals.css via lib/theme.ts).
// Dark is the default theme and light is fully supported — components consume
// CSS custom properties, so no palette is duplicated here. Pure presentation;
// all gateway access goes through lib/ai-gateway/* via /api/gateway/*.
// ============================================================================

import type { CSSProperties, ReactNode } from 'react';
import { alpha } from '@/lib/theme';

export const ACCENT = 'var(--sep-accent)';

/** Token aliases kept for the section components (all theme-reactive vars). */
export const dash = {
  canvas: 'var(--sep-bg)',
  card: 'var(--sep-surface)',
  border: 'var(--sep-border)',
  borderStrong: 'var(--sep-muted)',
  text: 'var(--sep-fg)',
  textMuted: 'var(--sep-fg-muted)',
  textDim: 'var(--sep-fg-dim)',
  soft: 'var(--sep-surface2)',
  success: 'var(--sep-success)',
  warning: 'var(--sep-warning)',
  danger: 'var(--sep-danger)',
  ai: 'var(--sep-ai)',
} as const;

const TONE_BG = 12;
const TONE_BORDER = 30;

export function Badge({
  children,
  tone = 'neutral',
  style,
}: {
  children: ReactNode;
  tone?: 'neutral' | 'accent' | 'success' | 'warning' | 'danger' | 'violet';
  style?: CSSProperties;
}) {
  const tones: Record<string, CSSProperties> = {
    neutral: { background: dash.soft, color: dash.textMuted, border: `1px solid ${dash.border}` },
    accent: { background: alpha(ACCENT, TONE_BG), color: ACCENT, border: `1px solid ${alpha(ACCENT, TONE_BORDER)}` },
    success: { background: alpha(dash.success, TONE_BG), color: dash.success, border: `1px solid ${alpha(dash.success, TONE_BORDER)}` },
    warning: { background: alpha(dash.warning, TONE_BG + 2), color: dash.warning, border: `1px solid ${alpha(dash.warning, TONE_BORDER + 2)}` },
    danger: { background: alpha(dash.danger, TONE_BG), color: dash.danger, border: `1px solid ${alpha(dash.danger, TONE_BORDER)}` },
    violet: { background: alpha(dash.ai, TONE_BG), color: dash.ai, border: `1px solid ${alpha(dash.ai, TONE_BORDER)}` },
  };
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 4,
        padding: '2px 9px',
        borderRadius: 999,
        fontSize: 11,
        fontWeight: 600,
        lineHeight: '16px',
        whiteSpace: 'nowrap',
        ...tones[tone],
        ...style,
      }}
    >
      {children}
    </span>
  );
}

export function Card({
  children,
  style,
  onClick,
}: {
  children: ReactNode;
  style?: CSSProperties;
  onClick?: () => void;
}) {
  return (
    <div
      onClick={onClick}
      style={{
        background: dash.card,
        border: `1px solid ${dash.border}`,
        borderRadius: 14,
        boxShadow: '0 1px 2px rgba(0,0,0,0.2), 0 6px 24px rgba(0,0,0,0.12)',
        ...style,
      }}
    >
      {children}
    </div>
  );
}

export function StatCard({
  label,
  value,
  sub,
  tone,
  icon,
}: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  tone?: 'success' | 'warning' | 'danger' | 'neutral' | 'accent';
  icon?: ReactNode;
}) {
  const toneColor =
    tone === 'success' ? dash.success : tone === 'warning' ? dash.warning : tone === 'danger' ? dash.danger : tone === 'accent' ? ACCENT : dash.text;
  return (
    <Card style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <span style={{ fontSize: 12, fontWeight: 600, color: dash.textMuted, letterSpacing: '0.01em' }}>{label}</span>
        {icon ? <span style={{ color: dash.textDim, display: 'inline-flex' }}>{icon}</span> : null}
      </div>
      <div style={{ fontSize: 26, fontWeight: 700, color: toneColor, lineHeight: 1.1, overflowWrap: 'anywhere' }}>{value}</div>
      {sub ? <div style={{ fontSize: 11.5, color: dash.textMuted, lineHeight: 1.45 }}>{sub}</div> : null}
    </Card>
  );
}

export function Toggle({
  checked,
  onChange,
  label,
  disabled,
  hint,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  disabled?: boolean;
  hint?: string;
}) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, minWidth: 0 }}>
      <div style={{ minWidth: 0 }}>
        <div style={{ fontSize: 13, fontWeight: 600, color: dash.text }}>{label}</div>
        {hint ? <div style={{ fontSize: 11.5, color: dash.textMuted, marginTop: 2, lineHeight: 1.4 }}>{hint}</div> : null}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        style={{
          flexShrink: 0,
          width: 40,
          height: 22,
          borderRadius: 999,
          border: 'none',
          cursor: disabled ? 'not-allowed' : 'pointer',
          background: checked ? ACCENT : dash.borderStrong,
          opacity: disabled ? 0.5 : 1,
          position: 'relative',
          transition: 'background 0.15s ease',
        }}
      >
        <span
          style={{
            position: 'absolute',
            top: 2,
            left: checked ? 20 : 2,
            width: 18,
            height: 18,
            borderRadius: '50%',
            background: '#fff',
            boxShadow: '0 1px 3px rgba(0,0,0,0.35)',
            transition: 'left 0.15s ease',
          }}
        />
      </button>
    </div>
  );
}

export function BarList({
  items,
  emptyLabel = 'No data yet',
}: {
  items: { label: string; value: number; hint?: string; danger?: boolean }[];
  emptyLabel?: string;
}) {
  const max = Math.max(1, ...items.map((i) => i.value));
  if (items.length === 0) {
    return <div style={{ fontSize: 12, color: dash.textDim, padding: '10px 0' }}>{emptyLabel}</div>;
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {items.map((item) => (
        <div key={item.label} style={{ minWidth: 0 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginBottom: 4 }}>
            <span style={{ fontSize: 12, color: dash.text, fontWeight: 500, overflowWrap: 'anywhere' }}>{item.label}</span>
            <span style={{ fontSize: 12, color: dash.textMuted, whiteSpace: 'nowrap' }}>
              {item.value}
              {item.hint ? ` · ${item.hint}` : ''}
            </span>
          </div>
          <div style={{ height: 6, borderRadius: 999, background: dash.soft, overflow: 'hidden' }}>
            <div
              style={{
                height: '100%',
                width: `${Math.max(3, (item.value / max) * 100)}%`,
                borderRadius: 999,
                background: item.danger ? dash.danger : ACCENT,
                transition: 'width 0.3s ease',
              }}
            />
          </div>
        </div>
      ))}
    </div>
  );
}

export function SectionCard({
  title,
  description,
  right,
  children,
  style,
}: {
  title: string;
  description?: string;
  right?: ReactNode;
  children: ReactNode;
  style?: CSSProperties;
}) {
  return (
    <Card style={{ padding: '18px 20px', ...style }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, marginBottom: 14 }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 14, fontWeight: 700, color: dash.text }}>{title}</div>
          {description ? <div style={{ fontSize: 12, color: dash.textMuted, marginTop: 2, lineHeight: 1.45 }}>{description}</div> : null}
        </div>
        {right}
      </div>
      {children}
    </Card>
  );
}

export function EmptyState({ title, body, action }: { title: string; body: string; action?: ReactNode }) {
  return (
    <div
      style={{
        border: `1px dashed ${dash.borderStrong}`,
        borderRadius: 12,
        padding: '28px 20px',
        textAlign: 'center',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: 8,
      }}
    >
      <div style={{ fontSize: 13.5, fontWeight: 700, color: dash.text }}>{title}</div>
      <div style={{ fontSize: 12, color: dash.textMuted, maxWidth: 420, lineHeight: 1.5 }}>{body}</div>
      {action}
    </div>
  );
}

// ---------------------------------------------------------------- helpers --

/**
 * Display label for a registered provider. The built-in development adapter is
 * presented by what it is — the gateway's own provider — without development
 * scaffolding language on the surface.
 */
export function providerDisplayLabel(provider: { id: string; label: string; kind: 'mock' | 'real' }): string {
  return provider.kind === 'mock' ? 'Built-in provider' : provider.label;
}

/** Compact provider id for data rows (logs, model targets). */
export function providerDisplayId(providerId: string, kind?: 'mock' | 'real'): string {
  return kind === 'mock' || providerId === 'mock' ? 'built-in' : providerId;
}

/** 'copilot_chat' → 'Copilot chat' — display formatting only, ids unchanged. */
export function fmtTask(taskType: string): string {
  const words = taskType.split('_').filter(Boolean);
  return words.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

export function fmtPct(rate: number): string {
  return `${(rate * 100).toFixed(1)}%`;
}

export function fmtTime(ts: number): string {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

export function shortId(id: string): string {
  return id.length > 14 ? `${id.slice(0, 11)}…` : id;
}

export function truncate(text: string, max = 90): string {
  const single = text.replace(/\s+/g, ' ').trim();
  return single.length > max ? `${single.slice(0, max)}…` : single;
}

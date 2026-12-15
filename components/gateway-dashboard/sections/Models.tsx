'use client';

// ============================================================================
// [GATEWAY UI] Models section
// ============================================================================
// One row per (provider, model) the gateway actually has registered, with the
// model's PRIMARY / FALLBACK designation computed from the live routing config
// and its availability from the gateway's health registry. No model IDs are
// invented here — if nothing is registered, the table is empty.
// ============================================================================

import { Layers } from 'lucide-react';
import type { DashboardSnapshotResponse } from '@/lib/ai-gateway/client-types';
import { deriveModelRows } from '../derive';
import { Badge, Card, EmptyState, dash, providerDisplayLabel } from '../ui';

export function ModelsSection({ snapshot }: { snapshot: DashboardSnapshotResponse }) {
  const rows = deriveModelRows(snapshot);

  if (rows.length === 0) {
    return (
      <EmptyState
        title="No models registered"
        body={
          snapshot.problem
            ? snapshot.problem
            : 'The gateway has no provider registered. Configure providers via environment variables to populate this table.'
        }
      />
    );
  }

  const capTone = (cap: string) =>
    cap === 'image_understanding' ? 'violet' : cap === 'structured_json' ? 'accent' : cap === 'streaming' ? 'warning' : 'neutral';

  const providerCount = new Set(rows.map((r) => r.providerId)).size;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ fontSize: 12.5, color: dash.textMuted, lineHeight: 1.5 }}>
        {rows.length} model{rows.length === 1 ? '' : 's'} across {providerCount} provider{providerCount === 1 ? '' : 's'} registered in the gateway. Primary and
        fallback roles come from the live routing chains (configure them under Routing &amp; Fallback).
      </div>

      <Card style={{ overflow: 'hidden' }}>
        {/* Header */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'minmax(220px, 2.2fr) minmax(120px, 1fr) minmax(150px, 1.4fr) minmax(150px, 1.6fr) minmax(140px, 1.2fr)',
            gap: 12,
            padding: '10px 16px',
            borderBottom: `1px solid ${dash.border}`,
            background: dash.soft,
            fontSize: 11,
            fontWeight: 700,
            textTransform: 'uppercase',
            letterSpacing: '0.05em',
            color: dash.textMuted,
          }}
        >
          <span>Model</span>
          <span>Provider</span>
          <span>Capabilities</span>
          <span>Role in routing</span>
          <span>Availability</span>
        </div>

        {rows.map((row) => (
          <div
            key={`${row.providerId}::${row.model}`}
            style={{
              display: 'grid',
              gridTemplateColumns: 'minmax(220px, 2.2fr) minmax(120px, 1fr) minmax(150px, 1.4fr) minmax(150px, 1.6fr) minmax(140px, 1.2fr)',
              gap: 12,
              padding: '12px 16px',
              borderBottom: `1px solid ${dash.border}`,
              alignItems: 'start',
            }}
          >
            {/* Model */}
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 12.5, fontWeight: 600, color: dash.text, fontFamily: 'var(--font-mono)', overflowWrap: 'anywhere' }}>{row.model}</div>
              {!row.enabled ? (
                <div style={{ marginTop: 4 }}>
                  <Badge tone="warning">Provider disabled</Badge>
                </div>
              ) : null}
            </div>
            {/* Provider */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
              <span style={{ fontSize: 12.5, color: dash.text, fontWeight: 500 }}>{providerDisplayLabel({ id: row.providerId, label: row.providerLabel, kind: row.kind })}</span>
            </div>
            {/* Capabilities */}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
              {row.capabilities.map((cap) => (
                <Badge key={cap} tone={capTone(cap)}>
                  {cap === 'image_understanding' ? 'vision' : cap === 'structured_json' ? 'JSON' : cap}
                </Badge>
              ))}
            </div>
            {/* Role */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
              {row.primaryFor.length > 0 ? (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                  {row.primaryFor.map((task) => (
                    <Badge key={task} tone="accent">
                      Primary · {task.replace(/_/g, ' ')}
                    </Badge>
                  ))}
                </div>
              ) : null}
              {row.fallbackFor.length > 0 ? (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                  {row.fallbackFor.map((f) => (
                    <Badge key={f.task} tone="neutral">
                      Fallback {f.position} · {f.task.replace(/_/g, ' ')}
                    </Badge>
                  ))}
                </div>
              ) : null}
              {row.primaryFor.length === 0 && row.fallbackFor.length === 0 ? (
                <span style={{ fontSize: 11.5, color: dash.textDim }}>Registered, not referenced by any route</span>
              ) : null}
            </div>
            {/* Availability */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
              <Badge
                tone={
                  row.availability.state === 'available'
                    ? 'success'
                    : row.availability.state === 'cooldown' || row.availability.state === 'circuit-open'
                      ? 'warning'
                      : 'neutral'
                }
              >
                {row.availability.state === 'circuit-open'
                  ? 'Circuit open'
                  : row.availability.state === 'cooldown'
                    ? 'Cooldown'
                    : row.availability.state === 'available'
                      ? 'Available'
                      : 'Idle'}
              </Badge>
              <span style={{ fontSize: 11, color: dash.textMuted, lineHeight: 1.4 }}>{row.availability.detail}</span>
            </div>
          </div>
        ))}
      </Card>

      <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: dash.textMuted }}>
        <Layers size={14} style={{ color: dash.textDim, flexShrink: 0 }} />
        Availability reflects the gateway&apos;s in-process health registry. It resets when the server restarts.
      </div>
    </div>
  );
}

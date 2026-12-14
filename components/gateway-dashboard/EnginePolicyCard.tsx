'use client';

// ============================================================================
// [GATEWAY UI] Engine policy card (shared)
// ============================================================================
// Summary of how the gateway retries, recovers and protects targets. Values
// come from the running gateway (config report + options) — nothing is
// hard-coded for display. Used by the gateway Fallback section and the
// Routing & Fallback settings page.
// ============================================================================

import type { DashboardSnapshotResponse } from '@/lib/ai-gateway/client-types';
import { Card, dash } from './ui';

export function EnginePolicyCard({ snapshot }: { snapshot: DashboardSnapshotResponse }) {
  const options = snapshot.options;
  const retry = (snapshot.config?.routes ?? [])[0]?.retry;

  const policyRows: [string, string][] = [
    ['Retry policy', retry ? `${retry.maxSameTargetRetries} same-target retry, ${retry.maxTotalAttempts} total attempt budget` : '—'],
    ['Backoff', retry ? `${retry.backoffBaseMs} ms base, capped at ${retry.backoffCapMs} ms (honors Retry-After)` : '—'],
    [
      'Ambiguous timeouts',
      retry?.allowFallbackOnAmbiguousTimeout
        ? 'Fallback allowed (explicitly configured per task)'
        : 'Never repeated on the same target; fallback disabled to avoid duplicate billable generations',
    ],
    ['Rate limit', options ? `${options.rateLimitPerMinute} requests/min, burst ${options.rateLimitBurst}` : '—'],
    ['Cooldown', 'Targets that fail enter a short cooldown before being considered again — cooldown skips are recorded in Logs.'],
    ['Circuit breakers', 'Repeated failures open a per-model circuit; it re-probes (half-open) before returning to service.'],
    ['Usage records', 'In-memory via the gateway pluggable UsageTracker — a durable tracker can be swapped in without UI changes.'],
  ];

  return (
    <Card style={{ padding: '6px 20px 14px' }}>
      <div style={{ padding: '14px 0 6px', fontSize: 14, fontWeight: 700, color: dash.text }}>Engine policy</div>
      <div style={{ padding: '0 0 10px', fontSize: 12, color: dash.textMuted, lineHeight: 1.5 }}>
        How the gateway retries, recovers and protects targets. These policies are part of the gateway configuration.
      </div>
      {policyRows.map(([k, v]) => (
        <div
          key={k}
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            gap: 14,
            padding: '11px 0',
            borderTop: `1px solid ${dash.border}`,
            alignItems: 'baseline',
          }}
        >
          <span style={{ fontSize: 12.5, color: dash.textMuted, flexShrink: 0 }}>{k}</span>
          <span style={{ fontSize: 12.5, color: dash.text, textAlign: 'right', overflowWrap: 'anywhere', maxWidth: '70%' }}>{v}</span>
        </div>
      ))}
    </Card>
  );
}

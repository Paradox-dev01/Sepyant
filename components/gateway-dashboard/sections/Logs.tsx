'use client';

// ============================================================================
// [GATEWAY UI] Logs section
// ============================================================================
// Per-request groups built from the gateway's real attempt records. A request
// shows the FALLBACK badge when its first attempt failed and a later attempt
// succeeded on a different target — computed, not asserted.
// ============================================================================

import { useState } from 'react';
import type { DashboardSnapshotResponse } from '@/lib/ai-gateway/client-types';
import { groupLogEntries } from '../derive';
import { Badge, Card, EmptyState, dash, fmtTask, fmtTime, shortId, providerDisplayId } from '../ui';

type Filter = 'all' | 'failures' | 'fallbacks';

export function LogsSection({ snapshot }: { snapshot: DashboardSnapshotResponse }) {
  const [filter, setFilter] = useState<Filter>('all');
  const groups = groupLogEntries(snapshot.entries);
  const providerKindById = new Map((snapshot.status?.providers ?? []).map((p) => [p.id, p.kind] as const));

  const filtered = groups.filter((g) => {
    if (filter === 'failures') return g.finalOutcome === 'failure';
    if (filter === 'fallbacks') return g.fallbackUsed;
    return true;
  });

  if (groups.length === 0) {
    return (
      <EmptyState
        title="No request records yet"
        body="Every gateway request leaves an attempt trail here: which target was tried, what failed, what was skipped (cooldown / circuit), and which candidate finally served the response. Generate traffic from the top of this page to populate real records."
      />
    );
  }

  const chip = (f: Filter, label: string, count: number): React.ReactElement => (
    <button
      onClick={() => setFilter(f)}
      style={{
        fontSize: 12,
        fontWeight: 600,
        padding: '6px 12px',
        borderRadius: 999,
        border: `1px solid ${filter === f ? 'color-mix(in srgb, var(--sep-accent) 36%, transparent)' : dash.border}`,
        background: filter === f ? 'color-mix(in srgb, var(--sep-accent) 10%, transparent)' : dash.card,
        color: filter === f ? 'var(--sep-accent)' : dash.textMuted,
        cursor: 'pointer',
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
      }}
    >
      {label}
      <span style={{ fontSize: 10.5, opacity: 0.8 }}>{count}</span>
    </button>
  );

  const failureCount = groups.filter((g) => g.finalOutcome === 'failure').length;
  const fallbackCount = groups.filter((g) => g.fallbackUsed).length;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        {chip('all', 'All requests', groups.length)}
        {chip('failures', 'Failed requests', failureCount)}
        {chip('fallbacks', 'Fallback events', fallbackCount)}
        <span style={{ fontSize: 11.5, color: dash.textMuted, marginLeft: 'auto' }}>
          {snapshot.totalEntries} attempts across {groups.length} requests
        </span>
      </div>

      {filtered.length === 0 ? (
        <EmptyState title="Nothing matches this filter" body="Try another filter, or generate traffic to exercise failure and fallback paths." />
      ) : (
        filtered.slice(0, 40).map((g) => (
          <Card key={g.requestId} style={{ overflow: 'hidden' }}>
            {/* Group header */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                padding: '10px 14px',
                background: dash.soft,
                borderBottom: `1px solid ${dash.border}`,
                flexWrap: 'wrap',
              }}
            >
              <span style={{ fontSize: 12, fontFamily: 'var(--font-mono)', color: dash.text }}>{shortId(g.requestId)}</span>
              <span style={{ fontSize: 12, fontWeight: 600, color: dash.text }}>{fmtTask(g.taskType)}</span>
              {g.finalOutcome === 'success' ? <Badge tone="success">delivered</Badge> : <Badge tone="danger">failed</Badge>}
              {g.fallbackUsed ? <Badge tone="violet">fallback used</Badge> : null}
              <span style={{ fontSize: 11, color: dash.textMuted, marginLeft: 'auto', display: 'inline-flex', gap: 12 }}>
                <span>{fmtTime(g.lastAt)}</span>
                <span>
                  {g.attempts.length} attempt{g.attempts.length === 1 ? '' : 's'}
                </span>
                <span>{g.totalLatency} ms</span>
                <span>{g.totalTokens} tok</span>
              </span>
            </div>

            {/* Attempt rows — positions derived from tracker insertion order */}
            {g.attempts.map((a, idx) => (
              <div
                key={a.seq}
                style={{
                  display: 'flex',
                  alignItems: 'baseline',
                  gap: 12,
                  padding: '8px 14px',
                  borderBottom: `1px solid ${dash.border}`,
                  fontSize: 12,
                  flexWrap: 'wrap',
                }}
              >
                <span style={{ color: dash.textDim, fontSize: 11, width: 26, flexShrink: 0 }}>#{idx + 1}</span>
                <span style={{ fontFamily: 'var(--font-mono)', color: dash.text, overflowWrap: 'anywhere' }}>
                  {providerDisplayId(a.providerId, providerKindById.get(a.providerId))}/{a.model}
                </span>
                {a.outcome === 'success' ? (
                  <Badge tone="success">success</Badge>
                ) : (
                  <Badge tone="danger">{a.failureClass ?? 'failure'}</Badge>
                )}
                <span style={{ fontSize: 11, color: dash.textMuted, marginLeft: 'auto', whiteSpace: 'nowrap' }}>
                  {fmtTime(a.at)} · {a.latencyMs} ms · {a.tokensUsed} tok
                </span>
              </div>
            ))}
          </Card>
        ))
      )}
    </div>
  );
}

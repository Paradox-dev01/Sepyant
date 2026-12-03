'use client';

// ============================================================================
// [GATEWAY UI] Analytics section
// ============================================================================
// Aggregates come from the gateway usage tracker (one entry per attempt).
// No traffic → honest empty states; no cost anywhere (tokens only).
// ============================================================================

import type { DashboardSnapshotResponse } from '@/lib/ai-gateway/client-types';
import { Badge, BarList, Card, EmptyState, dash, fmtPct, fmtTask, fmtTime, shortId, providerDisplayId } from '../ui';

export function AnalyticsSection({ snapshot }: { snapshot: DashboardSnapshotResponse }) {
  const usage = snapshot.usage;
  const entries = snapshot.entries;
  const hasTraffic = (usage?.totalRequests ?? 0) > 0;

  if (!hasTraffic) {
    return (
      <EmptyState
        title="No usage recorded yet"
        body="Analytics are computed from real gateway attempts, including retries and fallbacks. Generate traffic from the top of this page, or route requests through the gateway, and this section fills up with actual data."
      />
    );
  }

  const successRate = usage?.successRate ?? 0;
  const history = entries.slice(0, 30);
  const providerKindById = new Map((snapshot.status?.providers ?? []).map((p) => [p.id, p.kind] as const));

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Summary strip */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12 }}>
        {[
          { label: 'Requests', value: String(usage?.totalRequests ?? 0) },
          { label: 'Success rate', value: fmtPct(successRate) },
          { label: 'Failures', value: String(usage?.totalFailures ?? 0) },
          { label: 'Avg latency', value: `${usage?.avgLatencyMs ?? 0} ms` },
          { label: 'Tokens', value: String(usage?.tokensUsed ?? 0) },
        ].map((s) => (
          <Card key={s.label} style={{ padding: '12px 16px' }}>
            <div style={{ fontSize: 11.5, color: dash.textMuted, fontWeight: 600 }}>{s.label}</div>
            <div style={{ fontSize: 20, fontWeight: 700, color: dash.text, marginTop: 2 }}>{s.value}</div>
          </Card>
        ))}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 14 }}>
        <Card style={{ padding: '16px 18px' }}>
          <div style={{ fontSize: 13.5, fontWeight: 700, color: dash.text, marginBottom: 10 }}>Requests by task</div>
          <BarList items={(usage?.byTask ?? []).map((s) => ({ label: fmtTask(s.key), value: s.requests, hint: `${s.failures} failed` }))} />
        </Card>
        <Card style={{ padding: '16px 18px' }}>
          <div style={{ fontSize: 13.5, fontWeight: 700, color: dash.text, marginBottom: 10 }}>Requests by provider</div>
          <BarList
            items={(usage?.byProvider ?? []).map((s) => ({
              label: providerDisplayId(s.key, providerKindById.get(s.key)),
              value: s.requests,
              hint: `avg ${s.avgLatencyMs} ms`,
            }))}
          />
        </Card>
        <Card style={{ padding: '16px 18px' }}>
          <div style={{ fontSize: 13.5, fontWeight: 700, color: dash.text, marginBottom: 10 }}>Requests by model</div>
          <BarList items={(usage?.byModel ?? []).map((s) => ({ label: s.key, value: s.requests, hint: `${s.tokensUsed} tok` }))} />
        </Card>
        <Card style={{ padding: '16px 18px' }}>
          <div style={{ fontSize: 13.5, fontWeight: 700, color: dash.text, marginBottom: 10 }}>Failure classes</div>
          <BarList
            items={(usage?.byFailureClass ?? []).map((s) => ({ label: s.key, value: s.requests, hint: `${s.failures} events`, danger: true }))}
            emptyLabel="No failures recorded."
          />
        </Card>
      </div>

      {/* Attempt history */}
      <Card style={{ overflow: 'hidden' }}>
        <div style={{ padding: '14px 16px 10px', display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
          <div style={{ fontSize: 13.5, fontWeight: 700, color: dash.text }}>Attempt history</div>
          <div style={{ fontSize: 11.5, color: dash.textMuted }}>
            latest {history.length} of {snapshot.totalEntries} entries
          </div>
        </div>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 640 }}>
            <thead>
              <tr style={{ background: dash.soft }}>
                {['Time', 'Request', 'Task', 'Target', 'Outcome', 'Latency', 'Tokens'].map((h) => (
                  <th
                    key={h}
                    style={{
                      textAlign: 'left',
                      fontSize: 11,
                      fontWeight: 700,
                      textTransform: 'uppercase',
                      letterSpacing: '0.05em',
                      color: dash.textMuted,
                      padding: '8px 12px',
                      borderBottom: `1px solid ${dash.border}`,
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {history.map((e) => (
                <tr key={e.seq} style={{ borderBottom: `1px solid ${dash.border}` }}>
                  <td style={{ padding: '8px 12px', fontSize: 12, color: dash.textMuted, whiteSpace: 'nowrap' }}>{fmtTime(e.at)}</td>
                  <td style={{ padding: '8px 12px', fontSize: 11.5, color: dash.textMuted, fontFamily: 'var(--font-mono)' }}>{shortId(e.requestId)}</td>
                  <td style={{ padding: '8px 12px', fontSize: 12, color: dash.text, whiteSpace: 'nowrap' }}>{fmtTask(e.taskType)}</td>
                  <td style={{ padding: '8px 12px', fontSize: 12, color: dash.text, fontFamily: 'var(--font-mono)', overflowWrap: 'anywhere' }}>
                    {providerDisplayId(e.providerId, providerKindById.get(e.providerId))}/{e.model}
                  </td>
                  <td style={{ padding: '8px 12px' }}>
                    {e.outcome === 'success' ? (
                      <Badge tone="success">success</Badge>
                    ) : (
                      <Badge tone="danger">{e.failureClass ?? 'failure'}</Badge>
                    )}
                  </td>
                  <td style={{ padding: '8px 12px', fontSize: 12, color: dash.textMuted, whiteSpace: 'nowrap' }}>{e.latencyMs} ms</td>
                  <td style={{ padding: '8px 12px', fontSize: 12, color: dash.textMuted }}>{e.tokensUsed}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {entries.some((e) => e.outcome === 'failure' && e.failureClass === 'content_policy') ? (
          <div style={{ padding: '10px 16px', fontSize: 11.5, color: dash.warning, borderTop: `1px solid ${dash.border}` }}>
            Content-policy failures terminate immediately — fallback never bypasses provider usage restrictions.
          </div>
        ) : null}
      </Card>
    </div>
  );
}

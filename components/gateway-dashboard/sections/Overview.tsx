'use client';

// ============================================================================
// [GATEWAY UI] Overview section
// ============================================================================
// Every number is read from the gateway's own usage tracker / health registry.
// Where there is no traffic yet, an honest empty state is shown — statistics
// are never invented. Cost is never simulated: the gateway tracks tokens only.
// ============================================================================

import { Activity, CheckCircle2, Clock, Coins, GitBranch, GaugeCircle, Layers } from 'lucide-react';
import type { DashboardSnapshotResponse } from '@/lib/ai-gateway/client-types';
import { countFallbackEvents, deriveGatewayHealth } from '../derive';
import { ACCENT, Badge, BarList, Card, EmptyState, SectionCard, StatCard, dash, fmtPct, fmtTask } from '../ui';

export function OverviewSection({
  snapshot,
  demoRunning,
  onRunDemo,
  onOpenRoutingDetails,
}: {
  snapshot: DashboardSnapshotResponse;
  demoRunning: boolean;
  onRunDemo: () => void;
  /** Opens the Routing & Fallback page — the single location for routing
      configuration. Technical detail is reachable, never duplicated here. */
  onOpenRoutingDetails: () => void;
}) {
  const usage = snapshot.usage;
  const health = deriveGatewayHealth(snapshot);
  const fallbackEvents = countFallbackEvents(snapshot);
  const canGenerate = snapshot.editable;

  const healthTone = health.state === 'operational' ? 'success' : health.state === 'offline' ? 'danger' : health.state === 'no-traffic' ? 'neutral' : 'warning';

  const byFailureClass = (usage?.byFailureClass ?? []).map((s) => ({
    label: s.key,
    value: s.requests,
    danger: true,
  }));

  const generateButton = canGenerate ? (
    <button
      onClick={onRunDemo}
      disabled={demoRunning}
      style={{
        marginTop: 6,
        fontSize: 13,
        fontWeight: 600,
        padding: '9px 18px',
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
  ) : null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {snapshot.problem ? (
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
          <strong>Gateway is not running:</strong> {snapshot.problem}
        </div>
      ) : null}

      {/* Stat cards */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 14 }}>
        <StatCard label="Gateway health" value={health.label} sub={health.detail} tone={healthTone} icon={<GaugeCircle size={16} />} />
        <StatCard
          label="Requests"
          value={usage?.totalRequests ?? 0}
          sub="One record per gateway attempt, retries and fallbacks included"
          icon={<Activity size={16} />}
        />
        <StatCard
          label="Success rate"
          value={usage && usage.totalRequests > 0 ? fmtPct(usage.successRate) : '—'}
          sub={usage && usage.totalRequests > 0 ? `${usage.totalFailures} failed attempt${usage.totalFailures === 1 ? '' : 's'}` : 'No traffic yet'}
          tone={usage && usage.totalRequests > 0 ? (usage.successRate >= 0.9 ? 'success' : 'warning') : 'neutral'}
          icon={<CheckCircle2 size={16} />}
        />
        <StatCard
          label="Avg latency"
          value={usage && usage.totalRequests > 0 ? `${usage.avgLatencyMs} ms` : '—'}
          sub="Mean per-attempt duration"
          icon={<Clock size={16} />}
        />
        <StatCard label="Tokens used" value={usage?.tokensUsed ?? 0} sub="Reported by providers per attempt" icon={<Layers size={16} />} />
        <StatCard label="Fallback events" value={fallbackEvents} sub="Requests rescued by a later chain candidate" icon={<GitBranch size={16} />} />
        <StatCard
          label="Cost"
          value="Not tracked"
          sub="The gateway records token usage only — no pricing data is connected, so no cost is displayed."
          icon={<Coins size={16} />}
        />
      </div>

      {/* Honest empty state while there is no traffic */}
      {canGenerate && (usage?.totalRequests ?? 0) === 0 ? (
        <SectionCard title="No traffic recorded yet" description="Overview, analytics and logs fill up from actual gateway requests.">
          <EmptyState
            title="Nothing to report yet"
            body="Generate a batch of requests to see the routing and fallback engine at work — retry, backoff, fallback and recovery paths all run for real. Statistics appear only once traffic exists."
            action={generateButton}
          />
        </SectionCard>
      ) : null}

      {/* Failure classes mini-chart */}
      <SectionCard title="Failure classes" description="Requests grouped by the gateway's normalized failure taxonomy.">
        <BarList items={byFailureClass} emptyLabel="No failed attempts recorded — nothing to classify." />
      </SectionCard>

      {/* Provider quick glance */}
      <SectionCard title="Providers at a glance" description="Live from the gateway registry — full detail under Providers.">
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
          {(snapshot.status?.providers ?? []).map((p) => (
            <Card key={p.id} style={{ padding: '10px 14px', display: 'flex', alignItems: 'center', gap: 10, boxShadow: 'none' }}>
              <span
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: '50%',
                  background: p.enabled ? dash.success : dash.textDim,
                  flexShrink: 0,
                }}
              />
              <span style={{ fontSize: 13, fontWeight: 600, color: dash.text }}>{p.label === 'Mock provider (frontend-only)' ? 'Built-in provider' : p.label}</span>
              <Badge tone={p.enabled ? 'success' : 'neutral'}>{p.enabled ? 'Enabled' : 'Disabled'}</Badge>
              <span style={{ fontSize: 11.5, color: dash.textMuted }}>
                {p.models.length} model{p.models.length === 1 ? '' : 's'}
              </span>
            </Card>
          ))}
        </div>
      </SectionCard>

      {/* Task coverage */}
      {(snapshot.config?.routes ?? []).length > 0 ? (
        <SectionCard
          title="Task coverage"
          description="Tasks the gateway can serve, with the primary target of each route."
          right={
            <button
              onClick={onOpenRoutingDetails}
              title="Open Routing & Fallback for the full task rules, workflow and engine policy"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                flexShrink: 0,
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
            >
              View Details
            </button>
          }
        >
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {(snapshot.config?.routes ?? []).map((r) => (
              <span
                key={r.taskType}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 8,
                  padding: '6px 12px',
                  borderRadius: 999,
                  border: `1px solid ${dash.border}`,
                  background: dash.soft,
                  fontSize: 12,
                  color: dash.text,
                }}
              >
                <span style={{ fontWeight: 600 }}>{fmtTask(r.taskType)}</span>
                <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: dash.textMuted, overflowWrap: 'anywhere' }}>{r.chain[0]?.model}</span>
              </span>
            ))}
          </div>
        </SectionCard>
      ) : null}
    </div>
  );
}

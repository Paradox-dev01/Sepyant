'use client';

// ============================================================================
// [GATEWAY UI] Routing section — visual routing workflow
// ============================================================================
// Mounted on /settings/routing behind the "View routing workflow" button
// (hidden until requested). Left: every task route the gateway actually has
// (from configReport). Right: the connected workflow diagram for the selected
// task — incoming request → task classification → candidate selection →
// primary → fallbacks → success / error. Node labels come from the LIVE
// chain; nothing is drawn for data the gateway does not have.
// ============================================================================

import { useState } from 'react';
import {
  ArrowDown,
  Check,
  Cpu,
  GitBranch,
  Globe,
  Repeat,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { DashboardSnapshotResponse } from '@/lib/ai-gateway/client-types';
import type { RedactedRouteReport } from '@/lib/gateway-core';
import { ACCENT, Badge, Card, dash, fmtTask, providerDisplayId } from '../ui';

// ------------------------------------------------------------------ nodes --

function FlowNode({
  icon,
  title,
  subtitle,
  tone = 'default',
  badge,
  width = 250,
}: {
  icon: React.ReactNode;
  title: string;
  subtitle: string;
  tone?: 'default' | 'success' | 'danger' | 'accent';
  badge?: React.ReactNode;
  width?: number | string;
}) {
  const iconBg =
    tone === 'success'
      ? 'color-mix(in srgb, var(--sep-success) 12%, transparent)'
      : tone === 'danger'
        ? 'color-mix(in srgb, var(--sep-danger) 11%, transparent)'
        : tone === 'accent'
          ? 'color-mix(in srgb, var(--sep-accent) 11%, transparent)'
          : dash.soft;
  const iconColor = tone === 'success' ? dash.success : tone === 'danger' ? dash.danger : tone === 'accent' ? ACCENT : dash.textMuted;
  const borderColor = tone === 'default' ? dash.border : `color-mix(in srgb, ${iconColor} 34%, transparent)`;
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        padding: '10px 12px',
        borderRadius: 12,
        background: dash.card,
        border: `1px solid ${borderColor}`,
        boxShadow: '0 1px 2px rgba(0,0,0,0.2)',
        width,
        maxWidth: '100%',
        minWidth: 0,
      }}
    >
      <span
        style={{
          width: 34,
          height: 34,
          borderRadius: 9,
          background: iconBg,
          color: iconColor,
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          flexShrink: 0,
        }}
      >
        {icon}
      </span>
      <span style={{ display: 'flex', flexDirection: 'column', gap: 1, minWidth: 0, flex: 1 }}>
        <span style={{ fontSize: 12.5, fontWeight: 600, color: dash.text, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          {title}
          {badge}
        </span>
        <span style={{ fontSize: 11, color: dash.textMuted, overflowWrap: 'anywhere', lineHeight: 1.35 }}>{subtitle}</span>
      </span>
    </div>
  );
}

function VLine({ label }: { label?: string }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', padding: '2px 0' }}>
      <div style={{ height: 18, borderLeft: `2px dashed ${dash.borderStrong}` }} />
      {label ? <span style={{ fontSize: 10, color: dash.textDim, padding: '0 2px' }}>{label}</span> : null}
      <div style={{ height: 18, borderLeft: `2px dashed ${dash.borderStrong}` }} />
      <ArrowDown size={11} color={dash.textDim} style={{ marginTop: -2 }} />
    </div>
  );
}

function HLine({ label }: { label?: string }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
      <div style={{ width: 26, borderTop: `2px dashed ${dash.borderStrong}` }} />
      {label ? <span style={{ fontSize: 10, color: dash.textDim, whiteSpace: 'nowrap' }}>{label}</span> : null}
      <div style={{ width: 26, borderTop: `2px dashed ${dash.borderStrong}` }} />
    </div>
  );
}

// -------------------------------------------------------------- component --

export function RoutingSection({ snapshot }: { snapshot: DashboardSnapshotResponse }) {
  const routes = snapshot.config?.routes ?? [];
  const [selectedTask, setSelectedTask] = useState<string>(routes[0]?.taskType ?? '');
  const [tab, setTab] = useState<'workflow' | 'details'>('workflow');

  const route: RedactedRouteReport | undefined = routes.find((r) => r.taskType === selectedTask) ?? routes[0];

  if (!snapshot.config || routes.length === 0) {
    return (
      <Card style={{ padding: 20, fontSize: 13, color: dash.textMuted }}>
        {snapshot.problem ? snapshot.problem : 'The gateway has no routing configuration to display.'}
      </Card>
    );
  }

  const primary = route.chain[0];
  const fallbacks = route.chain.slice(1);

  return (
    <div className="routing-grid" style={{ display: 'grid', gridTemplateColumns: 'minmax(240px, 320px) minmax(0, 1fr)', gap: 16, alignItems: 'start' }}>
      {/* Task list */}
      <Card style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: dash.textMuted, padding: '2px 4px' }}>
          Task routes ({routes.length})
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 520, overflowY: 'auto' }}>
          {routes.map((r) => {
            const active = r.taskType === route.taskType;
            return (
              <button
                key={r.taskType}
                onClick={() => setSelectedTask(r.taskType)}
                style={{
                  textAlign: 'left',
                  padding: '10px 12px',
                  borderRadius: 10,
                  border: `1px solid ${active ? 'color-mix(in srgb, var(--sep-accent) 42%, transparent)' : 'transparent'}`,
                  background: active ? 'color-mix(in srgb, var(--sep-accent) 8%, transparent)' : 'transparent',
                  cursor: 'pointer',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                  <span style={{ width: 7, height: 7, borderRadius: '50%', background: ACCENT, flexShrink: 0 }} />
                  <span style={{ fontSize: 13, fontWeight: 600, color: dash.text }}>{fmtTask(r.taskType)}</span>
                </div>
                <div style={{ fontSize: 11, color: dash.textMuted, marginTop: 3, paddingLeft: 14, fontFamily: 'var(--font-mono)', overflowWrap: 'anywhere' }}>
                  {r.chain[0]?.model}
                </div>
                <div style={{ fontSize: 10.5, color: dash.textDim, paddingLeft: 14, marginTop: 2 }}>
                  {r.chain.length === 1 ? 'No fallback configured' : `${r.chain.length - 1} fallback${r.chain.length - 1 === 1 ? '' : 's'}`}
                </div>
              </button>
            );
          })}
        </div>
      </Card>

      {/* Right pane */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14, minWidth: 0 }}>
        {/* Tabs */}
        <div style={{ display: 'inline-flex', gap: 4, background: dash.soft, border: `1px solid ${dash.border}`, borderRadius: 10, padding: 4, alignSelf: 'flex-start' }}>
          {(['workflow', 'details'] as const).map((t) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              style={{
                fontSize: 12.5,
                fontWeight: 600,
                padding: '6px 14px',
                borderRadius: 7,
                border: 'none',
                cursor: 'pointer',
                background: tab === t ? dash.card : 'transparent',
                color: tab === t ? dash.text : dash.textMuted,
                boxShadow: tab === t ? '0 1px 2px rgba(0,0,0,0.2)' : 'none',
                textTransform: 'capitalize',
              }}
            >
              {t}
            </button>
          ))}
        </div>

        {tab === 'workflow' ? (
          <Card style={{ padding: '20px 22px' }}>
            <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 10, marginBottom: 16, flexWrap: 'wrap' }}>
              <div>
                <div style={{ fontSize: 15, fontWeight: 700, color: dash.text }}>{fmtTask(route.taskType)}</div>
                <div style={{ fontSize: 12, color: dash.textMuted, marginTop: 2 }}>
                  Live chain from the gateway routing config — {route.chain.length} candidate{route.chain.length === 1 ? '' : 's'}
                </div>
              </div>
              <Badge tone="accent">{route.requiredCapabilities.join(' + ') || 'text'}</Badge>
            </div>

            {/* Diagram: 3 columns (horizontally scrollable on narrow screens) */}
            <div style={{ overflowX: 'auto' }}>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'minmax(200px, 1fr) minmax(48px, auto) minmax(200px, 1fr) minmax(56px, auto) minmax(160px, 0.8fr)',
                  gap: 6,
                  alignItems: 'center',
                  minWidth: 700,
                }}
              >
                {/* Column A — request path */}
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                  <FlowNode icon={<Globe size={17} />} title="Incoming request" subtitle="All incoming traffic for this task" />
                  <VLine />
                  <FlowNode icon={<Cpu size={17} />} title="Task classification" subtitle={`${fmtTask(route.taskType)} · requires ${route.requiredCapabilities.join(' + ') || 'text'}`} />
                  <VLine />
                  <FlowNode
                    icon={<ShieldCheck size={17} />}
                    title="Candidate selection"
                    subtitle="Skips disabled providers, capability mismatches, open circuits and cooldowns"
                  />
                </div>

                {/* Connector A → B */}
                <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center' }}>
                  <HLine label="eligible" />
                </div>

                {/* Column B — chain */}
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                  <FlowNode
                    icon={<GitBranch size={17} />}
                    title={primary ? primary.model : 'No candidate'}
                    subtitle={`${providerDisplayId(primary?.providerId ?? '')} · max ${route.maxOutputTokens} tokens · ${Math.round(route.timeoutMs / 1000)}s timeout`}
                    tone="accent"
                    badge={<Badge tone="accent">Primary</Badge>}
                  />
                  {fallbacks.length > 0 ? (
                    <>
                      <VLine label="if fails · retry budget exhausted" />
                      {fallbacks.map((t, i) => (
                        <div key={`${t.providerId}::${t.model}`} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                          <FlowNode
                            icon={<GitBranch size={17} />}
                            title={t.model}
                            subtitle={`${providerDisplayId(t.providerId)} · fallback candidate ${i + 1}`}
                            badge={<Badge tone="neutral">Fallback {i + 1}</Badge>}
                          />
                          {i < fallbacks.length - 1 ? <VLine label="if fails" /> : null}
                        </div>
                      ))}
                    </>
                  ) : (
                    <>
                      <VLine label="single-candidate route" />
                      <div style={{ fontSize: 11, color: dash.textDim, textAlign: 'center', maxWidth: 240, lineHeight: 1.45 }}>
                        No fallback configured for this task (vision-capable models are limited in the current configuration).
                      </div>
                    </>
                  )}
                </div>

                {/* Connector B → C */}
                <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 14, alignItems: 'center' }}>
                  <HLine label="success" />
                  <HLine label="all failed" />
                </div>

                {/* Column C — outcomes */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 26, alignItems: 'center' }}>
                  <FlowNode icon={<Check size={17} />} title="Success" subtitle="Normalized result + attempt trail returned" tone="success" width={190} />
                  <FlowNode
                    icon={<X size={17} />}
                    title="Error returned"
                    subtitle="Also reached when no candidate passes selection, or the content policy blocks the request"
                    tone="danger"
                    width={190}
                  />
                </div>
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 18, fontSize: 11.5, color: dash.textMuted, lineHeight: 1.5, flexWrap: 'wrap' }}>
              <Repeat size={13} style={{ color: dash.textDim, flexShrink: 0 }} />
              Same-target retries with exponential backoff run BEFORE fallback (per the gateway's failure profiles). Ambiguous timeouts are never repeated on
              the same target, and content-policy / invalid-request failures stop immediately — fallback never bypasses usage restrictions.
            </div>
          </Card>
        ) : null}

        {tab === 'details' ? (
          <Card style={{ padding: '6px 20px' }}>
            {[
              ['Primary target', primary ? `${providerDisplayId(primary.providerId)} · ${primary.model}` : '—'],
              ['Fallback chain', fallbacks.length ? fallbacks.map((t) => `${providerDisplayId(t.providerId)} · ${t.model}`).join('  →  ') : 'None'],
              ['Required capabilities', route.requiredCapabilities.join(', ') || 'text'],
              ['Max output tokens', String(route.maxOutputTokens)],
              ['Timeout', `${(route.timeoutMs / 1000).toFixed(0)} s`],
              ['Same-target retries', String(route.retry.maxSameTargetRetries)],
              ['Total attempt budget', String(route.retry.maxTotalAttempts)],
              ['Backoff', `${route.retry.backoffBaseMs} ms base, capped at ${route.retry.backoffCapMs} ms (honors Retry-After)`],
              [
                'Fallback on ambiguous timeout',
                route.retry.allowFallbackOnAmbiguousTimeout ? 'Allowed (explicitly configured)' : 'Disabled — potentially billable requests are never repeated',
              ],
            ].map(([k, v]) => (
              <div
                key={k}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  gap: 14,
                  padding: '11px 0',
                  borderBottom: `1px solid ${dash.border}`,
                  alignItems: 'baseline',
                }}
              >
                <span style={{ fontSize: 12.5, color: dash.textMuted, flexShrink: 0 }}>{k}</span>
                <span
                  style={{
                    fontSize: 12.5,
                    color: dash.text,
                    textAlign: 'right',
                    fontFamily: k.includes('target') || k.includes('chain') ? 'var(--font-mono)' : undefined,
                    overflowWrap: 'anywhere',
                  }}
                >
                  {v}
                </span>
              </div>
            ))}
          </Card>
        ) : null}
      </div>
    </div>
  );
}

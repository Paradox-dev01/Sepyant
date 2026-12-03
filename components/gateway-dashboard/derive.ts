'use client';

// ============================================================================
// [GATEWAY DASHBOARD UI] Pure derivations from the gateway snapshot
// ============================================================================
// Everything here is COMPUTED from data the gateway itself reported
// (statusReport, configReport, usage entries). Nothing is invented: absence
// of traffic renders as "no data", never as a fabricated number.
// ============================================================================

import type { DashboardSnapshotResponse } from '@/lib/ai-gateway/client-types';
import type { TargetHealthReport, UsageEntry } from '@/lib/gateway-core';

/** Attempt record as delivered to the UI (UsageEntry + tracker sequence). */
export type LogEntry = UsageEntry & { seq: number };

// ------------------------------------------------------------- model rows --

export interface ModelRow {
  model: string;
  providerId: string;
  providerLabel: string;
  kind: 'mock' | 'real';
  enabled: boolean;
  capabilities: string[];
  primaryFor: string[];
  fallbackFor: { task: string; position: number }[];
  availability: { state: 'available' | 'cooldown' | 'circuit-open' | 'idle'; detail: string };
}

export function deriveModelRows(snapshot: DashboardSnapshotResponse): ModelRow[] {
  const rows: ModelRow[] = [];
  const providers = snapshot.status?.providers ?? [];

  for (const provider of providers) {
    for (const model of provider.models) {
      const primaryFor: string[] = [];
      const fallbackFor: { task: string; position: number }[] = [];
      for (const route of snapshot.config?.routes ?? []) {
        const idx = route.chain.findIndex((t) => t.providerId === provider.id && t.model === model.id);
        if (idx === 0) primaryFor.push(route.taskType);
        else if (idx > 0) fallbackFor.push({ task: route.taskType, position: idx });
      }

      const health: TargetHealthReport | undefined = provider.health.find(
        (h) => h.providerId === provider.id && h.model === model.id
      );
      let availability: ModelRow['availability'] = { state: 'idle', detail: 'No gateway attempt yet' };
      if (health) {
        const now = Date.now();
        if (health.circuit === 'open') {
          availability = { state: 'circuit-open', detail: `Circuit open · ${health.consecutiveFailures} consecutive failures` };
        } else if (health.cooldownUntil && health.cooldownUntil > now) {
          availability = { state: 'cooldown', detail: `Cooldown ${Math.ceil((health.cooldownUntil - now) / 1000)}s remaining` };
        } else {
          availability = {
            state: 'available',
            detail: `${health.totalSuccesses} success / ${health.totalFailures} failed attempts`,
          };
        }
      }

      rows.push({
        model: model.id,
        providerId: provider.id,
        providerLabel: provider.label,
        kind: provider.kind,
        enabled: provider.enabled,
        capabilities: model.capabilities,
        primaryFor,
        fallbackFor,
        availability,
      });
    }
  }
  return rows;
}

// ------------------------------------------------------------- log groups --

export interface LogGroup {
  requestId: string;
  taskType: string;
  attempts: LogEntry[];
  finalOutcome: 'success' | 'failure';
  fallbackUsed: boolean;
  totalTokens: number;
  totalLatency: number;
  lastAt: number;
}

export function groupLogEntries(entries: LogEntry[]): LogGroup[] {
  const byRequest = new Map<string, LogEntry[]>();
  for (const e of entries) {
    const list = byRequest.get(e.requestId) ?? [];
    list.push(e);
    byRequest.set(e.requestId, list);
  }

  const groups: LogGroup[] = [];
  for (const [requestId, attempts] of byRequest) {
    const sorted = [...attempts].sort((a, b) => a.seq - b.seq);
    const first = sorted[0];
    const success = [...sorted].reverse().find((a) => a.outcome === 'success');
    const fallbackUsed = Boolean(
      success &&
        sorted[0].outcome === 'failure' &&
        (success.providerId !== sorted[0].providerId || success.model !== sorted[0].model)
    );
    groups.push({
      requestId,
      taskType: first.taskType,
      attempts: sorted,
      finalOutcome: success ? 'success' : 'failure',
      fallbackUsed,
      totalTokens: sorted.reduce((sum, a) => sum + a.tokensUsed, 0),
      totalLatency: sorted.reduce((sum, a) => sum + a.latencyMs, 0),
      lastAt: Math.max(...sorted.map((a) => a.at)),
    });
  }
  return groups.sort((a, b) => b.lastAt - a.lastAt);
}

// ---------------------------------------------------------- health summary --

export interface GatewayHealth {
  state: 'operational' | 'degraded' | 'recovering' | 'no-traffic' | 'offline';
  label: string;
  detail: string;
}

export function deriveGatewayHealth(snapshot: DashboardSnapshotResponse): GatewayHealth {
  if (snapshot.problem || !snapshot.status) {
    return { state: 'offline', label: 'Offline', detail: snapshot.problem ?? 'Gateway unavailable' };
  }
  const hasTraffic = (snapshot.usage?.totalRequests ?? 0) > 0;
  const providers = snapshot.status.providers;
  const enabledProviders = providers.filter((p) => p.enabled);
  if (enabledProviders.length === 0) {
    return { state: 'degraded', label: 'All providers disabled', detail: 'Enable a provider to serve requests.' };
  }
  if (!hasTraffic) {
    return { state: 'no-traffic', label: 'No traffic yet', detail: 'Health becomes meaningful after the first request.' };
  }
  const now = Date.now();
  const openCircuit = enabledProviders.some((p) => p.health.some((h) => h.circuit === 'open'));
  const cooling = enabledProviders.some((p) => p.health.some((h) => h.cooldownUntil && h.cooldownUntil > now));
  if (openCircuit) {
    return { state: 'degraded', label: 'Degraded', detail: 'At least one model has an open circuit breaker.' };
  }
  if (cooling) {
    return { state: 'recovering', label: 'Recovering', detail: 'Some targets are serving out a cooldown.' };
  }
  const successRate = snapshot.usage?.successRate ?? 1;
  return {
    state: successRate >= 0.9 ? 'operational' : 'recovering',
    label: successRate >= 0.9 ? 'Operational' : 'Degraded',
    detail: `Attempt success rate ${(successRate * 100).toFixed(1)}%`,
  };
}

// -------------------------------------------------------- fallback counting --

export function countFallbackEvents(snapshot: DashboardSnapshotResponse): number {
  return groupLogEntries(snapshot.entries).filter((g) => g.fallbackUsed).length;
}

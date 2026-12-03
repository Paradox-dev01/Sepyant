// ============================================================================
// [GATEWAY DASHBOARD WIRING] Ring-buffer usage tracker
// ============================================================================
// Implements the standalone Gateway's pluggable `UsageTracker` interface
// (lib/gateway-core/src/core/types.ts) — this is the extension point the
// module documents for persistence. The gateway core itself is untouched.
//
// Differences from the built-in InMemoryUsageTracker:
//   • keeps the RAW entries (bounded) so the dashboard Logs section can show
//     per-attempt records without modifying the gateway, and
//   • lives on globalThis so the shared history survives gateway rebuilds
//     (preference changes) and `next dev` hot reloads, exactly like the
//     existing dev-bypass store pattern.
//
// In-memory only by design: production deployments swap this for a durable
// tracker (e.g. Supabase-backed) — the interface is two methods wide.
// ============================================================================

import type { UsageEntry, UsageSummary, UsageTracker, UsageSlice } from '@/lib/gateway-core';

interface Accum {
  key: string;
  requests: number;
  failures: number;
  tokensUsed: number;
  latencySum: number;
}

function finalize(a: Accum): UsageSlice {
  return {
    key: a.key,
    requests: a.requests,
    failures: a.failures,
    tokensUsed: a.tokensUsed,
    avgLatencyMs: a.requests === 0 ? 0 : Math.round(a.latencySum / a.requests),
  };
}

export class RingBufferUsageTracker implements UsageTracker {
  private stored: { entry: UsageEntry; seq: number }[] = [];
  private seqCounter = 0;
  private readonly maxEntries: number;

  constructor(maxEntries = 1000) {
    this.maxEntries = maxEntries;
  }

  record(entry: UsageEntry): void {
    // seq = insertion order across ALL entries; stable ordering for attempt
    // trails inside one request (UsageEntry itself carries no attempt index).
    this.seqCounter += 1;
    this.stored.push({ entry: { ...entry, at: entry.at || Date.now() }, seq: this.seqCounter });
    if (this.stored.length > this.maxEntries) {
      // Bounded memory: drop the oldest 10% in one splice.
      const drop = Math.ceil(this.maxEntries * 0.1);
      this.stored.splice(0, drop);
    }
  }

  /** Newest first — for the dashboard Logs / Analytics sections. */
  list(): (UsageEntry & { seq: number })[] {
    return [...this.stored].reverse().map((s) => ({ ...s.entry, seq: s.seq }));
  }

  total(): number {
    return this.stored.length;
  }

  clear(): void {
    this.stored = [];
  }

  summary(): UsageSummary {
    let totalRequests = 0;
    let totalFailures = 0;
    let tokensUsed = 0;
    let latencySum = 0;
    const byProvider = new Map<string, Accum>();
    const byModel = new Map<string, Accum>();
    const byTask = new Map<string, Accum>();
    const byFailureClass = new Map<string, Accum>();

    const acc = (map: Map<string, Accum>, key: string): Accum => {
      let a = map.get(key);
      if (!a) {
        a = { key, requests: 0, failures: 0, tokensUsed: 0, latencySum: 0 };
        map.set(key, a);
      }
      return a;
    };

    for (const { entry: e } of this.stored) {
      totalRequests += 1;
      tokensUsed += e.tokensUsed;
      latencySum += e.latencyMs;
      if (e.outcome === 'failure') totalFailures += 1;

      const p = acc(byProvider, e.providerId);
      p.requests += 1;
      p.latencySum += e.latencyMs;
      p.tokensUsed += e.tokensUsed;
      if (e.outcome === 'failure') p.failures += 1;

      const m = acc(byModel, e.model);
      m.requests += 1;
      m.latencySum += e.latencyMs;
      m.tokensUsed += e.tokensUsed;
      if (e.outcome === 'failure') m.failures += 1;

      const t = acc(byTask, e.taskType);
      t.requests += 1;
      t.latencySum += e.latencyMs;
      t.tokensUsed += e.tokensUsed;
      if (e.outcome === 'failure') t.failures += 1;

      if (e.outcome === 'failure' && e.failureClass) {
        const f = acc(byFailureClass, e.failureClass);
        f.requests += 1;
        f.latencySum += e.latencyMs;
      }
    }

    const finish = (map: Map<string, Accum>): UsageSlice[] =>
      [...map.values()].map(finalize).sort((a, b) => b.requests - a.requests);

    return {
      totalRequests,
      totalFailures,
      successRate: totalRequests === 0 ? 1 : (totalRequests - totalFailures) / totalRequests,
      tokensUsed,
      avgLatencyMs: totalRequests === 0 ? 0 : Math.round(latencySum / totalRequests),
      byProvider: finish(byProvider),
      byModel: finish(byModel),
      byTask: finish(byTask),
      byFailureClass: finish(byFailureClass),
    };
  }
}

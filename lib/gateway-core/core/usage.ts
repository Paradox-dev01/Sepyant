// ============================================================================
// Usage tracking — pluggable interface + bounded in-memory implementation
// ============================================================================
// The gateway records one entry per ATTEMPT (success or failure), which is
// what makes fallback visible in analytics. In production you implement
// UsageTracker with your database (e.g. a Supabase-backed tracker) — the
// gateway core never touches a database itself.
// ============================================================================

import type {
  UsageEntry,
  UsageSlice,
  UsageSummary,
  UsageTracker,
} from './types';

export interface InMemoryUsageOptions {
  /** Oldest entries are evicted beyond this bound (default 5000). */
  maxEntries?: number;
  now?: () => number;
}

function slice(key: string): { key: string; requests: number; failures: number; tokensUsed: number; latencySum: number; avgLatencyMs: number } {
  return { key, requests: 0, failures: 0, tokensUsed: 0, latencySum: 0, avgLatencyMs: 0 };
}

// Internal slice with a latency accumulator.
interface Accum {
  key: string;
  requests: number;
  failures: number;
  tokensUsed: number;
  latencySum: number;
  avgLatencyMs: number;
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

export class InMemoryUsageTracker implements UsageTracker {
  private entries: UsageEntry[] = [];
  private readonly maxEntries: number;
  private readonly now: () => number;

  constructor(options?: InMemoryUsageOptions) {
    this.maxEntries = options?.maxEntries ?? 5000;
    this.now = options?.now ?? Date.now;
  }

  record(entry: UsageEntry): void {
    this.entries.push({ ...entry, at: entry.at || this.now() });
    if (this.entries.length > this.maxEntries) {
      // Bounded memory: drop the oldest 10% in one splice (amortized cheap).
      const drop = Math.ceil(this.maxEntries * 0.1);
      this.entries.splice(0, drop);
    }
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
        a = slice(key) as Accum;
        map.set(key, a);
      }
      return a;
    };

    for (const e of this.entries) {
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
        f.failures += 1;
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

  /** Test/ops helper. */
  size(): number {
    return this.entries.length;
  }
}

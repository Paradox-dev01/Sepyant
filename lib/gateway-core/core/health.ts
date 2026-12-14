// ============================================================================
// Health registry + circuit breaker (per provider+model target)
// ============================================================================
// Two complementary mechanisms:
//  1. Class-based cooldown  — time-based skip after specific failure classes
//                             (e.g. quota exhausted → 10 min cool-down).
//  2. Circuit breaker       — consecutive-failure based. CLOSED → (N failures)
//                             OPEN → (cooldown elapses) HALF_OPEN → probe.
// A successful call always resets the target to CLOSED.
//
// State lives per target key `providerId::model` so one broken model never
// poisons a whole provider. All time reads flow through an injectable clock
// for deterministic tests.
// ============================================================================

import type { CircuitState, FailureClass, TargetHealthReport } from './types';

export interface HealthConfig {
  /** Consecutive failures before the circuit opens. Default 5. */
  failureThreshold: number;
  /** How long an OPEN circuit stays open before allowing a probe (ms). Default 60s. */
  openStateMs: number;
  now: () => number;
}

export interface TargetInspection {
  circuit: CircuitState;
  coolingDown: boolean;
  cooldownUntil: number | null;
}

interface TargetRecord {
  providerId: string;
  model: string;
  circuit: CircuitState;
  openUntil: number | null;
  consecutiveFailures: number;
  totalFailures: number;
  totalSuccesses: number;
  lastFailureAt: number | null;
  lastSuccessAt: number | null;
  cooldownUntil: number | null;
  lastFailureClass: FailureClass | null;
}

export function targetKey(providerId: string, model: string): string {
  return `${providerId}::${model}`;
}

export class HealthRegistry {
  private readonly records = new Map<string, TargetRecord>();
  private readonly config: HealthConfig;

  constructor(config?: Partial<Omit<HealthConfig, 'now'>> & { now?: () => number }) {
    this.config = {
      failureThreshold: config?.failureThreshold ?? 5,
      openStateMs: config?.openStateMs ?? 60_000,
      now: config?.now ?? Date.now,
    };
  }

  recordSuccess(providerId: string, model: string): void {
    const rec = this.record(providerId, model);
    rec.circuit = 'closed';
    rec.openUntil = null;
    rec.consecutiveFailures = 0;
    rec.cooldownUntil = null;
    rec.totalSuccesses += 1;
    rec.lastSuccessAt = this.config.now();
  }

  /**
   * @param classCooldownMs extra time-based cooldown for this failure class
   *                        (from FAILURE_PROFILES; 0 = none).
   */
  recordFailure(providerId: string, model: string, failureClass: FailureClass, classCooldownMs: number): void {
    const rec = this.record(providerId, model);
    const now = this.config.now();
    rec.totalFailures += 1;
    rec.consecutiveFailures += 1;
    rec.lastFailureAt = now;
    rec.lastFailureClass = failureClass;

    if (classCooldownMs > 0) {
      const until = now + classCooldownMs;
      rec.cooldownUntil = Math.max(rec.cooldownUntil ?? 0, until);
    }

    if (rec.circuit === 'half_open') {
      // Probe failed — reopen immediately.
      this.open(rec, now);
      return;
    }
    if (rec.consecutiveFailures >= this.config.failureThreshold) {
      this.open(rec, now);
    }
  }

  private open(rec: TargetRecord, now: number): void {
    rec.circuit = 'open';
    rec.openUntil = now + this.config.openStateMs;
    rec.consecutiveFailures = this.config.failureThreshold; // clamp
  }

  /**
   * Read current availability, applying the lazy OPEN → HALF_OPEN transition
   * when the open-state window has elapsed. Never creates a record — unknown
   * targets are simply healthy by default, so report() stays clean.
   */
  inspect(providerId: string, model: string): TargetInspection {
    const rec = this.records.get(targetKey(providerId, model));
    if (!rec) {
      return { circuit: 'closed', coolingDown: false, cooldownUntil: null };
    }
    const now = this.config.now();
    if (rec.circuit === 'open' && rec.openUntil !== null && now >= rec.openUntil) {
      rec.circuit = 'half_open';
      rec.openUntil = null;
    }
    return {
      circuit: rec.circuit,
      coolingDown: rec.cooldownUntil !== null && rec.cooldownUntil > now,
      cooldownUntil: rec.cooldownUntil,
    };
  }

  /** Manual reset (ops action) — fully clears the target. */
  reset(providerId: string, model: string): void {
    this.records.delete(targetKey(providerId, model));
  }

  report(): TargetHealthReport[] {
    const now = this.config.now();
    const out: TargetHealthReport[] = [];
    for (const rec of this.records.values()) {
      let circuit = rec.circuit;
      if (circuit === 'open' && rec.openUntil !== null && now >= rec.openUntil) {
        circuit = 'half_open';
      }
      out.push({
        providerId: rec.providerId,
        model: rec.model,
        circuit,
        consecutiveFailures: rec.consecutiveFailures,
        totalFailures: rec.totalFailures,
        totalSuccesses: rec.totalSuccesses,
        lastFailureAt: rec.lastFailureAt,
        lastSuccessAt: rec.lastSuccessAt,
        cooldownUntil: rec.cooldownUntil !== null && rec.cooldownUntil > now ? rec.cooldownUntil : null,
        lastFailureClass: rec.lastFailureClass,
      });
    }
    return out.sort((a, b) => targetKey(a.providerId, a.model).localeCompare(targetKey(b.providerId, b.model)));
  }

  private record(providerId: string, model: string): TargetRecord {
    const key = targetKey(providerId, model);
    let rec = this.records.get(key);
    if (!rec) {
      rec = {
        providerId,
        model,
        circuit: 'closed',
        openUntil: null,
        consecutiveFailures: 0,
        totalFailures: 0,
        totalSuccesses: 0,
        lastFailureAt: null,
        lastSuccessAt: null,
        cooldownUntil: null,
        lastFailureClass: null,
      };
      this.records.set(key, rec);
    }
    return rec;
  }
}

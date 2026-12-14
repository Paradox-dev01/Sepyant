// ============================================================================
// Router — turns a TaskRoute into a concrete, health-filtered execution plan
// ============================================================================
// The router is PURE decision logic: it never calls providers. It orders the
// candidate chain, checks enablement/capabilities/health, applies authorized
// overrides, and — only when everything is unhealthy — degrades gracefully by
// probing the first open circuit or ignoring the first cooldown, so a total
// outage of health state cannot hard-block user requests forever.
// ============================================================================

import { NoCandidatesError } from './errors';
import { targetKey, HealthRegistry } from './health';
import type { ProviderRegistry } from './registry';
import type {
  AttemptTrailEntry,
  Capability,
  ProviderId,
  ModelId,
  RoutingOverride,
  TaskRoute,
} from './types';

export interface PlannedTarget {
  providerId: ProviderId;
  model: ModelId;
  /** HALF_OPEN probe — a failure re-opens the circuit immediately. */
  probe?: boolean;
  /** Last-resort execution ignoring a class-based cooldown. */
  ignoreCooldown?: boolean;
}

export interface RouterSkip {
  providerId: ProviderId;
  model: ModelId;
  skipReason: NonNullable<AttemptTrailEntry['skipReason']>;
  detail?: string;
}

export interface ExecutionPlan {
  targets: PlannedTarget[];
  degraded: boolean;
  skips: RouterSkip[];
}

export interface ResolvePlanParams {
  route: TaskRoute;
  /** Pre-authorized override (authorization is enforced by the gateway). */
  override?: RoutingOverride;
  registry: ProviderRegistry;
  health: HealthRegistry;
  now: () => number;
}

export class Router {
  resolvePlan(params: ResolvePlanParams): ExecutionPlan {
    const { route, override, registry, health } = params;
    const skips: RouterSkip[] = [];
    // Degraded escape hatches, collected while filtering, used only if the
    // healthy plan ends up empty. A HALF_OPEN probe wins over ignoring a
    // cooldown (probing is the circuit breaker's own designed recovery path).
    let probeCandidate: PlannedTarget | null = null;
    let cooldownCandidate: PlannedTarget | null = null;
    const targets: PlannedTarget[] = [];

    // Ordered candidate list: an authorized override becomes the primary,
    // followed by the configured chain (minus the overridden target).
    const ordered: { providerId: ProviderId; model: ModelId }[] = [];
    if (override) {
      ordered.push({ providerId: override.providerId, model: override.model });
    }
    for (const t of route.chain) {
      if (override && t.providerId === override.providerId && t.model === override.model) continue;
      ordered.push({ providerId: t.providerId, model: t.model });
    }

    for (const candidate of ordered) {
      const entry = registry.getEnabled(candidate.providerId);
      if (!entry) {
        skips.push({
          providerId: candidate.providerId,
          model: candidate.model,
          skipReason: 'provider_disabled',
          detail: registry.get(candidate.providerId) ? 'provider is disabled' : 'provider not registered',
        });
        continue;
      }

      const modelDescriptor = entry.adapter.descriptor.models.find((m) => m.id === candidate.model);
      if (!modelDescriptor) {
        skips.push({
          providerId: candidate.providerId,
          model: candidate.model,
          skipReason: 'capability_mismatch',
          detail: `model "${candidate.model}" is not configured on provider "${candidate.providerId}"`,
        });
        continue;
      }

      const missing = missingCapabilities(modelDescriptor.capabilities, route.requiredCapabilities);
      if (missing.length > 0) {
        skips.push({
          providerId: candidate.providerId,
          model: candidate.model,
          skipReason: 'capability_mismatch',
          detail: `model "${candidate.model}" lacks required capabilities: ${missing.join(', ')}`,
        });
        continue;
      }

      const h = health.inspect(candidate.providerId, candidate.model);
      if (h.circuit === 'open') {
        if (!probeCandidate) {
          probeCandidate = { providerId: candidate.providerId, model: candidate.model, probe: true };
        }
        skips.push({
          providerId: candidate.providerId,
          model: candidate.model,
          skipReason: 'circuit_open',
          detail: `circuit open for ${targetKey(candidate.providerId, candidate.model)}`,
        });
        continue;
      }
      if (h.coolingDown) {
        if (!cooldownCandidate) {
          cooldownCandidate = { providerId: candidate.providerId, model: candidate.model, ignoreCooldown: true };
        }
        skips.push({
          providerId: candidate.providerId,
          model: candidate.model,
          skipReason: 'cooldown',
          detail: `cooling down until ${new Date(h.cooldownUntil ?? 0).toISOString()}`,
        });
        continue;
      }

      targets.push({
        providerId: candidate.providerId,
        model: candidate.model,
        probe: h.circuit === 'half_open' ? true : undefined,
      });
    }

    let degraded = false;
    if (targets.length === 0) {
      const rescue = probeCandidate ?? cooldownCandidate;
      if (!rescue) {
        throw new NoCandidatesError(
          skips.map((s) => `${s.providerId}/${s.model}: ${s.skipReason}${s.detail ? ` (${s.detail})` : ''}`)
        );
      }
      targets.push(rescue);
      degraded = true;
    }

    return { targets, degraded, skips };
  }
}

function missingCapabilities(modelCaps: Capability[], required: Capability[]): Capability[] {
  const have = new Set(modelCaps);
  return required.filter((c) => !have.has(c));
}

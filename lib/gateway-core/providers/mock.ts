// ============================================================================
// Mock provider — frontend-only mode execution engine
// ============================================================================
// Deterministic, fully offline provider used ONLY in frontend_only mode
// (the registry refuses to register it in production). It simulates:
//   • realistic normalized responses (labeled [MOCK] everywhere)
//   • scripted failures for specific call counts → exercises the REAL
//     fallback engine, retry, backoff and circuit breaker paths
//   • streaming
// Privacy: mock responses never echo the prompt body — only sizes/labels.
// ============================================================================

import { NormalizedAIError } from '../core/errors';
import type {
  Capability,
  GatewayRequestContext,
  ProviderAdapter,
  ProviderDescriptor,
  ProviderRequest,
  ProviderResponse,
  ProviderStreamChunk,
} from '../core/types';

export type MockFailureKind =
  | 'rate_limited'
  | 'quota_exhausted'
  | 'auth_failure'
  | 'model_not_found'
  | 'provider_error'
  | 'invalid_request'
  | 'content_policy'
  | 'transient_network'
  | 'invalid_json'
  | 'timeout';

export interface MockModelBehavior {
  id: string;
  capabilities?: Capability[];
  /** Simulated latency (ms). Default 15. */
  latencyMs?: number;
  /** Fail the first N calls to this model (then succeed). */
  failFirst?: { count: number; kinds?: MockFailureKind[] };
  /** Fail EVERY call with this kind. */
  alwaysFail?: MockFailureKind;
  /** Exact response text (for structured demos: schema-conforming JSON). */
  textOverride?: string;
  /** Simulated Retry-After (seconds) for rate_limited failures. Default 1. */
  retryAfterSeconds?: number;
}

export interface MockProviderConfig {
  id: string;
  label?: string;
  models: MockModelBehavior[];
}

const DEFAULT_MODEL_CAPS: Capability[] = ['text', 'structured_json'];

export function createMockProvider(config: MockProviderConfig): ProviderAdapter {
  if (!config.models.length) {
    throw new NormalizedAIError({ class: 'invalid_request', message: 'Mock provider needs models' });
  }

  const descriptor: ProviderDescriptor = {
    id: config.id,
    kind: 'mock',
    label: config.label ?? 'Mock provider (frontend-only)',
    capabilities: [...new Set(config.models.flatMap((m) => m.capabilities ?? DEFAULT_MODEL_CAPS))],
    models: config.models.map((m) => ({ id: m.id, capabilities: [...(m.capabilities ?? DEFAULT_MODEL_CAPS)] })),
    configured: true,
  };

  const callCounts = new Map<string, number>();
  const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

  const behaviorOf = (model: string): MockModelBehavior => {
    const found = config.models.find((m) => m.id === model);
    if (!found) {
      throw new NormalizedAIError({
        class: 'model_not_found',
        providerId: config.id,
        model,
        message: `Mock model "${model}" is not declared on provider "${config.id}"`,
      });
    }
    return found;
  };

  /** Pure: which failure kind applies to the UPCOMING call (no side effects). */
  const plannedFailureFor = (model: string): MockFailureKind | null => {
    const behavior = behaviorOf(model);
    const callIndex = callCounts.get(model) ?? 0;
    if (behavior.alwaysFail) return behavior.alwaysFail;
    if (behavior.failFirst && callIndex < behavior.failFirst.count) {
      const kinds = behavior.failFirst.kinds ?? ['rate_limited'];
      return kinds[callIndex % kinds.length] ?? 'rate_limited';
    }
    return null;
  };

  const ZERO_USAGE = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };

  const responseText = (req: ProviderRequest, ctx: GatewayRequestContext): string => {
    const behavior = behaviorOf(req.model);
    if (behavior.textOverride !== undefined) return behavior.textOverride;
    return (
      `[MOCK:${req.model}] Simulated ${req.jsonMode ? 'structured-JSON' : 'text'} response for task "${ctx.taskType}". ` +
      `frontend-only mode is active — no real AI provider was called. ` +
      `Prompt: ${req.prompt.length} chars (content not echoed).`
    );
  };

  return {
    descriptor,

    async generate(req: ProviderRequest, ctx: GatewayRequestContext): Promise<ProviderResponse> {
      const behavior = behaviorOf(req.model);
      const kind = plannedFailureFor(req.model);
      callCounts.set(req.model, (callCounts.get(req.model) ?? 0) + 1);

      if (kind === 'timeout') {
        // Sleep past the caller's deadline so their abort fires first — this
        // exercises the ambiguous_timeout classification path for real.
        await sleep(req.timeoutMs + 250);
        return { text: '', usage: ZERO_USAGE };
      }
      if (kind === 'invalid_json') {
        return { text: 'This is not JSON at all — simulated invalid output.', usage: ZERO_USAGE };
      }
      if (kind) {
        throw new NormalizedAIError({
          class: kind,
          providerId: config.id,
          model: req.model,
          retryAfterMs: kind === 'rate_limited' ? (behavior.retryAfterSeconds ?? 1) * 1000 : undefined,
          message: `[MOCK] simulated ${kind} failure on model "${req.model}"`,
        });
      }

      await sleep(behavior.latencyMs ?? 15);
      const text = responseText(req, ctx);
      // Deterministic pseudo-usage keeps usage analytics meaningful in demos.
      const promptTokens = Math.ceil(req.prompt.length / 4);
      const completionTokens = Math.ceil(text.length / 4);
      return {
        text,
        usage: { promptTokens, completionTokens, totalTokens: promptTokens + completionTokens },
      };
    },

    async *stream(req: ProviderRequest, ctx: GatewayRequestContext): AsyncGenerator<ProviderStreamChunk, void, unknown> {
      const behavior = behaviorOf(req.model);
      const kind = plannedFailureFor(req.model);
      callCounts.set(req.model, (callCounts.get(req.model) ?? 0) + 1);
      if (kind === 'timeout') {
        await sleep(req.timeoutMs + 250);
        return; // empty stream — the caller's abort fires first in real runs
      }
      if (kind && kind !== 'invalid_json') {
        throw new NormalizedAIError({
          class: kind,
          providerId: config.id,
          model: req.model,
          retryAfterMs: kind === 'rate_limited' ? (behavior.retryAfterSeconds ?? 1) * 1000 : undefined,
          message: `[MOCK] simulated ${kind} failure on model "${req.model}"`,
        });
      }
      const text = responseText(req, ctx);
      const chunkSize = 24;
      for (let i = 0; i < text.length; i += chunkSize) {
        await sleep(Math.min(10, behavior.latencyMs ?? 15));
        yield { delta: text.slice(i, i + chunkSize) };
      }
    },
  };
}

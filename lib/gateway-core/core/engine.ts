// ============================================================================
// Fallback engine — the execution core
// ============================================================================
// Executes a resolved plan against the provider registry:
//   for each target (primary → fallbacks):
//     for each bounded same-target attempt:
//       call adapter (timeout enforced by adapter, budget enforced here)
//       success → record health/usage, return normalized result
//       failure → classify (NormalizedAIError), record health/usage
//         not same-target-retryable → break to fallback decision
//         else bounded backoff (honors Retry-After, capped) and retry
//     fallback decision: not fallbackable → throw immediately
//       ambiguous timeout → throw unless policy flag enabled
//   exhausted → throw the last classified failure
//
// Hard guarantees:
//   • attempt budget = route.retry.maxTotalAttempts (COUNTS EVERY adapter call)
//   • no same-target retry after an ambiguous (potentially billable) timeout
//   • content_policy / invalid_request NEVER trigger fallback
//   • one usage entry per attempt (success AND failure)
// ============================================================================

import { computeBackoffMs, defaultSleep } from './backoff';
import { isNormalizedAIError, NormalizedAIError, normalizeThrownError } from './errors';
import type { HealthRegistry } from './health';
import type { ExecutionPlan, PlannedTarget } from './router';
import type { ProviderRegistry } from './registry';
import type {
  AttemptTrailEntry,
  GatewayMeta,
  GatewayRequestContext,
  ProviderImageInput,
  ProviderResponse,
  ProviderStreamChunk,
  TaskRoute,
  UsageTracker,
} from './types';
import { z } from 'zod';

export interface EngineDeps {
  registry: ProviderRegistry;
  health: HealthRegistry;
  usage: UsageTracker;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
}

interface BaseTaskParams {
  route: TaskRoute;
  plan: ExecutionPlan;
  prompt: string;
  systemPrompt?: string;
  image?: ProviderImageInput;
  temperature?: number;
  ctx: GatewayRequestContext;
}

export interface EngineTextParams extends BaseTaskParams {}

export interface EngineStructuredParams<T> extends BaseTaskParams {
  schema: z.ZodType<T>;
  schemaHint?: string;
}

export interface EngineTextOutcome {
  text: string;
  meta: GatewayMeta;
}

export interface EngineStructuredOutcome<T> {
  data: T;
  meta: GatewayMeta;
}

export class FallbackEngine {
  constructor(private readonly deps: EngineDeps) {}

  async executeText(params: EngineTextParams): Promise<EngineTextOutcome> {
    const out = await this.run(params, null);
    return { text: out.text as string, meta: out.meta };
  }

  async executeStructured<T>(params: EngineStructuredParams<T>): Promise<EngineStructuredOutcome<T>> {
    const out = await this.run(params, { schema: params.schema, hint: params.schemaHint });
    return { data: out.data as T, meta: out.meta };
  }

  // ------------------------------------------------------------------ core --

  private async run(
    params: BaseTaskParams,
    structured: { schema: z.ZodType<unknown>; hint?: string } | null
  ): Promise<{ text?: string; data?: unknown; meta: GatewayMeta }> {
    const { route, plan, ctx } = params;
    const trail: AttemptTrailEntry[] = [];
    let attemptCounter = 0;

    // Router skips are recorded first so the trail explains the full decision.
    for (const skip of plan.skips) {
      trail.push({
        attemptIndex: attemptCounter++,
        providerId: skip.providerId,
        model: skip.model,
        outcome: 'skipped',
        skipReason: skip.skipReason,
        message: skip.detail,
        latencyMs: 0,
        tokensUsed: 0,
      });
    }

    let lastFailure: ReturnType<typeof normalizeThrownError> | null = null;
    let fallbackUsed = false;
    let successResponse: ProviderResponse | null = null;
    let successData: unknown = undefined;

    for (let tIdx = 0; tIdx < plan.targets.length; tIdx++) {
      const target: PlannedTarget = plan.targets[tIdx]!;
      if (tIdx > 0) fallbackUsed = true;

      const entry = this.deps.registry.getEnabled(target.providerId);
      if (!entry) {
        // Router validated this moments ago; a mid-flight unregister is the
        // only way to land here. Treat as an unknown failure and continue.
        lastFailure = normalizeThrownError({
          providerId: target.providerId,
          model: target.model,
          error: new Error('provider was unregistered mid-flight'),
        });
        continue;
      }
      const adapter = entry.adapter;
      let correctiveNote: string | undefined;

      while (attemptCounter < route.retry.maxTotalAttempts) {
        const attemptIndex = attemptCounter++;
        const startedAt = this.deps.now();

        const promptForCall = structured
          ? buildStructuredPrompt(params.prompt, structured.hint, correctiveNote)
          : params.prompt;

        let failure: ReturnType<typeof normalizeThrownError> | null = null;
        let response: ProviderResponse | null = null;

        try {
          const raw = await adapter.generate(
            {
              model: target.model,
              prompt: promptForCall,
              systemPrompt: params.systemPrompt,
              maxOutputTokens: route.maxOutputTokens,
              temperature: params.temperature ?? route.temperature,
              image: params.image,
              jsonMode: structured !== null,
              timeoutMs: route.timeoutMs,
              requestId: ctx.requestId,
            },
            ctx
          );

          if (structured) {
            const parsed = parseStructured(raw.text, structured.schema);
            if (parsed.ok) {
              response = raw;
              successData = parsed.value;
            } else {
              // Direct classification: invalid output is NOT an availability
              // problem, so it must not go through cause-based classification
              // (which would label it 'unknown').
              failure = new NormalizedAIError({
                class: 'invalid_output',
                providerId: target.providerId,
                model: target.model,
                message: `structured output rejected — ${parsed.error}`,
              });
              correctiveNote = truncateNote(parsed.error);
            }
          } else {
            response = raw;
          }
        } catch (err) {
          failure = isNormalizedAIError(err)
            ? err
            : normalizeThrownError({ providerId: target.providerId, model: target.model, error: err });
        }

        const latencyMs = this.deps.now() - startedAt;
        const providerId = target.providerId;
        const model = target.model;

        if (response) {
          // ---------------------------------------------------- SUCCESS --
          this.deps.health.recordSuccess(providerId, model);
          const tokensUsed = response.usage.totalTokens;
          trail.push({ attemptIndex, providerId, model, outcome: 'success', latencyMs, tokensUsed });
          void this.deps.usage.record({
            requestId: ctx.requestId,
            taskType: ctx.taskType,
            providerId,
            model,
            outcome: 'success',
            tokensUsed,
            latencyMs,
            mock: ctx.mode === 'frontend_only',
            at: this.deps.now(),
          });
          ctx.logger.info('ai attempt succeeded', {
            requestId: ctx.requestId,
            taskType: ctx.taskType,
            providerId,
            model,
            attempt: attemptIndex,
            fallbackUsed,
            latencyMs,
            tokensUsed,
          });
          const meta: GatewayMeta = { providerId, model, tokensUsed, latencyMs, fallbackUsed, degraded: plan.degraded, attempts: trail };
          if (structured) return { data: successData, meta };
          return { text: response.text, meta };
        }

        // ---------------------------------------------------- FAILURE --
        const normalized = failure!;
        const profile = normalized.profile;
        this.deps.health.recordFailure(providerId, model, normalized.class, profile.cooldownMs);
        trail.push({
          attemptIndex,
          providerId,
          model,
          outcome: 'failure',
          failureClass: normalized.class,
          message: normalized.message,
          latencyMs,
          tokensUsed: 0,
        });
        void this.deps.usage.record({
          requestId: ctx.requestId,
          taskType: ctx.taskType,
          providerId,
          model,
          outcome: 'failure',
          failureClass: normalized.class,
          tokensUsed: 0,
          latencyMs,
          mock: ctx.mode === 'frontend_only',
          at: this.deps.now(),
        });
        ctx.logger.warn('ai attempt failed', {
          requestId: ctx.requestId,
          taskType: ctx.taskType,
          providerId,
          model,
          class: normalized.class,
          attempt: attemptIndex,
          probe: target.probe === true,
        });
        lastFailure = normalized;

        // A HALF_OPEN probe gets exactly one call by design.
        if (target.probe) break;

        if (!profile.sameTargetRetryable) break;
        const sameTargetAttempt = trail.filter(
          (e) => e.providerId === providerId && e.model === model && e.outcome === 'failure'
        ).length;
        if (sameTargetAttempt > route.retry.maxSameTargetRetries) break;

        const waitMs = computeBackoffMs({
          attempt: sameTargetAttempt,
          baseMs: route.retry.backoffBaseMs,
          capMs: route.retry.backoffCapMs,
          retryAfterMs: normalized.retryAfterMs,
        });
        if (waitMs > 0) await this.deps.sleep(waitMs);
      }

      if (!lastFailure) continue; // unreachable, defensive

      // ------------------------------------------------ FALLBACK DECISION --
      const profile = lastFailure.profile;
      if (!profile.fallbackable) throw lastFailure;
      if (lastFailure.class === 'ambiguous_timeout' && !route.retry.allowFallbackOnAmbiguousTimeout) {
        throw lastFailure;
      }
      if (attemptCounter >= route.retry.maxTotalAttempts) break;
    }

    throw (
      lastFailure ??
      normalizeThrownError({ providerId: 'gateway', model: 'n/a', error: new Error('execution ended without a response') })
    );
  }

  // -------------------------------------------------------------- streaming --

  /**
   * Streaming with commit-on-first-chunk semantics: candidates may be tried
   * UNTIL the first chunk arrives; once streaming has begun, the target is
   * committed and mid-stream errors propagate (no mid-stream fallback).
   */
  streamText(params: EngineTextParams): {
    stream: AsyncGenerator<ProviderStreamChunk, void, unknown>;
    meta: Promise<GatewayMeta | null>;
  } {
    const { route, plan, ctx } = params;
    const trail: AttemptTrailEntry[] = [];
    let attemptCounter = 0;
    for (const skip of plan.skips) {
      trail.push({
        attemptIndex: attemptCounter++,
        providerId: skip.providerId,
        model: skip.model,
        outcome: 'skipped',
        skipReason: skip.skipReason,
        message: skip.detail,
        latencyMs: 0,
        tokensUsed: 0,
      });
    }

    // Meta promise NEVER rejects: it resolves at commit time (with the live
    // trail reference) or resolves to null on terminal failure. This avoids
    // unhandled rejections when consumers only listen to the stream itself.
    let resolveMeta: ((m: GatewayMeta | null) => void) | null = null;
    const metaPromise = new Promise<GatewayMeta | null>((resolve) => {
      resolveMeta = resolve;
    });
    const settleOk = (m: GatewayMeta): void => {
      if (resolveMeta) {
        resolveMeta(m);
        resolveMeta = null;
      }
    };
    const settleErr = (): void => {
      if (resolveMeta) {
        resolveMeta(null);
        resolveMeta = null;
      }
    };

    const self = this;

    async function* generator(): AsyncGenerator<ProviderStreamChunk, void, unknown> {
      let lastFailure: ReturnType<typeof normalizeThrownError> | null = null;
      let fallbackUsed = false;

      for (let tIdx = 0; tIdx < plan.targets.length; tIdx++) {
        const target = plan.targets[tIdx]!;
        if (tIdx > 0) fallbackUsed = true;
        const entry = self.deps.registry.getEnabled(target.providerId);
        if (!entry) continue;

        if (attemptCounter >= route.retry.maxTotalAttempts) break;
        const attemptIndex = attemptCounter++;
        const startedAt = self.deps.now();

        if (typeof entry.adapter.stream !== 'function') {
          lastFailure = normalizeThrownError({
            providerId: target.providerId,
            model: target.model,
            error: new Error('adapter does not implement streaming'),
          });
          continue;
        }

        try {
          const iter = entry.adapter.stream(
            {
              model: target.model,
              prompt: params.prompt,
              systemPrompt: params.systemPrompt,
              maxOutputTokens: route.maxOutputTokens,
              temperature: params.temperature ?? route.temperature,
              image: params.image,
              timeoutMs: route.timeoutMs,
              requestId: ctx.requestId,
            },
            ctx
          );

          let chunks = 0;
          let textLen = 0;
          for (;;) {
            let next: IteratorResult<ProviderStreamChunk, void>;
            try {
              next = await iter.next();
            } catch (err) {
              throw isNormalizedAIError(err)
                ? err
                : normalizeThrownError({ providerId: target.providerId, model: target.model, error: err });
            }
            if (next.done) break;
            if (chunks === 0) {
              // COMMIT: record success for this target now.
              const latencyMs = self.deps.now() - startedAt;
              self.deps.health.recordSuccess(target.providerId, target.model);
              trail.push({
                attemptIndex,
                providerId: target.providerId,
                model: target.model,
                outcome: 'success',
                latencyMs,
                tokensUsed: 0,
              });
              void self.deps.usage.record({
                requestId: ctx.requestId,
                taskType: ctx.taskType,
                providerId: target.providerId,
                model: target.model,
                outcome: 'success',
                tokensUsed: 0,
                latencyMs,
                mock: ctx.mode === 'frontend_only',
                at: self.deps.now(),
              });
              const committed: GatewayMeta = {
                providerId: target.providerId,
                model: target.model,
                tokensUsed: 0,
                latencyMs,
                fallbackUsed,
                degraded: plan.degraded,
                attempts: trail,
              };
              settleOk(committed);
            }
            chunks += 1;
            textLen += next.value.delta.length;
            yield next.value;
          }

          if (chunks === 0) {
            lastFailure = normalizeThrownError({
              providerId: target.providerId,
              model: target.model,
              error: new Error('provider produced an empty stream'),
            });
            continue;
          }
          void textLen;
          return; // completed successfully
        } catch (err) {
          const normalized = isNormalizedAIError(err)
            ? err
            : normalizeThrownError({ providerId: target.providerId, model: target.model, error: err });
          const latencyMs = self.deps.now() - startedAt;
          self.deps.health.recordFailure(target.providerId, target.model, normalized.class, normalized.profile.cooldownMs);
          trail.push({
            attemptIndex,
            providerId: target.providerId,
            model: target.model,
            outcome: 'failure',
            failureClass: normalized.class,
            message: normalized.message,
            latencyMs,
            tokensUsed: 0,
          });
          void self.deps.usage.record({
            requestId: ctx.requestId,
            taskType: ctx.taskType,
            providerId: target.providerId,
            model: target.model,
            outcome: 'failure',
            failureClass: normalized.class,
            tokensUsed: 0,
            latencyMs,
            mock: ctx.mode === 'frontend_only',
            at: self.deps.now(),
          });
          ctx.logger.warn('stream attempt failed', { requestId: ctx.requestId, providerId: target.providerId, model: target.model, class: normalized.class });
          lastFailure = normalized;
          if (!normalized.profile.fallbackable) {
            settleErr();
            throw normalized;
          }
          if (normalized.class === 'ambiguous_timeout' && !route.retry.allowFallbackOnAmbiguousTimeout) {
            settleErr();
            throw normalized;
          }
          continue;
        }
      }

      const final = lastFailure ?? normalizeThrownError({ providerId: 'gateway', model: 'n/a', error: new Error('streaming exhausted all candidates') });
      settleErr();
      throw final;
    }

    return { stream: generator(), meta: metaPromise };
  }
}

// ---------------------------------------------------------------------------
// Structured-output helpers
// ---------------------------------------------------------------------------

function buildStructuredPrompt(base: string, hint: string | undefined, correctiveNote: string | undefined): string {
  let prompt = `${base}\n\nRespond with ONLY a valid JSON object. No markdown fences, no commentary.`;
  if (hint) prompt += `\nExpected JSON shape: ${hint}`;
  if (correctiveNote) prompt += `\n\nYour previous output was invalid: ${correctiveNote}. Output ONLY valid JSON.`;
  return prompt;
}

function parseStructured<T>(text: string, schema: z.ZodType<T>): { ok: true; value: T } | { ok: false; error: string } {
  const cleaned = text.replace(/```json|```/g, '').trim();
  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    return { ok: false, error: 'response was not valid JSON' };
  }
  const result = schema.safeParse(parsed);
  if (result.success) return { ok: true, value: result.data };
  const issues = result.error.issues
    .map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`)
    .join('; ');
  return { ok: false, error: `schema validation failed — ${issues}` };
}

function truncateNote(note: string): string {
  return note.length > 300 ? `${note.slice(0, 300)}…` : note;
}

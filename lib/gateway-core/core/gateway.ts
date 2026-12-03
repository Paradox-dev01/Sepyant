// ============================================================================
// AIGateway — the public facade
// ============================================================================
// One object that owns: mode, provider registry, health, router, fallback
// engine, usage tracker, rate limiter, idempotency store and input limits.
// Callers use generateText / generateStructured / streamText and the read-only
// status/config/usage reports. The HTTP layer (http/handlers.ts) composes on
// top; nothing in this file touches HTTP.
// ============================================================================

import { z } from 'zod';
import { createConsoleLogger, createRequestContext, generateRequestId } from './context';
import { GatewayConfigError, NoCandidatesError, NormalizedAIError } from './errors';
import { HealthRegistry } from './health';
import { IdempotencyStore } from './idempotency';
import { FallbackEngine } from './engine';
import { TokenBucketRateLimiter } from './rate-limit';
import { ProviderRegistry } from './registry';
import { Router } from './router';
import { buildTaskRouting, deriveFrontendOnlyRouting } from './tasks';
import { InMemoryUsageTracker } from './usage';
import { createMockProvider } from '../providers/mock';
import { AI_TASK_TYPES } from './types';
import type {
  AiTaskType,
  CallerIdentity,
  Capability,
  GatewayConfigReport,
  GatewayLogger,
  GatewayMeta,
  GatewayMode,
  GatewayRequestContext,
  GatewayStatusReport,
  GatewayStructuredResult,
  GatewayTextResult,
  ProviderAdapter,
  ProviderImageInput,
  ProviderStreamChunk,
  RedactedRouteReport,
  RoutingOverride,
  TargetHealthReport,
  TaskRoute,
  TaskRoutingConfig,
  UsageTracker,
  UsageSummary,
} from './types';
import type { MockFailureKind } from '../providers/mock';

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

export interface InputLimits {
  maxPromptChars: number;
  maxSystemPromptChars: number;
  maxImageBase64Chars: number;
}

export const DEFAULT_INPUT_LIMITS: InputLimits = {
  maxPromptChars: 24_000,
  maxSystemPromptChars: 8_000,
  maxImageBase64Chars: 7_000_000,
};

export interface ProviderSetup {
  adapter: ProviderAdapter;
  enabled?: boolean;
  priority?: number;
}

export interface GatewayConfig {
  mode: GatewayMode;
  /** Centralized task routing — REQUIRED and validated to cover every task. */
  routing: TaskRoutingConfig;
  providers: ProviderSetup[];
  usageTracker?: UsageTracker;
  logger?: GatewayLogger;
  health?: { failureThreshold?: number; openStateMs?: number };
  limits?: Partial<InputLimits>;
  rateLimit?: { refillPerMinute?: number; burst?: number };
  idempotency?: { ttlMs?: number; maxEntries?: number };
  /** Default policy: allow in frontend_only (with an identity), deny in production. */
  authorizeOverride?: (identity: CallerIdentity, taskType: AiTaskType, override: RoutingOverride) => boolean | Promise<boolean>;
  /** Test hooks — deterministic clock/sleep. */
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export class OverrideNotAuthorizedError extends Error {
  constructor(taskType: AiTaskType, override: RoutingOverride) {
    super(`Routing override to ${override.providerId}/${override.model} is not authorized for task "${taskType}".`);
    this.name = 'OverrideNotAuthorizedError';
  }
}

export interface GatewayCallOptions {
  requestId?: string;
  identity?: CallerIdentity;
}

export interface GenerateTextInput {
  taskType: AiTaskType;
  prompt: string;
  systemPrompt?: string;
  image?: ProviderImageInput;
  temperature?: number;
  override?: RoutingOverride;
}

export interface GenerateStructuredInput<T> extends GenerateTextInput {
  schema: z.ZodType<T>;
  /** Short description of the expected JSON shape, embedded into the prompt. */
  schemaHint?: string;
}

// ---------------------------------------------------------------------------
// Facade
// ---------------------------------------------------------------------------

export class AIGateway {
  readonly mode: GatewayMode;
  readonly registry: ProviderRegistry;
  readonly rateLimiter: TokenBucketRateLimiter;
  readonly idempotency: IdempotencyStore<GatewayTextResult>;
  readonly limits: InputLimits;

  private readonly routing: TaskRoutingConfig;
  private readonly health: HealthRegistry;
  private readonly engine: FallbackEngine;
  private readonly usage: UsageTracker;
  private readonly logger: GatewayLogger;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly authorizeOverrideFn: GatewayConfig['authorizeOverride'];

  private constructor(config: GatewayConfig) {
    this.mode = config.mode;
    this.logger = config.logger ?? createConsoleLogger('info');
    this.now = config.now ?? Date.now;
    this.sleep = config.sleep ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms)));
    this.limits = { ...DEFAULT_INPUT_LIMITS, ...config.limits };

    validateRouting(config.routing);

    this.registry = new ProviderRegistry(this.mode, this.logger);
    for (const setup of config.providers) {
      this.registry.register(setup.adapter, { enabled: setup.enabled, priority: setup.priority });
    }
    if (this.registry.list().length === 0) {
      throw new GatewayConfigError(
        'Gateway created with zero providers. In frontend_only mode register a mock provider; in production register configured real adapters.'
      );
    }

    this.health = new HealthRegistry({ ...config.health, now: this.now });
    this.usage = config.usageTracker ?? new InMemoryUsageTracker();
    this.routing = config.routing;
    this.engine = new FallbackEngine({
      registry: this.registry,
      health: this.health,
      usage: this.usage,
      now: this.now,
      sleep: this.sleep,
    });
    this.rateLimiter = new TokenBucketRateLimiter({ ...config.rateLimit, now: this.now });
    this.idempotency = new IdempotencyStore<GatewayTextResult>(config.idempotency);
    this.authorizeOverrideFn = config.authorizeOverride;

    this.logger.info('gateway created', {
      mode: this.mode,
      providers: this.registry.list().map((p) => p.adapter.descriptor.id),
    });
  }

  static create(config: GatewayConfig): AIGateway {
    return new AIGateway(config);
  }

  // ------------------------------------------------------------- generation --

  async generateText(input: GenerateTextInput, options?: GatewayCallOptions): Promise<GatewayTextResult> {
    validateInput(input, this.limits);
    const ctx = this.newContext(input.taskType, options);
    const route = this.routing[input.taskType];
    const plan = await this.resolvePlan(route, input.override, options?.identity);

    const outcome = await this.engine.executeText({
      route,
      plan,
      prompt: input.prompt,
      systemPrompt: input.systemPrompt,
      image: input.image,
      temperature: input.temperature,
      ctx,
    });

    return {
      requestId: ctx.requestId,
      taskType: input.taskType,
      text: outcome.text,
      ...outcome.meta,
      mock: this.mode === 'frontend_only',
    };
  }

  async generateStructured<T>(input: GenerateStructuredInput<T>, options?: GatewayCallOptions): Promise<GatewayStructuredResult<T>> {
    validateInput(input, this.limits);
    const ctx = this.newContext(input.taskType, options);
    const route = this.routing[input.taskType];
    const plan = await this.resolvePlan(route, input.override, options?.identity);

    const outcome = await this.engine.executeStructured<T>({
      route,
      plan,
      prompt: input.prompt,
      systemPrompt: input.systemPrompt,
      image: input.image,
      temperature: input.temperature,
      ctx,
      schema: input.schema,
      schemaHint: input.schemaHint,
    });

    return {
      requestId: ctx.requestId,
      taskType: input.taskType,
      data: outcome.data,
      ...outcome.meta,
      mock: this.mode === 'frontend_only',
    };
  }

  /** Commit-on-first-chunk streaming. Meta resolves when committed (or null on failure). */
  async streamText(
    input: GenerateTextInput,
    options?: GatewayCallOptions
  ): Promise<{
    requestId: string;
    stream: AsyncGenerator<ProviderStreamChunk, void, unknown>;
    meta: Promise<GatewayMeta | null>;
  }> {
    validateInput(input, this.limits);
    const ctx = this.newContext(input.taskType, options);
    const route = this.routing[input.taskType];
    const plan = await this.resolvePlan(route, input.override, options?.identity);

    const { stream, meta } = this.engine.streamText({
      route,
      plan,
      prompt: input.prompt,
      systemPrompt: input.systemPrompt,
      image: input.image,
      temperature: input.temperature,
      ctx,
    });
    return { requestId: ctx.requestId, stream, meta };
  }

  // ---------------------------------------------------------------- reports --

  status(): GatewayStatusReport {
    const healthByProvider = new Map<string, TargetHealthReport[]>();
    for (const report of this.health.report()) {
      const list = healthByProvider.get(report.providerId) ?? [];
      list.push(report);
      healthByProvider.set(report.providerId, list);
    }
    return {
      mode: this.mode,
      generatedAt: this.now(),
      providers: this.registry.status().map((p) => ({ ...p, health: healthByProvider.get(p.id) ?? [] })),
    };
  }

  configReport(): GatewayConfigReport {
    const routes: RedactedRouteReport[] = AI_TASK_TYPES.map((taskType) => {
      const route = this.routing[taskType];
      return {
        taskType,
        description: route.description,
        chain: route.chain.map((t) => ({ providerId: t.providerId, model: t.model })),
        requiredCapabilities: [...route.requiredCapabilities],
        maxOutputTokens: route.maxOutputTokens,
        timeoutMs: route.timeoutMs,
        retry: { ...route.retry },
      };
    });
    return { mode: this.mode, routes };
  }

  healthReport(): TargetHealthReport[] {
    return this.health.report();
  }

  usageSummary(): UsageSummary | Promise<UsageSummary> {
    return this.usage.summary();
  }

  // ----------------------------------------------------------------- shared --

  private newContext(taskType: AiTaskType, options?: GatewayCallOptions): GatewayRequestContext {
    return createRequestContext({
      taskType,
      mode: this.mode,
      requestId: options?.requestId ?? generateRequestId(),
      identityId: options?.identity?.id,
      logger: this.logger,
      now: this.now,
    });
  }

  /** Authorize + resolve the execution plan. Throws OverrideNotAuthorizedError. */
  private async resolvePlan(
    route: TaskRoute,
    override: RoutingOverride | undefined,
    identity: CallerIdentity | undefined
  ): Promise<ReturnType<Router['resolvePlan']>> {
    let effectiveOverride: RoutingOverride | undefined;
    if (override) {
      const authorized = await this.checkOverrideAuthorized(identity, override, route.taskType);
      if (!authorized) throw new OverrideNotAuthorizedError(route.taskType, override);
      effectiveOverride = override;
    }
    return new Router().resolvePlan({
      route,
      override: effectiveOverride,
      registry: this.registry,
      health: this.health,
      now: this.now,
    });
  }

  private async checkOverrideAuthorized(
    identity: CallerIdentity | undefined,
    override: RoutingOverride,
    taskType: AiTaskType
  ): Promise<boolean> {
    if (!identity) return false;
    if (this.authorizeOverrideFn) {
      return this.authorizeOverrideFn(identity, taskType, override);
    }
    return this.mode === 'frontend_only';
  }
}

// ---------------------------------------------------------------------------
// Validation helpers
// ---------------------------------------------------------------------------

function validateRouting(routing: TaskRoutingConfig): void {
  for (const taskType of AI_TASK_TYPES) {
    const route = routing[taskType];
    if (!route) {
      throw new GatewayConfigError(`Routing config is missing task "${taskType}".`);
    }
    if (!Array.isArray(route.chain) || route.chain.length === 0) {
      throw new GatewayConfigError(`Routing for "${taskType}" has an empty chain.`);
    }
    if (route.retry.maxTotalAttempts < 1) {
      throw new GatewayConfigError(`Routing for "${taskType}" must allow at least one attempt.`);
    }
  }
}

function validateInput(input: GenerateTextInput, limits: InputLimits): void {
  if (input.prompt.length === 0) {
    throw new NormalizedAIError({ class: 'invalid_request', message: 'prompt must not be empty' });
  }
  if (input.prompt.length > limits.maxPromptChars) {
    throw new NormalizedAIError({
      class: 'invalid_request',
      message: `prompt exceeds the gateway limit of ${limits.maxPromptChars} characters (${input.prompt.length} received)`,
    });
  }
  if (input.systemPrompt && input.systemPrompt.length > limits.maxSystemPromptChars) {
    throw new NormalizedAIError({
      class: 'invalid_request',
      message: `systemPrompt exceeds the gateway limit of ${limits.maxSystemPromptChars} characters`,
    });
  }
  if (input.image) {
    if (!input.image.mediaType.startsWith('image/')) {
      throw new NormalizedAIError({ class: 'invalid_request', message: 'image.mediaType must start with "image/"' });
    }
    if (input.image.base64.length > limits.maxImageBase64Chars) {
      throw new NormalizedAIError({
        class: 'invalid_request',
        message: `image payload exceeds the gateway limit of ${limits.maxImageBase64Chars} base64 characters`,
      });
    }
  }
  if (input.temperature !== undefined && (input.temperature < 0 || input.temperature > 2)) {
    throw new NormalizedAIError({ class: 'invalid_request', message: 'temperature must be between 0 and 2' });
  }
}

// ---------------------------------------------------------------------------
// Zero-config frontend-only gateway (demo & local development)
// ---------------------------------------------------------------------------

export interface FrontendOnlyModelSpec {
  id: string;
  capabilities?: Capability[];
  /** Simulated failures/latency for this model (see providers/mock.ts). */
  behavior?: {
    latencyMs?: number;
    failFirst?: { count: number; kinds?: MockFailureKind[] };
    alwaysFail?: MockFailureKind;
    textOverride?: string;
    retryAfterSeconds?: number;
  };
}

/**
 * Builds a complete frontend-only gateway:
 *  • builds demo routing from the model pool (text chain + vision chain), or
 *    derives mock chains from an explicit production-style routing config,
 *  • registers ONE mock provider carrying every referenced model.
 * The derived chains preserve production topology, so simulated failures
 * exercise the REAL fallback engine, retries and circuit breaker.
 */
export function createFrontendOnlyGateway(options: {
  /** Model pool (used when `routing` is not provided). */
  models?: FrontendOnlyModelSpec[];
  /** Explicit routing config; providerIds are remapped to the mock provider. */
  routing?: TaskRoutingConfig;
  mockProviderId?: string;
  logger?: GatewayLogger;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  health?: { failureThreshold?: number; openStateMs?: number };
  limits?: Partial<InputLimits>;
  rateLimit?: { refillPerMinute?: number; burst?: number };
  idempotency?: { ttlMs?: number; maxEntries?: number };
  usageTracker?: UsageTracker;
}): AIGateway {
  const mockProviderId = options.mockProviderId ?? 'mock';

  let routing: TaskRoutingConfig;
  let requiredModels: Map<string, Capability[]>;

  if (options.routing) {
    const derived = deriveFrontendOnlyRouting(options.routing, mockProviderId);
    routing = derived.routing;
    requiredModels = derived.requiredModels;
  } else {
    const specs = options.models ?? [];
    if (specs.length === 0) {
      throw new GatewayConfigError(
        'createFrontendOnlyGateway requires a model pool or an explicit routing config.'
      );
    }
    const textTargets = specs
      .filter((m) => (m.capabilities ?? ['text']).includes('text'))
      .slice(0, 3)
      .map((m) => ({ providerId: mockProviderId, model: m.id }));
    const visionTargets = specs
      .filter((m) => (m.capabilities ?? []).includes('image_understanding'))
      .slice(0, 2)
      .map((m) => ({ providerId: mockProviderId, model: m.id }));
    routing = buildTaskRouting({
      text: textTargets,
      vision: visionTargets.length > 0 ? visionTargets : textTargets,
    });
    requiredModels = new Map(
      specs.map((m) => [m.id, m.capabilities ?? ['text', 'structured_json']] as const)
    );
  }

  const mockModels = [...requiredModels.entries()].map(([id, capabilities]) => {
    const spec = options.models?.find((m) => m.id === id);
    return {
      id,
      capabilities,
      latencyMs: spec?.behavior?.latencyMs,
      failFirst: spec?.behavior?.failFirst,
      alwaysFail: spec?.behavior?.alwaysFail,
      textOverride: spec?.behavior?.textOverride,
      retryAfterSeconds: spec?.behavior?.retryAfterSeconds,
    };
  });

  const mock = createMockProvider({ id: mockProviderId, models: mockModels });

  return AIGateway.create({
    mode: 'frontend_only',
    routing,
    providers: [{ adapter: mock, priority: 10 }],
    logger: options.logger,
    now: options.now,
    sleep: options.sleep,
    health: options.health,
    limits: options.limits,
    rateLimit: options.rateLimit,
    idempotency: options.idempotency,
    usageTracker: options.usageTracker,
  });
}

// Re-export for handler modules that only import the facade.
export { NoCandidatesError };

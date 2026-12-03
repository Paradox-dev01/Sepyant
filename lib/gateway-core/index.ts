// ============================================================================
// sepyant-ai-gateway — public API barrel
// ============================================================================
// Host applications import everything from this single entry point.
// ============================================================================

// --- Core contracts ----------------------------------------------------------
export * from './core/types';

// --- Errors & classification ---------------------------------------------------
export {
  FAILURE_PROFILES,
  NormalizedAIError,
  GatewayConfigError,
  NoCandidatesError,
  classifyFailure,
  parseRetryAfter,
  normalizeHttpFailure,
  normalizeThrownError,
  redactSecrets,
  registerSecretValue,
  clearRegisteredSecrets,
  isNormalizedAIError,
} from './core/errors';

// --- Context / logging ----------------------------------------------------------
export { createConsoleLogger, createRequestContext, generateRequestId, fingerprint } from './core/context';

// --- Health, registry, routing ---------------------------------------------------
export { HealthRegistry, targetKey } from './core/health';
export type { HealthConfig, TargetInspection } from './core/health';
export { ProviderRegistry } from './core/registry';
export type { RegisterOptions, RegisteredProvider } from './core/registry';
export { Router } from './core/router';
export type { ExecutionPlan, PlannedTarget, ResolvePlanParams, RouterSkip } from './core/router';
export { buildTaskRouting, buildRoute, deriveFrontendOnlyRouting } from './core/tasks';
export type { BuildTaskRoutingInput, FrontendOnlyRouting, RouteDraftInput } from './core/tasks';

// --- Reliability primitives ------------------------------------------------------
export { computeBackoffMs, defaultSleep } from './core/backoff';
export { TokenBucketRateLimiter } from './core/rate-limit';
export type { TokenBucketConfig, RateLimitDecision } from './core/rate-limit';
export { IdempotencyStore, payloadHashOf, IdempotencyConflictError } from './core/idempotency';
export type { IdempotencyConfig, IdempotencyRecord } from './core/idempotency';
export { InMemoryUsageTracker } from './core/usage';
export type { InMemoryUsageOptions } from './core/usage';

// --- Engine & facade --------------------------------------------------------------
export { FallbackEngine } from './core/engine';
export type { EngineDeps, EngineStructuredParams, EngineTextOutcome, EngineStructuredOutcome, EngineTextParams } from './core/engine';
export { AIGateway, createFrontendOnlyGateway, DEFAULT_INPUT_LIMITS } from './core/gateway';
export type {
  GatewayConfig,
  GatewayCallOptions,
  GenerateTextInput,
  GenerateStructuredInput,
  InputLimits,
  ProviderSetup,
  FrontendOnlyModelSpec,
} from './core/gateway';
export { OverrideNotAuthorizedError } from './core/gateway';

// --- Providers ----------------------------------------------------------------------
export {
  createOpenAICompatibleProvider,
  createAnthropicProvider,
  createMockProvider,
  AdapterConfigError,
} from './providers/index';
export type {
  OpenAICompatibleConfig,
  AnthropicConfig,
  MockProviderConfig,
  MockModelBehavior,
  MockFailureKind,
} from './providers/index';

// --- HTTP layer ----------------------------------------------------------------------
export { createAiRouteHandlers, registerStructuredSchema, clearRegisteredStructuredSchemas } from './http/handlers';
export type { AiRouteHandlers, RouteHandlersConfig } from './http/handlers';
export { okEnvelope, errorResponse, errorToResponse, jsonWithHeaders } from './http/envelope';
export type { ApiEnvelope, ApiErrorBody, PublicMeta, PublicAttempt } from './http/envelope';
export { chatRequestSchema, generateRequestSchema, taskTypeSchema, imageInputSchema, routingOverrideSchema, zodIssues } from './schemas/api';
export type { ChatRequest, GenerateRequest } from './schemas/api';

// --- Env loader ------------------------------------------------------------------------
export { loadGatewayConfigFromEnv } from './config/env';
export type { GatewayEnvConfig } from './config/env';

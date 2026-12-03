// ============================================================================
// SEPYANT AI GATEWAY — core type contracts (standalone module)
// ============================================================================
// This module is deliberately self-contained: it imports NOTHING from any host
// application. Every type the gateway needs lives here (or in sibling files).
// Strict TypeScript throughout; no `any` in public contracts.
// ============================================================================

// ---------------------------------------------------------------------------
// Modes — the single most important separation in this module.
// ---------------------------------------------------------------------------

/**
 * `frontend_only` — demo/dev mode. Only mock adapters may be registered;
 * real adapters are REJECTED at registration time and no network call to any
 * provider is possible. No database, no secrets required.
 *
 * `production` — real server-side adapters. Mock adapters are REJECTED at
 * registration time so a demo stub can never silently serve production traffic.
 */
export type GatewayMode = 'frontend_only' | 'production';

export type ProviderKind = 'real' | 'mock';

// ---------------------------------------------------------------------------
// Capabilities & task types
// ---------------------------------------------------------------------------

export type Capability =
  | 'text'
  | 'structured_json'
  | 'image_understanding'
  | 'streaming';

/** Task types match SEPYANT's AI surface (routing is centralized per task). */
export const AI_TASK_TYPES = [
  'copilot_chat',
  'quick_edit',
  'summarization',
  'test_plan_generation',
  'test_case_generation',
  'screenshot_analysis',
  'application_understanding',
  'defect_analysis',
] as const;

export type AiTaskType = (typeof AI_TASK_TYPES)[number];

// ---------------------------------------------------------------------------
// Provider adapters
// ---------------------------------------------------------------------------

export type ProviderId = string;
export type ModelId = string;

export interface ProviderModelDescriptor {
  id: ModelId;
  /** Capabilities THIS MODEL supports (may be narrower than the provider's). */
  capabilities: Capability[];
}

export interface ProviderDescriptor {
  id: ProviderId;
  kind: ProviderKind;
  /** Human label safe to expose in UI (never contains credentials). */
  label: string;
  /** Union of capabilities across models (provider-level). */
  capabilities: Capability[];
  models: ProviderModelDescriptor[];
  /** Always true on a registered adapter — unconfigured adapters never register. */
  configured: true;
}

export interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export interface ProviderImageInput {
  base64: string;
  mediaType: string;
}

export interface ProviderRequest {
  model: ModelId;
  prompt: string;
  systemPrompt?: string;
  maxOutputTokens: number;
  temperature?: number;
  image?: ProviderImageInput;
  /** Hint that the caller expects JSON; adapters may map to a JSON mode flag. */
  jsonMode?: boolean;
  /** Hard timeout for THIS call (provider-specific overrides live in routing). */
  timeoutMs: number;
  /** Traceability header some providers accept. Never contains secrets. */
  requestId: string;
}

export interface ProviderResponse {
  text: string;
  usage: TokenUsage;
}

export interface ProviderStreamChunk {
  delta: string;
}

export interface ProviderAdapter {
  readonly descriptor: ProviderDescriptor;
  generate(req: ProviderRequest, ctx: GatewayRequestContext): Promise<ProviderResponse>;
  /** Only when the adapter declares the `streaming` capability. */
  stream?(req: ProviderRequest, ctx: GatewayRequestContext): AsyncGenerator<ProviderStreamChunk, void, unknown>;
}

// ---------------------------------------------------------------------------
// Failure classification (drives retry / fallback / cooldown decisions)
// ---------------------------------------------------------------------------

export type FailureClass =
  /** 429 — bounded same-target backoff retry allowed; fallback allowed. */
  | 'rate_limited'
  /** 402 / account quota exhausted — no same-target retry; fallback allowed; long cooldown. */
  | 'quota_exhausted'
  /** 401/403 — no same-target retry; fallback allowed (another provider may be configured correctly). */
  | 'auth_failure'
  /** 404 model gone — no same-target retry; fallback allowed. */
  | 'model_not_found'
  /** 5xx — one same-target retry allowed; fallback allowed. */
  | 'provider_error'
  /** 400 bad request — fail fast. This is our bug, not the provider's. */
  | 'invalid_request'
  /** Normalized context/prompt-length error — fallback to a larger model makes sense. */
  | 'context_length_exceeded'
  /** Content policy triggered — fail fast. NEVER use fallback to bypass usage restrictions. */
  | 'content_policy'
  /** Request aborted after send — potentially billable. No same-target retry.
   *  Fallback is gated behind an explicit policy flag (default: disabled). */
  | 'ambiguous_timeout'
  /** Pre-send connection failure (unbillable) — bounded same-target retry; fallback allowed. */
  | 'transient_network'
  /** Provider returned output that failed JSON/schema validation after corrective retry. */
  | 'invalid_output'
  /** Planning-time skip: circuit breaker is open for this target. */
  | 'circuit_open'
  /** Unclassified failure — conservative: no same-target retry; fallback allowed. */
  | 'unknown';

/** Declarative policy per failure class — the fallback engine reads this. */
export interface FailureProfile {
  /** May we fire the SAME provider+model again (with backoff)? */
  sameTargetRetryable: boolean;
  /** May we continue down the routing chain to a DIFFERENT provider? */
  fallbackable: boolean;
  /** How long this target is cooled down after this failure (ms). 0 = none. */
  cooldownMs: number;
  /** HTTP status the gateway returns to the client when this is the final failure. */
  clientHttpStatus: number;
  /** Stable error code exposed in the API envelope. */
  clientCode: string;
}

// ---------------------------------------------------------------------------
// Task routing (centralized — never scattered across the codebase)
// ---------------------------------------------------------------------------

export interface TaskTarget {
  providerId: ProviderId;
  model: ModelId;
}

export interface TaskRetryPolicy {
  /** Bounded same-target retries per candidate (corrective JSON retries included). */
  maxSameTargetRetries: number;
  /** HARD budget on total adapter invocations for one gateway call. */
  maxTotalAttempts: number;
  /** Exponential backoff base (ms) for same-target retries. */
  backoffBaseMs: number;
  /** Upper bound for a single backoff sleep (also caps Retry-After, ms). */
  backoffCapMs: number;
  /**
   * Fallback after an AMBIGUOUS timeout repeats a potentially billable request
   * on a different provider. Default false — strict compliance with
   * "do not automatically repeat potentially completed billable requests".
   * Enable deliberately, per task, when the cost trade-off is acceptable.
   */
  allowFallbackOnAmbiguousTimeout: boolean;
}

export interface TaskRoute {
  taskType: AiTaskType;
  description?: string;
  /** Ordered candidates. chain[0] is the primary. Order = priority. */
  chain: TaskTarget[];
  /** Capabilities a target must support to be eligible for this task. */
  requiredCapabilities: Capability[];
  maxOutputTokens: number;
  timeoutMs: number;
  temperature?: number;
  retry: TaskRetryPolicy;
}

export type TaskRoutingConfig = Record<AiTaskType, TaskRoute>;

/** Explicit override of routing — gated by authorization at the call site. */
export interface RoutingOverride {
  providerId: ProviderId;
  model: ModelId;
}

// ---------------------------------------------------------------------------
// Request context / identity / logging
// ---------------------------------------------------------------------------

export interface CallerIdentity {
  id: string;
  role: 'admin' | 'member' | 'guest';
  label?: string;
}

export type LogLevel = 'debug' | 'info' | 'warn' | 'error' | 'silent';

export interface GatewayLogger {
  debug(msg: string, meta?: Record<string, unknown>): void;
  info(msg: string, meta?: Record<string, unknown>): void;
  warn(msg: string, meta?: Record<string, unknown>): void;
  error(msg: string, meta?: Record<string, unknown>): void;
}

export interface GatewayRequestContext {
  requestId: string;
  taskType: AiTaskType;
  mode: GatewayMode;
  identityId?: string;
  startedAt: number;
  logger: GatewayLogger;
}

// ---------------------------------------------------------------------------
// Gateway results & attempt trail
// ---------------------------------------------------------------------------

export type AttemptOutcome = 'success' | 'failure' | 'skipped';

export interface AttemptTrailEntry {
  attemptIndex: number;
  providerId: ProviderId;
  model: ModelId;
  outcome: AttemptOutcome;
  skipReason?: 'provider_disabled' | 'capability_mismatch' | 'circuit_open' | 'cooldown';
  failureClass?: FailureClass;
  /** Sanitized message — never contains credentials or full upstream bodies. */
  message?: string;
  latencyMs: number;
  tokensUsed: number;
}

export interface GatewayMeta {
  providerId: ProviderId;
  model: ModelId;
  tokensUsed: number;
  latencyMs: number;
  fallbackUsed: boolean;
  /** True when the plan had to ignore cooldowns / probe an open circuit. */
  degraded: boolean;
  attempts: AttemptTrailEntry[];
}

export interface GatewayTextResult extends GatewayMeta {
  requestId: string;
  taskType: AiTaskType;
  text: string;
  /** True only in frontend_only mode — every mock result is labeled. */
  mock: boolean;
}

export interface GatewayStructuredResult<T> extends GatewayMeta {
  requestId: string;
  taskType: AiTaskType;
  data: T;
  /** True only in frontend_only mode — every mock result is labeled. */
  mock: boolean;
}

// ---------------------------------------------------------------------------
// Health / circuit breaker reporting
// ---------------------------------------------------------------------------

export type CircuitState = 'closed' | 'open' | 'half_open';

export interface TargetHealthReport {
  providerId: ProviderId;
  model: ModelId;
  circuit: CircuitState;
  consecutiveFailures: number;
  totalFailures: number;
  totalSuccesses: number;
  lastFailureAt: number | null;
  lastSuccessAt: number | null;
  cooldownUntil: number | null;
  lastFailureClass: FailureClass | null;
}

// ---------------------------------------------------------------------------
// Usage tracking
// ---------------------------------------------------------------------------

export type UsageOutcome = 'success' | 'failure';

export interface UsageEntry {
  requestId: string;
  taskType: AiTaskType;
  providerId: ProviderId;
  model: ModelId;
  outcome: UsageOutcome;
  failureClass?: FailureClass;
  tokensUsed: number;
  latencyMs: number;
  mock: boolean;
  at: number;
}

export interface UsageSlice {
  key: string;
  requests: number;
  failures: number;
  tokensUsed: number;
  avgLatencyMs: number;
}

export interface UsageSummary {
  totalRequests: number;
  totalFailures: number;
  successRate: number;
  tokensUsed: number;
  avgLatencyMs: number;
  byProvider: UsageSlice[];
  byModel: UsageSlice[];
  byTask: UsageSlice[];
  byFailureClass: UsageSlice[];
}

/** Implement this to persist usage (e.g. a Supabase-backed tracker in production). */
export interface UsageTracker {
  record(entry: UsageEntry): void | Promise<void>;
  summary(): UsageSummary | Promise<UsageSummary>;
}

// ---------------------------------------------------------------------------
// Provider status (safe to expose — contains NO secrets)
// ---------------------------------------------------------------------------

export interface ProviderStatus {
  id: ProviderId;
  label: string;
  kind: ProviderKind;
  enabled: boolean;
  priority: number;
  capabilities: Capability[];
  models: ProviderModelDescriptor[];
  health: TargetHealthReport[];
}

export interface GatewayStatusReport {
  mode: GatewayMode;
  generatedAt: number;
  providers: ProviderStatus[];
}

export interface RedactedRouteReport {
  taskType: AiTaskType;
  description?: string;
  chain: TaskTarget[];
  requiredCapabilities: Capability[];
  maxOutputTokens: number;
  timeoutMs: number;
  retry: TaskRetryPolicy;
}

export interface GatewayConfigReport {
  mode: GatewayMode;
  routes: RedactedRouteReport[];
}
